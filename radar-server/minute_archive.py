"""💾 매일 1분봉 자동 누적 — 초저메모리 스트리밍 아카이브 (2026-12-19).

배경
  실서버는 **512MB RAM + 1GB 스왑** Lightsail 이다. 장중 메모리에 200종목 분봉을 쌓으면
  서버가 힘들어지므로, 평일 장 종료 후 **20:05**(KRX+NXT 통합 `_AL` 하루 전체 마감 후)
  하루 1회만 돈다.

방식 (메모리 누적 0)
  1종목씩 `ka10080 {code}_AL` 당일분만 조회 → 그 날짜(KST) 봉만 골라 압축 파일에 한 줄 기록 →
  참조 즉시 해제(`del`). 200종목이면 하루 약 2~3MB(gz), 1년 약 500~750MB 예상.

저장 경로
  `{DATA_DIR}/min1_archive/{YYYY}/{YYYY-MM-DD}.jsonl.gz`
  · 한 줄 = `{"code": "005930", "name": "삼성전자", "bars": [[t, o, h, l, c, v], ...]}`
    (`t` = epoch 초 · KST · 오름차순, 배열은 1분봉)
  · 완료 표시 = 같은 경로 + `.done` (JSON 요약). 이 마커가 있으면 그 날짜는 다시 돌지 않는다.

안전장치
  · 이미 그 날짜가 완료(`.done`)면 중복 실행 방지.
  · 저장 전 `shutil.disk_usage(DATA_DIR).free` 가 **500MB 미만**이면 즉시 중단·로그.
  · API 호출 사이 `0.25s` 간격(키움 초당 유량 보호), 종목 처리 후 참조 해제.
  · 실패한 종목은 건너뛰고 계속 진행, 끝나면 요약 로그(종목 수·봉 수·KB·소요 시간).

대상 종목
  당일 `ws_feed` 유니버스(200종목) + 당일 보유/거래 종목 코드(중복 제거).
  서버 재시작 등으로 유니버스 목록이 비어 있으면 `ka10032`(거래대금상위)로
  코스피 100 + 코스닥 100 을 조회해 쓴다.
"""

from __future__ import annotations

import datetime as dt
import gzip
import json
import os
import shutil
import time

import engine
import kiwoom

HERE = os.path.dirname(os.path.abspath(__file__))
KST = dt.timezone(dt.timedelta(hours=9))
ARCHIVE_DIR_NAME = "min1_archive"
MIN_FREE_BYTES = 500 * 1024 * 1024        # 디스크 여유 500MB 미만이면 중단
RATE_GAP_S = 0.25                         # API 호출 사이 간격(초)
# ka10032 시장구분 — 000:전체, 001:코스피, 101:코스닥
FALLBACK_MARKETS = ("001", "101")
FALLBACK_PER_MARKET = 100                 # 코스피 100 + 코스닥 100 = 200


# --------------------------------------------------------------------- 경로
def data_dir():
    """데이터 폴더 — 환경변수 `DATA_DIR`(실서버 /opt/radar/data) → 없으면 radar-server/data."""
    return os.environ.get("DATA_DIR") or os.path.join(HERE, "data")


def _day_str(day=None):
    """`datetime` · `date` · `'YYYY-MM-DD'` · None(오늘 KST) → `'YYYY-MM-DD'`."""
    if day is None:
        return dt.datetime.now(KST).strftime("%Y-%m-%d")
    if isinstance(day, dt.datetime):
        return day.strftime("%Y-%m-%d")
    if isinstance(day, dt.date):
        return day.isoformat()
    return str(day)[:10]


def archive_dir(day=None):
    """날짜가 속한 해 폴더 — `{DATA_DIR}/min1_archive/{YYYY}`."""
    d = _day_str(day)
    return os.path.join(data_dir(), ARCHIVE_DIR_NAME, d[:4])


def archive_path(day=None):
    """`{DATA_DIR}/min1_archive/{YYYY}/{YYYY-MM-DD}.jsonl.gz`."""
    d = _day_str(day)
    return os.path.join(archive_dir(d), f"{d}.jsonl.gz")


def done_path(day=None):
    """완료 마커 경로 — `{날짜}.jsonl.gz.done`."""
    return archive_path(day) + ".done"


def is_done(day=None):
    """그 날짜 아카이브가 완료 상태인가(`.done` 마커 존재)."""
    return os.path.isfile(done_path(day))


