"""📰 종목 뉴스 헤드라인 → ✨ 기대감 재료 / ⚠️ 재료 소멸 주의 (👑 대장주 관찰용).

김규봉님 기준(2026-12-15)
  "그날 제일 핫하고 시선이 쏠리고 뉴스와 재료가 붙고 소멸뉴스가 아닌 기대뉴스가 붙어야
   되지 않을까요? 기대감으로 돈이 들어와야 한다 봅니다"
  → 대장주 후보의 **오늘 헤드라인**을 읽어 성격을 나누고, 점수에 작은 가감(`mat_adj`)과
    배지(✨ 기대감 재료 / ⚠️ 재료 소멸 주의)로 보여 준다.

무엇을 읽나
  · 네이버 증권 **종목 뉴스**(`m.stock.naver.com/api/news/stock/{code}`)의 헤드라인만 읽는다.
    (본문은 쓰지 않는다 — 제목 한 줄이 그날의 재료를 가장 압축해서 보여 준다)
  · 키움 API 유량과는 무관한 통로라 자동매매·스캔과 겹치지 않는다.

서버(512MB RAM) 원칙
  · **종목당 20분 캐시**(`NEWS_TTL_S`) — 화면이 3분마다 새로 떠도 뉴스는 거의 안 나간다.
  · 한 번 계산에 **최대 `MAX_PER_COMPUTE`(8)종목 · `BUDGET_S`(6초)** 만. 남으면 다음 계산에서.
  · 실패·차단·타임아웃은 **조용히 unknown**(`state=""`) — 대장주 화면은 그대로 뜬다.
  · 응답에서 제목·링크·시각만 남기고 본문·이미지는 버린다.

이 모듈은 **관찰·표시용**이다 — 매수 규칙(trader·engine)은 건드리지 않는다.
"""

from __future__ import annotations

import datetime as dt
import html
import re
import threading
import time

try:                                   # 서버에는 requests 가 있고, 테스트는 없어도 돈다
    import requests
except Exception:                      # noqa: BLE001
    requests = None

KST = dt.timezone(dt.timedelta(hours=9))

NEWS_URL = "https://m.stock.naver.com/api/news/stock/%s"
NEWS_TTL_S = 20 * 60                   # 종목당 캐시 20분
NEWS_FAIL_TTL_S = 5 * 60               # 실패(빈 응답)는 5분만 기억 — 잠시 뒤 다시 시도
NEWS_MAX_ITEMS = 12                    # 한 번에 볼 헤드라인 수
NEWS_KEEP = 3                          # 화면에 남길 헤드라인 수
NEWS_FRESH_DAYS = 2                    # 오늘·어제 기사만(재료는 하루면 늙는다)
MAX_PER_COMPUTE = 8                    # 한 번 계산에서 새로 받을 종목 수
BUDGET_S = 6.0                         # 한 번 계산의 뉴스 통신 예산(초)
TIMEOUT_S = 2.0
CACHE_MAX = 500                        # 512MB — 종목 수만큼만

# ---------------------------------------------------------------- 점수 가감
#  기대감은 +5 ~ +8, 소멸·악재는 -8 ~ -12. 대장 순위를 뒤집을 만큼은 아니고,
#  비슷한 점수의 종목·테마 사이에서 **돈이 붙는 쪽**을 앞세우는 크기다.
ADJ_EXPECT_MILD, ADJ_EXPECT_STRONG = 5, 8
ADJ_FADE_MILD, ADJ_FADE_STRONG = -8, -12

# ================================================================ 키워드 사전
#  값은 무게(1~3). 같은 제목에 여러 개가 걸리면 더해진다.
EXPECT_WORDS = {
    # 수주·계약 — 가장 강한 기대감
    "수주": 3, "수주잔고": 2, "공급계약": 3, "계약체결": 2, "계약 체결": 2,
    "납품": 2, "공급 확대": 2, "단독 수주": 3, "선정": 1,
    # 바이오 — 신약·임상·허가
    "신약": 3, "임상": 2, "품목허가": 3, "허가": 2, "승인": 2, "FDA": 3,
    "기술이전": 3, "기술 이전": 3, "라이선스": 2, "특허": 1,
    # 실적 — 호전
    "어닝서프라이즈": 3, "사상 최대": 2, "최대 실적": 2, "흑자전환": 3, "흑자 전환": 3,
    "영업이익 증가": 2, "실적 호전": 2, "실적개선": 2, "실적 개선": 2,
    "목표가 상향": 2, "목표주가 상향": 2, "목표가↑": 2,
    # 정책·수혜
    "정부": 1, "정책": 2, "예산": 2, "국책": 2, "지원사업": 2, "수혜": 2, "규제 완화": 2,
    # M&A·지분
    "인수": 1, "합병": 2, "M&A": 3, "지분 인수": 2, "경영권 인수": 3,
    # 신기술·사업
    "신기술": 2, "상용화": 2, "양산": 2, "진출": 2, "협력": 1, "업무협약": 2, "MOU": 2,
    "수출": 2, "증설": 2, "투자 확대": 2, "신제품": 2, "출시": 2, "수요": 1,
    "공급 부족": 2, "가격 인상": 2, "호재": 1,
    # 주주환원·가격
    "자사주": 2, "배당": 1, "무상증자": 2, "신고가": 2, "최고가": 1,
}

