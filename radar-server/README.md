# 짝선 레이더 — 단독 PWA + AWS 백그라운드 서버

피클 미니앱으로 만들었던 `짝선 레이더`를 **독립 웹앱(PWA)** 으로 옮기고, AWS 서울 서버
(`3.36.244.138`, 포트 80)가 **화면·API·키움 중계·백그라운드 스캔·수익률 백테스트**를
한 번에 맡는 구성입니다.

```
폰 크롬  ──HTTP──▶  3.36.244.138:80  (server.py 하나)
                        │
                        ├─ GET  /                 단독 앱 화면 (PWA)
                        ├─ GET  /manifest.json·/sw.js·/icon-*.png
                        ├─ GET  /health           {"ok": true}          ← 예전 중계와 동일
                        ├─ POST /chart            키움 ka10080 중계      ← 예전 중계와 동일
                        └─ /api/...               스캔·관심종목·백테스트
                        │
                        └─▶ 키움 REST API (api.kiwoom.com) · 야후 일봉 · 네이버 목록
```

## 왜 서버에서 프론트까지 같이 서빙하나

GitHub Pages(HTTPS)에서 `http://3.36.244.138`(HTTP)로 API를 부르면 브라우저가
**Mixed Content** 로 막습니다. 그래서 화면도, API도 같은 HTTP 오리진(포트 80)에서
서빙합니다. 설치 후에는 `http://3.36.244.138/` 을 열고 **홈 화면에 추가**하면
일반 앱처럼 뜹니다(주소창 없는 standalone).

## 설치 (한 줄)

```bash
curl -fsSL https://raw.githubusercontent.com/vipbong3379-gif/vip777/main/radar-server/install.sh | sudo bash
```

스크립트가 하는 일:

1. `/opt/kiwoom_relay.py`(또는 systemd 유닛·환경변수)에서 **앱키·시크릿키·중계 토큰을 자동 추출**
   → `/opt/radar/config.json` (권한 600). 키를 다시 입력할 필요 없음.
2. 최신 코드를 `/opt/radar` 로 내려받고 `flask`·`requests` 설치(apt 우선, 실패하면 pip).
3. 예전 `kiwoom-relay.service` 를 멈추고 `radar.service`(포트 80, 부팅 시 자동,
   `Restart=always`)를 등록·시작.
4. `/health` · `/chart` · `/` 를 **직접 호출해 확인**하고 결과를 출력.
   `/health` 가 안 뜨면 radar 를 내리고 **예전 중계를 자동으로 되살립니다**(롤백).

다시 실행해도 안전합니다. `/opt/radar/data`(DB·캐시·백테스트 결과)는 그대로 둡니다.

## 파일

| 파일 | 역할 |
|---|---|
| `server.py` | Flask 라우터: PWA 정적 서빙 + `/health`·`/chart`(중계 호환) + `/api/*` + 백그라운드 스캔 스레드 + 백테스트 스레드 |
| `engine.py` | 8가중 이평선·7개 타임프레임 판정 엔진 (미니앱과 같은 계산, 키움 통합차트 `_AL`) |
| `kiwoom.py` | 키움 REST 직접 호출(토큰 발급·`ka10080` 페이지 이어받기·초당 호출 간격) |
| `backtest.py` | 과거 날짜 판정 + 수익률 계산 + 타임프레임별 집계 |
| `static/` | `index.html`(단독 앱 화면) · `manifest.json` · `sw.js` · 아이콘 192/512 |
| `install.sh` | AWS 원클릭 설치 |
| `tests/test_backtest.py` | 백테스트 엔진 단위 테스트 10개 (네트워크 없음) |
| `tests/test_today_break.py` | 당일 첫 돌파(밑→위) 판정 테스트 10개 (위→아래 재돌파·전일부터 위 제외) |
| `tests/test_server_modes.py` | 서버 스캔 모드(`up3`·`up3_top100`·`top200`) 단위 테스트 5개 |
| `tests/test_recommend.py` | 일봉 배열(5·20·60일선)·🎯 오늘의 추천 필터 테스트 5개 |