def read_done(day=None):
    """완료 마커의 JSON 요약 — 없거나 깨졌으면 `{}`."""
    try:
        with open(done_path(day), encoding="utf-8") as f:
            out = json.load(f)
        return out if isinstance(out, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def archive_stats(base_dir=None):
    """누적 아카이브 현황 — `(일수, 전체 바이트)` (`*.jsonl.gz` 개수·용량 합)."""
    root = os.path.join(base_dir or data_dir(), ARCHIVE_DIR_NAME)
    days, total = 0, 0
    try:
        for dirpath, _dirs, files in os.walk(root):
            for fn in files:
                if not fn.endswith(".jsonl.gz"):
                    continue
                try:
                    total += os.path.getsize(os.path.join(dirpath, fn))
                    days += 1
                except OSError:
                    continue
    except Exception:  # noqa: BLE001
        pass
    return days, total


# --------------------------------------------------------------------- 봉
def _bar_day_str(ts):
    """epoch 초 → KST 날짜 문자열."""
    try:
        return dt.datetime.fromtimestamp(int(ts), KST).strftime("%Y-%m-%d")
    except (TypeError, ValueError, OSError, OverflowError):
        return ""


def _clean_num(v):
    """JSON 크기를 줄이려 정수값은 int 로 — `12345.0` → `12345`."""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return 0
    if f.is_integer():
        return int(f)
    return round(f, 4)


def today_bars(bars, day=None):
    """분봉 목록 → **그 날짜(KST) 봉만** 골라 오름차순·중복 제거로 돌려준다.

    `ka10080 {code}_AL` 한 페이지(최대 900봉)에는 어제·그제 봉도 섞여 오므로
    저장 전에 반드시 당일만 거른다.
    """
    want = _day_str(day)
    by_t = {}
    for b in bars or []:
        if not isinstance(b, dict):
            continue
        try:
            ts = int(b.get("t"))
        except (TypeError, ValueError):
            continue
        if _bar_day_str(ts) != want:
            continue
        by_t[ts] = b
    return [by_t[t] for t in sorted(by_t)]


def _bar_row(b):
    """봉 dict → 압축 저장용 배열 `[t, o, h, l, c, v]`."""
    return [int(b["t"]), _clean_num(b.get("o")), _clean_num(b.get("h")),
            _clean_num(b.get("l")), _clean_num(b.get("c")), _clean_num(b.get("v"))]


def _record_line(code, name, bars):
    rec = {"code": code, "name": str(name or code),
           "bars": [_bar_row(b) for b in bars]}
    return json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n"


# --------------------------------------------------------------------- 종목
def fallback_universe(client):
    """유니버스가 비었을 때 — `ka10032` 상위 200 (코스피 100 + 코스닥 100)."""
    out, seen = [], set()
    for mrkt_tp in FALLBACK_MARKETS:
        try:
            rows = client.top_trading_value(limit=FALLBACK_PER_MARKET, mrkt_tp=mrkt_tp) or []
        except TypeError:
            # mrkt_tp 인자가 없는 가짜 클라이언트(테스트 대역) 호환
            rows = client.top_trading_value(limit=FALLBACK_PER_MARKET) or []
        if not isinstance(rows, list):
            continue
        n = 0
        for r in rows:
            if not isinstance(r, dict):
                continue
            code = kiwoom.clean_code(r.get("code") or r.get("stk_cd"))
            if not code or code in seen:
                continue
            seen.add(code)
            out.append(code)
            n += 1
            if n >= FALLBACK_PER_MARKET:
                break
    return out


def _trader_extra_codes(day):
    """당일 보유 종목 + 당일 매매·오류 로그에 나온 종목 코드 → `([codes], {code: name})`."""
    codes, names = [], {}
    try:
        import trader  # noqa: PLC0415 — 순환 import 회피
        st = trader._state() or {}
    except Exception:  # noqa: BLE001
        return codes, names

    def add(raw, name=""):
        code = kiwoom.clean_code(raw)
        if not code:
            return
        if name and code not in names:
            names[code] = str(name)
        if code not in codes:
            codes.append(code)

    for p in st.get("positions") or []:
        if isinstance(p, dict):
            add(p.get("code"), p.get("name"))
    for r in st.get("cb_pending") or []:
        if isinstance(r, dict) and str(r.get("day") or "") in ("", day):
            add(r.get("code"), r.get("name"))
    for e in st.get("log") or []:
        if isinstance(e, dict) and str(e.get("day") or "") == day:
            add(e.get("code"), e.get("name"))
    return codes, names


def collect_codes(day=None, client=None):
    """아카이브 대상 종목 — `(codes, names, source)`.

    ① 당일 `ws_feed` 유니버스(200종목) — trader 가 오늘 `_ws_pool()` 로 고른 목록
    ② 비어 있으면(서버 재시작 등) `ka10032` 코스피 100 + 코스닥 100
    ③ + 당일 보유/거래 종목 코드 (중복 제거)
    """
    day = _day_str(day)
    names = {}
    uni, source = [], "ws_feed"
    try:
        import trader  # noqa: PLC0415
        uni = trader.ws_universe_codes(day) or []
        meta = getattr(trader, "_ws_meta", {}) or {}
        for c in uni:
            m = meta.get(c) or {}
            if m.get("name"):
                names[c] = str(m.get("name"))
    except Exception:  # noqa: BLE001
        uni = []
    if not uni:
        try:
            uni = fallback_universe(client) if client is not None else []
        except Exception:  # noqa: BLE001
            uni = []
        source = "ka10032" if uni else "none"

    codes, seen = [], set()
    for c in uni:
        code = kiwoom.clean_code(c)
        if code and code not in seen:
            seen.add(code)
            codes.append(code)
    extra, extra_names = _trader_extra_codes(day)
    for c in extra:
        if c not in seen:
            seen.add(c)
            codes.append(c)
    for c, nm in extra_names.items():
        names.setdefault(c, nm)
    return codes, names, source


# --------------------------------------------------------------------- 실행
def _write_done(day, summary):
    p = done_path(day)
    os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)
    os.replace(tmp, p)
    return p