FADE_WORDS = {
    # 자금 조달 — 재료 소멸의 대표
    "유상증자": 3, "전환사채": 3, "교환사채": 2, "신주인수권": 2, "CB": 2, "BW": 2,
    "제3자배정": 2,
    # 악재·리스크
    "횡령": 3, "배임": 3, "감사의견": 3, "의견거절": 3, "관리종목": 2, "상장폐지": 3,
    "불성실": 3, "압수수색": 3, "경영권 분쟁": 2,
    # 실적 — 부진
    "적자": 2, "영업손실": 2, "순손실": 2, "실적 부진": 3, "실적부진": 3, "어닝쇼크": 3,
    "목표가 하향": 2, "목표주가 하향": 2, "하향": 1,
    # 사고·제재
    "소송": 2, "제재": 2, "과징금": 2, "리콜": 2, "화재": 2, "파업": 2, "조업 중단": 2,
    # 수급·분위기
    "공매도": 1, "차익 실현": 1, "차익실현": 1, "재료 소멸": 3, "재료소멸": 3,
    "급락": 1, "폭락": 1, "우려": 1, "악재": 1, "하한가": 2,
    # 계획이 어긋남
    "감자": 2, "결손": 2, "취소": 2, "철회": 2, "지연": 1, "중단": 1,
}

STATE_LABEL = {"expect": "✨ 기대감 재료", "fade": "⚠️ 재료 소멸 주의",
               "neutral": "재료 중립", "": "재료 확인 중"}
STATE_SHORT = {"expect": "✨ 기대", "fade": "⚠️ 소멸", "neutral": "·", "": ""}

# 시황·장 전체 기사 — 종목에 그대로 붙으면 '폭락장' 한 줄로 모든 종목이 ⚠️가 된다.
# 제목에 **그 종목 이름이 있을 때만** 이 기사도 그 종목 재료로 본다.
MARKET_WORDS = (
    "코스피", "코스닥", "증시", "지수", "개미", "외국인", "외인", "기관", "연준",
    "환율", "금리", "폭락장", "급락장", "마감", "장중", "시황", "상한가", "하한가",
    "먼데이", "검은 금요일", "주간", "일일", "종합",
)

_lock = threading.Lock()
_cache = {}                            # {code: (ts, data)}
_fetcher = None                        # 테스트가 갈아 끼운다
_enabled = {"on": True}
_budget = {"ts": 0.0, "left": 0}


def set_fetcher(fn):
    """헤드라인 조회를 바꿔 끼운다 — `fn(code) -> [{'title','url','when'}, ...]`."""
    global _fetcher
    _fetcher = fn


def set_enabled(on):
    """뉴스 조회 자체를 끈다(테스트·차단 상황). 끄면 state=""로 조용히 넘어간다."""
    _enabled["on"] = bool(on)


def clear_cache():
    with _lock:
        _cache.clear()
    _budget.update(ts=0.0, left=0)


# ================================================================ 분류
_WS_RE = re.compile(r"\s+")


def _hits(title, words):
    """제목에 걸린 단어들 — `(무게합, [단어…])`. 긴 단어를 먼저 봐 중복을 줄인다."""
    t = str(title or "")
    if not t:
        return 0, []
    up = t.upper()
    total, hit = 0, []
    for w in sorted(words, key=len, reverse=True):
        key = w.upper() if w.isascii() else w
        src = up if w.isascii() else t
        if key in src:
            total += int(words[w])
            hit.append(w)
    return total, hit


def _direct(title, name):
    """제목에 그 종목 이름이 있나(직접 기사)."""
    nm = str(name or "").strip()
    return bool(nm) and nm in str(title or "")


def _market(title):
    return any(w in str(title or "") for w in MARKET_WORDS)