## API

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/health` | `{"ok": true}` (예전 중계와 동일) |
| POST | `/chart` | 헤더 `X-Relay-Token`, 본문 `{path, api_id, list_key, pages, payload}` → `{"ok":true,"rows":[…]}` (예전 중계와 동일) |
| GET | `/api/load?mode=up3\|up3_top100\|top200` | 마지막 완료 스캔 + 관심종목 + 진행 상태 |
| GET | `/api/load?code=005930` | 저장된 종목 상세(7쌍·차트) |
| GET | `/api/universe?mode=` | 스캔 대상 목록 (`up3`·`up3_top100`·`top200`) |
| POST | `/api/scan_bg` `{mode}` | **서버 백그라운드 스캔 시작** (앱을 꺼도 계속) |
| GET | `/api/scan_status` | 진행률(`done/total/hits/eta_s`) |
| POST | `/api/scan_stop` | 진행 중 스캔 중지(지금까지 결과는 보존) |
| POST | `/api/scan_one` `{q}` | 종목 1건 정밀 검사 |
| POST | `/api/watch_add` · `/api/watch_remove` · `/api/watch_refresh` | 관심종목 |
| GET | `/api/days?n=14` | 백테스트용 최근 거래일 (키움 봉 날짜 기준 — 야후 지수 누락 보정) |
| POST | `/api/backtest_bg` `{date, mode, limit?}` | **과거 날짜 백테스트 시작** (`mode`: `up3`·`up3_top100`·`top100`·`top200`) |
| GET | `/api/backtest_status` | 진행률 |
| POST | `/api/backtest_stop` | 중지 |
| GET | `/api/backtest_result?date=&mode=` | 저장된 결과(요약·TF표·종목) |
| GET | `/api/backtest_list` | 저장된 백테스트 목록 |

예전 방식(앱이 배치를 돌리는) `POST /api/scan_start`·`/api/scan_batch`·`/api/scan_finish` 도
호환용으로 남아 있습니다.

## 📊 수익률 테스트(백테스트) 로직

1. **대상 고르기** — 전 시장(코스피+코스닥, 약 2,600종목) 일봉을 받아 기준일 `D`의
   등락률 `+3% 이상` 전 종목 · **그 중 당일 거래대금 상위 100** · 거래대금 상위 100/200
   종목을 고릅니다. (일봉은 6시간 캐시)
   - 모드: `up3`(당일 +3%) · `up3_top100`(🔥 +3%·거래대금100) · `top100` · `top200`
   - `up3_top100` 은 먼저 `+3% 이상`(등락률) 으로 거른 뒤 그 안에서 거래대금
     (`종가 × 거래량`) 내림차순 상위 100개만 남깁니다. 화면에서는 두 번째 버튼이에요.
2. **그날 시점으로 되감기** — 종목마다 키움 통합차트 분봉(5·10·15·30·60분)을 받아
   **`D`일 15:30 봉까지만 잘라** `engine._run_plan` 으로 7개 타임프레임
   (`주↔일`, `일↔120`, `120↔60`, `60↔30`, `30↔15`, `15↔10`, `10↔5`) 포착을 판정합니다.
   - 분봉 페이지 수는 날짜가 얼마나 과거인지에 따라 자동으로 늘립니다(1~5페이지).
   - 과거 봉이 모자란 쌍은 `supported=false` → **데이터 부족(미산출)** 로 표시합니다.
3. **수익률** — 진입가는 `D`일 종가, 현재가는 오늘 종가(장중이면 현재가),
   최고 수익률은 `D+1 ~ 오늘` 일봉·분봉 고가, 최대 낙폭은 같은 구간 최저가 기준.
4. **집계** — 타임프레임별로 포착 종목 수·승률·평균 현재 수익률·평균 최고 수익률·평균 낙폭을
   내고 평균 수익률 1위에 👑 를 붙입니다.
5. 결과는 `data/backtest/{mode}_{date}.json` 에 남아 다시 열어도 바로 보입니다.
   (`up3_2026-12-09.json` / `up3_top100_2026-12-09.json` 처럼 모드별로 따로 저장)
6. **목록 정렬** — `포착됐던 종목` 목록 위 칩으로 `📈 현재 수익률 순`(`return_pct`) ·
   `🏆 최고 수익률 순`(`max_return_pct`) · `🔥 기준일 등락률 순`(`chg`) 을 골라 볼 수 있습니다.
   마지막 선택은 `localStorage`(`btsort`)에 남아 날짜·모드를 바꾸거나 다시 열어도 유지됩니다.

## 📡 실시간 스캔 모드

| 모드 | 대상 |
|---|---|
| `up3` | 오늘 등락률 `+3% 이상` 전 종목 (네이버 랭킹, 등락률 순) |
| `up3_top100` | 오늘 `+3% 이상` 중 **당일 거래대금 상위 100종목** (거래대금 순 · 10분 캐시) |
| `top200` | 거래대금 상위 200종목 (코스피·코스닥 각 100) |

목록 정렬 칩: `📊 성립 많은 순` · `💰 거래대금 % 순` · `📈 등락률 순`(현재가/전일종가 내림차순,
`sessionStorage` 에 유지).

## 🎯 오늘의 추천 · 📉 역배열 (일봉 배열)

**일봉 배열** — 종목마다 일봉 종가 단순이평 `MA5 · MA20 · MA60` 으로 판정해
`daily_align` 을 함께 저장합니다(`engine.daily_align`).

| 값 | 의미 | 카드 배지 |
|---|---|---|
| `rev` | 역배열 `MA5 < MA20 < MA60` | `📉 역배열` |
| `fwd` | 정배열 `MA5 > MA20 > MA60` | `📈 정배열` |
| `mix` | 혼조 | `➖ 혼조` |
| 빈 값 | 일봉 60봉 미만(신규상장 등) 또는 옛 저장 결과 | 배지 없음 |

**🎯 오늘의 추천** — `실시간 스캔`·`수익률 테스트` 두 탭 모두에 있는 원터치 토글.
켜면 아래 네 조건을 **모두** 만족하는 종목만 남습니다(`engine.recommend_ok`).

1. `daily_align === 'rev'` — 일봉 역배열(5일선 < 20일선 < 60일선)
2. `15↔10` 포착 포함 **또는** 2쌍 이상 동시 성립
3. 기준일(당일) 등락률 `+5% ~ +15%`
4. 당일 첫 돌파(포착) — 기존 `day_break_check` 기준 그대로

- 켜면 TF·짝선·2쌍 칩 대신 추천 조건만 적용되고, 카드에는 걸러진 쌍을 모두 보여 줍니다.
- `📉 역배열만` 칩은 역배열 종목만 따로 보는 단독 필터입니다(다른 칩과 같이 쓸 수 있음).
- 안내 줄에 조건과 걸러진 종목 수(`🎯 3종목 · 역배열 · 15↔10/2쌍+ · +5~15%`)를 표시합니다.
- 선택은 실시간 스캔 `sessionStorage`(`rec`·`rev`) · 수익률 테스트 `localStorage`
  (`btrec`·`btrev`) 에 남습니다.
- **하위 호환**: `daily_align`·`rec`·`chg` 가 없는 옛 스캔 DB/백테스트 JSON 도 그대로 열립니다
  (DB 는 `ALTER TABLE` 로 열만 추가, 옛 값은 `NULL` → 배지 없음·필터 0종목 +
  "예전 기록이라 일봉 배열이 없어요" 안내). 다시 스캔/백테스트를 돌리면 채워집니다.

> 분봉 캐시(`data/kcache/bt`)는 12시간 유지되므로, 같은 종목이면 두 번째 날짜부터는
> 계산이 훨씬 빠릅니다.

## 알아둘 점

### 포착 기준 — 당일 첫 돌파(밑→위)만

포착은 **당일 처음으로 상위TF 종가가 이평선 MA(N)을 아래→위로 뚫은 경우** 하나뿐입니다
(실시간 스캔·백테스트 공통, `engine.day_break_check`).

- 전일(직전 상위 봉) 종가가 그 시점 이평선 **아래**에서 출발해야 합니다.
- 당일 첫 봉 시가가 이평선 **위**면(갭 출발) 제외 — 장 시작부터 이미 위였던 것으로 봅니다.
- 첫 돌파 이전 당일 봉의 종가·시가 중 하나라도 이평선 위였으면 제외 —
  "위에 있다가 밑으로 빠졌다 다시 올라타는" 재돌파입니다.
- 그 뒤는 기존 규칙 그대로: 같은 시간대 하위 분봉 짝선 MA(2N) **미돌파**(아직 아래) +
  현재 하위 짝선 아래. 돌파한 봉과 시간이 겹치는 하위 봉은 차트에 주황 띠로 표시됩니다.

판정 결과에는 쌍마다 `break_state` 가 붙습니다 — `first`(당일 첫 돌파·포착),
`rebound`(당일 위→아래 재돌파·제외), `held`(전일부터 이미 위·제외), `none`(미돌파/현재 아래).
상세 화면의 짝선 표에서 제외된 이유를 볼 수 있습니다.

- 키움 REST 초당 호출 제한(4회/초) 때문에 **서버가 직접 간격을 벌립니다**(`KIWOOM_API_GAP`, 기본 0.26초).
  전 시장 `+3%` 스캔은 약 200~400종목 · 10분 안팎, **`up3_top100` 은 100종목만 돌아 3~5분**,
  백테스트는 첫 실행 10~15분 정도 걸립니다.
- 스캔과 백테스트는 **동시에 하나만** 돌아갑니다(같은 호출 한도를 나눠 쓰지 않도록).
- 새 스캔이 100% 끝나기 전에는 **직전 완료 목록을 지우지 않습니다**. 중간에 중지해도
  그때까지 스캔된 결과는 남습니다.
- 환경변수: `PORT`(기본 80), `DATA_DIR`(기본 `./data`), `KIWOOM_APP_KEY`, `KIWOOM_SECRET_KEY`,
  `RELAY_TOKEN`, `RELAY_UPSTREAM`(설정하면 `/chart` 를 그 주소로 넘김 — 로컬 테스트용),
  `KIWOOM_API_GAP`, `KIWOOM_CACHE_TTL`.

## 로컬에서 돌려 보기

```bash
cd radar-server
mkdir -p data && echo '{"host":"http://127.0.0.1:8099","token":"<토큰>"}' > data/config.json
PORT=8099 DATA_DIR=./data python3 server.py
python3 tests/test_backtest.py      # 엔진 단위 테스트
python3 tests/test_today_break.py   # 당일 첫 돌파 판정 테스트
python3 tests/test_server_modes.py  # 서버 모드(up3 / up3_top100 / top200) 테스트
python3 tests/test_recommend.py     # 일봉 배열·🎯 오늘의 추천 필터 테스트
```

## 문제가 생기면

```bash
sudo systemctl status radar
sudo journalctl -u radar -n 100 --no-pager
curl -s http://127.0.0.1/health
```

`/chart` 가 401 이면 `config.json` 의 `token` 이 예전 중계 토큰과 같은지 확인하세요.
키움 응답이 `IP가 등록되지 않았습니다` 면 키움 REST API 홈페이지의 **계좌 APP KEY 관리**에
서버 고정 IP(`3.36.244.138`)가 등록돼 있는지 확인하면 됩니다.