def run_daily_archive(now=None, client=None, day=None, force=False,
                      sleep_fn=None, disk_fn=None):
    """평일 20:05 하루 1회 1분봉 아카이브 — 한 종목씩 받아 바로 gzip 기록(메모리 누적 0).

    반환 요약:
      `{ok, day, skipped, path, codes, saved, failed, bars, file_bytes, file_kb,
        elapsed_s, source, disk_free_mb}`
    `skipped` 값: ""(정상) · already_done · weekend · low_disk · no_client ·
                  no_codes · no_bars · all_failed
    """
    now = now or dt.datetime.now(KST)
    if day is None:
        day = now.strftime("%Y-%m-%d")
    day = _day_str(day)
    sleep_fn = sleep_fn or time.sleep

    try:
        d = dt.date.fromisoformat(day)
    except ValueError:
        return {"ok": False, "day": day, "skipped": "bad_day"}
    if not force and d.weekday() >= 5:
        print(f"[minute_archive] {day} 주말 — 건너뜀", flush=True)
        return {"ok": True, "day": day, "skipped": "weekend"}

    if not force and is_done(day):
        prev = read_done(day)
        print(f"[minute_archive] {day} 이미 완료(.done) — 건너뜀", flush=True)
        return dict(prev, ok=True, day=day, skipped="already_done")

    # ── 디스크 여유 확인 (500MB 미만이면 즉시 중단)
    os.makedirs(data_dir(), exist_ok=True)
    try:
        du = (disk_fn or shutil.disk_usage)(data_dir())
        free = int(du.free)
    except Exception as e:  # noqa: BLE001
        free = 0
        print(f"[minute_archive] 디스크 확인 실패({e}) — 중단", flush=True)
    free_mb = int(free // (1024 * 1024))
    if free < MIN_FREE_BYTES:
        print(f"[minute_archive] {day} 중단 — 디스크 여유 {free_mb}MB < "
              f"{MIN_FREE_BYTES // (1024 * 1024)}MB", flush=True)
        return {"ok": False, "day": day, "skipped": "low_disk", "disk_free_mb": free_mb}

    # ── 키움 클라이언트 — 없으면 조용히 건너뛴다
    if client is None:
        try:
            import trader  # noqa: PLC0415
            client = trader.client()
        except Exception as e:  # noqa: BLE001
            print(f"[minute_archive] {day} 건너뜀 — 키움 클라이언트 없음({str(e)[:80]})", flush=True)
            return {"ok": False, "day": day, "skipped": "no_client", "disk_free_mb": free_mb}

    # ── 대상 종목
    codes, names, source = collect_codes(day, client=client)
    if not codes:
        print(f"[minute_archive] {day} 대상 종목 0 — 건너뜀", flush=True)
        return {"ok": False, "day": day, "skipped": "no_codes", "disk_free_mb": free_mb}

    path = archive_path(day)
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    t0 = time.time()
    saved = total_bars = 0
    errors = empty = 0
    failed_codes = []

    try:
        with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=6) as gz:
            for i, code in enumerate(codes):
                if i:
                    sleep_fn(RATE_GAP_S)          # 키움 유량(초당 3회) 보호
                try:
                    rows = client.chart_pages(
                        {"stk_cd": f"{code}_AL", "tic_scope": "1", "upd_stkpc_tp": "1"}, 1)
                    bars = engine.kc_rows_to_bars(rows)
                    del rows                        # 원본 응답 참조 즉시 해제
                    todays = today_bars(bars, day)
                    del bars
                    if not todays:
                        del todays
                        empty += 1
                        failed_codes.append(code)
                        continue
                    gz.write(_record_line(code, names.get(code) or code, todays))
                    saved += 1
                    total_bars += len(todays)
                    del todays                      # 종목당 처리 후 참조 해제(메모리 누적 0)
                except Exception as e:  # noqa: BLE001 — 실패 종목은 건너뛰고 계속
                    errors += 1
                    failed_codes.append(code)
                    print(f"[minute_archive] {code} 실패 — 건너뜀({type(e).__name__}: "
                          f"{str(e)[:80]})", flush=True)
                    continue
    except Exception as e:  # noqa: BLE001 — 파일 쓰기 실패 등
        try:
            os.remove(tmp)
        except OSError:
            pass
        print(f"[minute_archive] {day} 쓰기 실패 — {type(e).__name__}: {str(e)[:100]}", flush=True)
        return {"ok": False, "day": day, "skipped": "write_error",
                "error": str(e)[:160], "disk_free_mb": free_mb}

    elapsed = round(time.time() - t0, 2)

    # 전부 예외로 실패했으면 완료 표시를 남기지 않는다(창 안에서 다시 시도)
    if errors == len(codes) and saved == 0:
        try:
            os.remove(tmp)
        except OSError:
            pass
        print(f"[minute_archive] {day} 전 종목 실패({errors}/{len(codes)}) — 다시 시도 필요",
              flush=True)
        return {"ok": False, "day": day, "skipped": "all_failed", "codes": len(codes),
                "failed": failed, "elapsed_s": elapsed, "source": source,
                "disk_free_mb": free_mb}

    file_bytes = 0
    if saved > 0:
        os.replace(tmp, path)
        try:
            file_bytes = os.path.getsize(path)
        except OSError:
            file_bytes = 0
    else:
        # 휴장일 등 — 봉이 하나도 없으면 빈 파일은 남기지 않고 완료 표시만(같은 날 재시도 방지)
        try:
            os.remove(tmp)
        except OSError:
            pass

    summary = {
        "ok": True,
        "day": day,
        "skipped": "no_bars" if saved == 0 else "",
        "path": path if saved > 0 else "",
        "codes": len(codes),
        "saved": saved,
        "failed": len(failed_codes),
        "failed_codes": failed_codes[:20],
        "bars": total_bars,
        "file_bytes": file_bytes,
        "file_kb": round(file_bytes / 1024.0, 1),
        "elapsed_s": elapsed,
        "source": source,
        "created_at": now.isoformat(timespec="seconds") if isinstance(now, dt.datetime)
                      else dt.datetime.now(KST).isoformat(timespec="seconds"),
    }
    _write_done(day, summary)
    print(f"[minute_archive] {day} 저장 {saved}종목 · {total_bars}봉 · "
          f"{round(file_bytes / 1024.0, 1)}KB · {elapsed}s · 실패 {len(failed_codes)} "
          f"({source})", flush=True)
    return dict(summary, disk_free_mb=free_mb)


def read_records(day=None):
    """저장된 `.jsonl.gz` 하나를 읽어 레코드 목록으로 — 없으면 `[]`."""
    p = archive_path(day)
    out = []
    try:
        with gzip.open(p, "rt", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    rec = json.loads(line)
                    if isinstance(rec, dict):
                        out.append(rec)
    except FileNotFoundError:
        return []
    return out