def classify(title, name=""):
    """헤드라인 한 줄 → `{state, e, f, hits, direct, mult}`.

    무게는 **그 종목 이름이 제목에 있을 때 1.0**, 없으면 0.5 — 남의 종목·업종 기사가
    내 종목 대장 자리를 흔들지 않게. 시황·장 전체 기사(코스피·개미·마감…)는 이름이
    있을 때만 재료로 본다.

    · 소멸·악재가 기대감보다 **같거나 크면** fade (악재가 이기면 배지도 경고)
    · 기대감만 있으면 expect
    · 어느 쪽도 안 걸리면 neutral (시황·단순 보도)
    """
    t = str(title or "")
    direct = _direct(t, name)
    if _market(t) and not direct:
        return {"state": "neutral", "e": 0.0, "f": 0.0, "hits": [],
                "expect": [], "fade": [], "direct": False, "mult": 0.0}
    mult = 1.0 if direct else 0.5
    e, eh = _hits(t, EXPECT_WORDS)
    f, fh = _hits(t, FADE_WORDS)
    e, f = e * mult, f * mult
    if f >= 2 and f >= e:
        state = "fade"
    elif e >= 1 and e > f:
        state = "expect"
    else:
        state = "neutral"
    return {"state": state, "e": round(e, 2), "f": round(f, 2), "hits": eh + fh,
            "expect": eh, "fade": fh, "direct": direct, "mult": mult}


def _adj(state, e, f):
    if state == "expect":
        return int(ADJ_EXPECT_STRONG if e >= 4 else ADJ_EXPECT_MILD)
    if state == "fade":
        return int(ADJ_FADE_STRONG if f >= 6 else ADJ_FADE_MILD)
    return 0


def _when(raw):
    """'202612151606' → ('12/15 16:06', '2026-12-15')."""
    s = str(raw or "")
    if len(s) < 12 or not s[:12].isdigit():
        return "", ""
    return "%s/%s %s:%s" % (s[4:6], s[6:8], s[8:10], s[10:12]), \
        "%s-%s-%s" % (s[:4], s[4:6], s[6:8])


def parse_items(payload):
    """네이버 응답(그룹 목록) → `[{title, url, when, day, office}]` (최신순·중복 제거)."""
    groups = payload if isinstance(payload, list) else (payload or {}).get("items") or []
    out, seen = [], set()
    for g in groups:
        items = (g or {}).get("items") if isinstance(g, dict) else None
        for it in (items or ([g] if isinstance(g, dict) and g.get("title") else [])):
            if not isinstance(it, dict):
                continue
            title = html.unescape(str(it.get("title") or it.get("titleFull") or "")).strip()
            title = _WS_RE.sub(" ", title)
            if not title or title in seen:
                continue
            seen.add(title)
            when, day = _when(it.get("datetime"))
            out.append({"title": title,
                        "url": str(it.get("mobileNewsUrl") or it.get("url") or ""),
                        "when": when, "day": day,
                        "office": str(it.get("officeName") or "")})
    out.sort(key=lambda x: x["when"], reverse=True)
    return out[:NEWS_MAX_ITEMS]


def _fetch(code):
    """종목 헤드라인 — 실패하면 빈 목록(예외를 올리지 않는다)."""
    if _fetcher is not None:
        try:
            return _fetcher(code) or []
        except Exception:              # noqa: BLE001 — 대역·차단 모두 조용히
            return []
    if requests is None or not _enabled["on"]:
        return []
    url = NEWS_URL % str(code or "")
    try:
        r = requests.get(url, timeout=TIMEOUT_S,
                         headers={"User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36",
                                  "Referer": "https://m.stock.naver.com/",
                                  "Accept": "application/json"},
                         params={"pageSize": NEWS_MAX_ITEMS, "page": 1})
        if r.status_code != 200:
            return []
        return parse_items(r.json())
    except Exception:                  # noqa: BLE001 — 화면은 뉴스 없이도 뜬다
        return []


def _recent(items, today=None):
    """오늘·어제 기사만 — 재료는 하루면 늙는다. 날짜가 없으면 남긴다."""
    t = today or dt.datetime.now(KST).date()
    if isinstance(t, str):
        try:
            t = dt.date.fromisoformat(t[:10])
        except ValueError:
            t = dt.datetime.now(KST).date()
    floor = (t - dt.timedelta(days=NEWS_FRESH_DAYS)).isoformat()
    keep = [x for x in items if not x.get("day") or x["day"] >= floor]
    return keep or items[:NEWS_KEEP]


def stock_news(code, name="", today=None, fresh=False):
    """종목 하나의 뉴스 요약 — `{ok, state, adj, e, f, hits, top, items, asof, cached}`.

    `state=""` 은 '아직 확인 못 함'(차단·실패·예산 소진)이다. 캐시 20분.
    `name` 을 주면 그 종목 이름이 든 기사를 1.0, 아니면 0.5 무게로 본다.
    """
    code = str(code or "").strip()
    out = {"ok": False, "state": "", "adj": 0, "e": 0.0, "f": 0.0, "hits": [],
           "top": None, "items": [], "asof": "", "cached": False}
    if not code:
        return out
    now = time.time()
    hit = _cache.get((code, str(name or "")))
    if hit and not fresh and now - hit[0] < NEWS_TTL_S:
        out = dict(hit[1])
        out["cached"] = True
        return out
    if not _enabled["on"]:
        return out
    if not _take_budget():
        return out
    items = _recent(_fetch(code), today=today)
    key = (code, str(name or ""))
    if not items:
        with _lock:
            # 실패도 잠시 기억 — 계속 두드리지 않되 5분 뒤엔 다시 시도한다
            _cache[key] = (now - NEWS_TTL_S + NEWS_FAIL_TTL_S, out)
        return out
    scored = []
    for it in items:
        c = classify(it["title"], name)
        scored.append(dict(it, **c))
    # 배지는 **그 종목 이름이 든 기사**만 보고 단다 — 남의 종목·업종 기사로 ⚠️가 붙으면
    # 대장주 화면이 하루 종일 경고투성이가 된다(정확도 우선).
    e_sum = round(sum(x["e"] for x in scored if x["direct"]), 2)
    f_sum = round(sum(x["f"] for x in scored if x["direct"]), 2)
    if f_sum >= 2 and f_sum >= e_sum:
        state = "fade"
    elif e_sum >= 2 and e_sum > f_sum:
        state = "expect"
    else:
        state = "neutral"
    hits = []
    for x in scored:
        if not x["direct"]:
            continue
        for w in x["hits"]:
            if w not in hits:
                hits.append(w)
    # 배지에 달 제목 — 그 종목 이름이 든 기사 중 가장 강한 것 → 없으면 전체에서 가장 강한 것
    cand = [x for x in scored if x["state"] != "neutral"]
    direct = [x for x in cand if x["direct"]]
    pool = direct or cand or scored
    pick = max(pool, key=lambda x: (abs(x["e"] - x["f"]), x["when"]))
    out = {"ok": True, "state": state, "adj": _adj(state, e_sum, f_sum),
           "e": e_sum, "f": f_sum, "hits": hits[:8],
           "top": {"t": pick["title"], "url": pick["url"], "when": pick["when"],
                   "state": pick["state"]},
           "items": [{"t": x["title"], "url": x["url"], "when": x["when"],
                      "state": x["state"]} for x in scored[:NEWS_KEEP]],
           "asof": dt.datetime.now(KST).strftime("%H:%M"), "cached": False}
    with _lock:
        if len(_cache) >= CACHE_MAX:   # 오래된 것부터 정리(메모리 보호)
            for k in sorted(_cache, key=lambda c: _cache[c][0])[:CACHE_MAX // 5]:
                _cache.pop(k, None)
        _cache[key] = (now, out)
    return out


def _take_budget():
    """한 번 계산(같은 분)에 새로 받을 종목 수·시간을 제한한다."""
    now = time.time()
    if now - _budget["ts"] > 60 or _budget["left"] <= 0:
        _budget.update(ts=now, left=MAX_PER_COMPUTE)
    if _budget["left"] <= 0:
        return False
    _budget["left"] -= 1
    return True


def attach(rows, today=None, deadline=None):
    """대장주 행들에 뉴스 요약을 붙이고 `mat_adj` 를 채운다(최대 `NEWS_KEEP`개 확인).

    `deadline`(time.time 기준)을 넘기면 남은 행은 `state=""` 로 둔다 — 화면은 그대로 뜬다.
    """
    left = None if deadline is None else float(deadline) - time.time()
    for m in rows or []:
        if left is not None and left <= 0:
            m.setdefault("news", {})["state"] = ""
            m["mat_adj"] = 0
            continue
        n = stock_news(m.get("code"), m.get("name") or "", today=today)
        m["news"] = n
        m["mat_adj"] = int(n.get("adj") or 0)
        if left is not None:
            left = float(deadline) - time.time()
    return rows


def theme_state(rows):
    """테마 하나의 재료 성격 — 대장주들의 ✨/⚠️ 다수결(+가감 합)."""
    ex = sum(1 for r in rows or [] if (r.get("news") or {}).get("state") == "expect")
    fd = sum(1 for r in rows or [] if (r.get("news") or {}).get("state") == "fade")
    un = sum(1 for r in rows or [] if not (r.get("news") or {}).get("state"))
    if ex == 0 and fd == 0:
        return "none" if un < len(rows or [1]) else "unknown"
    if ex > fd:
        return "expect"
    if fd > ex:
        return "fade"
    return "mixed"


def theme_adj(rows):
    """테마 가감 — 대장주 가감의 평균(정수)."""
    vals = [int(r.get("mat_adj") or 0) for r in rows or []
            if (r.get("news") or {}).get("state")]
    return int(round(sum(vals) / len(vals))) if vals else 0
