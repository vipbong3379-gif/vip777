#!/usr/bin/env bash
# =============================================================================
#  짝선 레이더 — 단독 PWA + 백그라운드 스캔 서버 (AWS Lightsail / Ubuntu)
#
#  설치:  curl -fsSL https://raw.githubusercontent.com/vipbong3379-gif/vip777/main/radar-server/install.sh | sudo bash
#
#  하는 일
#   1) 기존 /opt/kiwoom_relay.py(또는 환경변수)에서 키움 앱키·시크릿키·중계 토큰을 찾아
#      /opt/radar/config.json 에 보존한다 (키 재입력 없음)
#   2) /opt/radar 로 최신 코드를 내려받고 flask·requests·websockets 를 설치한다
#   3) kiwoom-relay.service 를 멈추고 radar.service(포트 80)를 등록·시작한다
#   4) /health 와 /chart 를 실제로 호출해 정상인지 확인하고 결과를 보여 준다
#
#  다시 실행해도 안전하다(데이터 폴더 /opt/radar/data 는 그대로 둔다).
# =============================================================================
set -uo pipefail

RAW="${RADAR_RAW:-https://raw.githubusercontent.com/vipbong3379-gif/vip777/main/radar-server}"
APP_DIR="${RADAR_DIR:-/opt/radar}"
DATA_DIR="$APP_DIR/data"
CONF="$DATA_DIR/config.json"
SVC=radar
OLD_SVC=kiwoom-relay
FILES="server.py auth.py engine.py backtest.py kiwoom.py ultra_bt.py trader.py ws_feed.py monitor.py leaders.py news.py strategy.py push.py trade_journal.py ind51.py strat3.py dart_risk.py closing_bet.py live_log.py shadow_lv2.py static/index.html static/auth.html static/manifest.json static/sw.js static/icon-192.png static/icon-512.png"
# 🔁 캐시 우회 — raw.githubusercontent CDN 이 예전 파일을 몇 분간 돌려주는 일이 있다.
#    파일마다 `?v=<타임스탬프>` 를 붙여 **이번 실행에서 만든 URL** 로 받는다(raw 는 쿼리를 무시).
TS="$(date +%s)"

say()  { printf '\n\033[1;36m▸ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m  ✓ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m  ! %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m  ✗ %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = "0" ] || die "sudo 로 실행해 주세요:  curl -fsSL $RAW/install.sh | sudo bash"
command -v apt-get >/dev/null 2>&1 || die "Ubuntu/Debian 계열만 지원합니다"

say "1/6 준비 (패키지)"
export DEBIAN_FRONTEND=noninteractive
if ! command -v curl >/dev/null 2>&1 || ! command -v python3 >/dev/null 2>&1; then
  apt-get update -qq >/dev/null 2>&1 || true
  apt-get install -y -qq curl python3 >/dev/null 2>&1 || true
fi
command -v curl >/dev/null 2>&1 || die "curl 을 설치하지 못했습니다"
command -v python3 >/dev/null 2>&1 || die "python3 를 설치하지 못했습니다"
if [ -z "$(swapon --show 2>/dev/null || true)" ] && [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=1024 status=none
  chmod 600 /swapfile && mkswap /swapfile >/dev/null 2>&1 && swapon /swapfile 2>/dev/null || true
  grep -q '/swapfile' /etc/fstab 2>/dev/null || echo '/swapfile none swap sw 0 0' >> /etc/fstab || true
fi
ok "curl·python3·메모리(스왑) 확인"

say "2/6 키움 키 찾기 (기존 중계에서 자동 추출)"
mkdir -p "$APP_DIR/static" "$DATA_DIR"
chmod 700 "$APP_DIR"

python3 - "$CONF" <<'PY'
import json, os, re, sys, glob

conf_path = sys.argv[1]
old = {}
if os.path.exists(conf_path):
    try:
        with open(conf_path, encoding="utf-8") as f:
            old = json.load(f) or {}
    except Exception:
        old = {}

cands = []
for p in ("/opt/kiwoom_relay.py", "/opt/kiwoom/kiwoom_relay.py", "/root/kiwoom_relay.py",
          "/opt/kiwoom_relay/kiwoom_relay.py"):
    if os.path.exists(p):
        cands.append(p)
cands += glob.glob("/opt/**/kiwoom_relay*.py", recursive=True)
for p in ("/etc/systemd/system/kiwoom-relay.service",
          "/etc/systemd/system/kiwoom_relay.service"):
    if os.path.exists(p):
        cands.append(p)

text = ""
for p in dict.fromkeys(cands):
    try:
        with open(p, encoding="utf-8", errors="ignore") as f:
            text += "\n" + f.read()
    except Exception:
        pass

def find(names, minlen):
    for n in names:
        pat = r"(?i)%s\s*[:=]\s*[\"']([^\"'\s]{%d,})[\"']" % (re.escape(n), minlen)
        m = re.search(pat, text)
        if m:
            return m.group(1)
    for n in names:
        pat = r"(?i)%s\s*[:=]\s*([A-Za-z0-9_\-\.]{%d,})" % (re.escape(n), minlen)
        m = re.search(pat, text)
        if m:
            return m.group(1)
    return ""

app_key = os.environ.get("KIWOOM_APP_KEY") or find(
    ["KIWOOM_APP_KEY", "KIWOOM_APPKEY", "APP_KEY", "APPKEY", "appkey"], 24)
secret = os.environ.get("KIWOOM_SECRET_KEY") or find(
    ["KIWOOM_SECRET_KEY", "KIWOOM_SECRETKEY", "SECRET_KEY", "SECRETKEY", "secretkey"], 24)
token = os.environ.get("RELAY_TOKEN") or find(
    ["RELAY_TOKEN", "RELAY_SECRET", "relay_token", "AUTH_TOKEN"], 12)

out = {
    "app_key": app_key or old.get("app_key", ""),
    "secret_key": secret or old.get("secret_key", ""),
    "token": token or old.get("token", ""),
    "host": "http://127.0.0.1",
}
with open(conf_path, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)
os.chmod(conf_path, 0o600)

print("  app_key    :", ("있음 (" + out["app_key"][:6] + "…)") if out["app_key"] else "없음")
print("  secret_key :", ("있음 (" + out["secret_key"][:4] + "…)") if out["secret_key"] else "없음")
print("  relay token:", ("있음 (" + out["token"][:4] + "…)") if out["token"] else "없음")
if not (out["app_key"] and out["secret_key"]):
    print("  ! 키움 키를 찾지 못했습니다. 나중에", conf_path, "에 app_key/secret_key 를 넣고")
    print("    sudo systemctl restart radar 를 실행해 주세요.")
if not out["token"]:
    print("  ! 중계 토큰을 찾지 못했습니다 — 피클 미니앱의 /chart 호출이 401 이 될 수 있어요.")
    print("    확인 : sudo grep -n -i 'token' /opt/kiwoom_relay.py | head")
PY
ok "설정 저장: $CONF"

say "3/6 최신 코드 내려받기"
cd "$APP_DIR" || die "$APP_DIR 로 이동 실패"
fail=0
for f in $FILES; do
  mkdir -p "$(dirname "$APP_DIR/$f")"
  if curl -fsSL --retry 2 --max-time 40 "$RAW/$f?v=$TS" -o "$APP_DIR/$f.tmp"; then
    mv "$APP_DIR/$f.tmp" "$APP_DIR/$f"
  else
    warn "내려받기 실패: $f"
    fail=$((fail+1))
  fi
done
[ -f "$APP_DIR/server.py" ] || die "server.py 를 받지 못했습니다 (인터넷·주소 확인: $RAW)"
# 🔎 파이썬 모듈 하나라도 빠지면 서버가 import 오류로 **아예 안 뜨다**(예: ind51.py = 🛡️ 51종 게이트).
#    서비스를 재시작하기 전에 여기서 멈춘다 — 예전 프로세스는 그대로 살아 있다.
missing=""
for f in $FILES; do
  case "$f" in *.py) [ -f "$APP_DIR/$f" ] || missing="$missing $f";; esac
done
[ -z "$missing" ] || die "파이썬 모듈을 받지 못했습니다:$missing — 서비스를 건드리지 않고 멈췄습니다. 인터넷 확인 뒤 다시 실행해 주세요"
chmod +x "$APP_DIR/server.py" 2>/dev/null || true
ok "코드 준비 완료 ($APP_DIR)  [실패 $fail개]"

# 🔎 감시 API 가 어느 코드인지 알 수 있게 build.json 에 커밋을 적어 둔다(실패해도 그냥 넘어간다)
COMMIT=$(curl -fsSL --max-time 8 "https://api.github.com/repos/vipbong3379-gif/vip777/commits/main" 2>/dev/null \
  | python3 -c "import sys,json;print(((json.load(sys.stdin) or {}).get('sha') or '')[:12])" 2>/dev/null || true)
python3 - "$DATA_DIR/build.json" "$COMMIT" <<'PY' 2>/dev/null || true
import json, sys, datetime
path, commit = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "")
out = {"commit": commit or "",
       "installed_at": datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S")}
with open(path, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False)
PY
ok "설치 메타(build.json): ${COMMIT:-커밋 미확인}"

say "4/6 파이썬 패키지 (flask · requests · websockets · 📲 웹 푸시는 표준 라이브러리)"
if python3 -c "import flask, requests, websockets" >/dev/null 2>&1; then
  ok "이미 설치되어 있음"
else
  apt-get update -qq >/dev/null 2>&1 || true
  if apt-get install -y -qq python3-flask python3-requests python3-websockets >/dev/null 2>&1 \
     && python3 -c "import flask, requests, websockets" >/dev/null 2>&1; then
    ok "apt 로 설치 완료"
  else
    warn "apt 설치 실패 → pip 로 시도합니다"
    python3 -m pip install --quiet --break-system-packages flask requests websockets >/dev/null 2>&1 \
      || python3 -m pip install --quiet flask requests websockets >/dev/null 2>&1 \
      || die "flask·requests·websockets 설치 실패"
    python3 -c "import flask, requests, websockets" >/dev/null 2>&1 \
      || die "flask·requests·websockets 를 불러오지 못했습니다"
    ok "pip 로 설치 완료"
  fi
fi

say "5/6 서비스 등록 (radar.service · 포트 80)"
OLD_UNITS=""
for u in kiwoom-relay kiwoom_relay kiwoom-relay.service; do
  u="${u%.service}"
  case " $OLD_UNITS " in *" $u "*) continue ;; esac
  if systemctl list-unit-files 2>/dev/null | grep -q "^$u\.service"; then
    OLD_UNITS="$OLD_UNITS $u"
  fi
done
[ -n "$OLD_UNITS" ] && ok "예전 중계 서비스: $OLD_UNITS (잠시 멈춥니다)"
for u in $OLD_UNITS; do
  systemctl stop "$u" >/dev/null 2>&1 || true
  systemctl disable "$u" >/dev/null 2>&1 || true
done
systemctl stop "$OLD_SVC" >/dev/null 2>&1 || true
systemctl disable "$OLD_SVC" >/dev/null 2>&1 || true

RADAR_PORT=80
if systemctl is-active --quiet caddy 2>/dev/null; then
  RADAR_PORT=8080
fi

cat > "/etc/systemd/system/$SVC.service" <<UNIT
[Unit]
Description=짝선 레이더 (PWA + 키움 중계 + 백그라운드 스캔 + 백테스트)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
Environment=PORT=$RADAR_PORT
Environment=DATA_DIR=$DATA_DIR
Environment=PYTHONUNBUFFERED=1
# 🔐 앱 입장 잠금(비밀번호 + 지문) — 기본 켜짐. 끄려면 RADAR_AUTH=off 로 바꿔 주세요.
# 비밀번호를 잊었으면 아래 줄을 살려서 임시 비밀번호로 열고, 앱 설정에서 새로 정하면 됩니다.
#Environment=RADAR_APP_PASSWORD=바꿀비밀번호
ExecStart=/usr/bin/env python3 $APP_DIR/server.py
Restart=always
RestartSec=3
LimitNOFILE=65535
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable "$SVC" >/dev/null 2>&1 || true
if ! systemctl restart "$SVC"; then
  warn "radar.service 시작 실패 → 예전 중계를 되살립니다"
  for u in $OLD_UNITS; do systemctl enable --now "$u" >/dev/null 2>&1 || true; done
  journalctl -u "$SVC" -n 20 --no-pager 2>/dev/null | tail -20
  die "설치 중단 (예전 중계는 그대로 동작합니다)"
fi
sleep 3
if ! systemctl is-active --quiet "$SVC"; then
  warn "radar.service 가 떠 있지 않습니다 → 예전 중계를 되살립니다"
  for u in $OLD_UNITS; do systemctl enable --now "$u" >/dev/null 2>&1 || true; done
  journalctl -u "$SVC" -n 30 --no-pager 2>/dev/null | tail -30
  die "설치 중단 (예전 중계는 그대로 동작합니다)"
fi
ok "radar.service 실행 중 (부팅 시 자동 시작)"

say "6/6 정상 동작 확인"
TOKEN=$(python3 -c "import json;print((json.load(open('$CONF')) or {}).get('token',''))" 2>/dev/null || echo "")
HEALTH=""
for _try in 1 2 3 4 5; do
  HEALTH=$(curl -s --max-time 8 "http://127.0.0.1:$RADAR_PORT/health" || true)
  case "$HEALTH" in
    *'"ok": true'*|*'"ok":true'*) break ;;
  esac
  sleep 2
done
case "$HEALTH" in
  *'"ok": true'*|*'"ok":true'*)
    ok "/health  → $HEALTH" ;;
  *)
    warn "/health 응답 없음: ${HEALTH:0:120}"
    warn "radar 를 멈추고 예전 중계를 되살립니다"
    systemctl stop "$SVC" >/dev/null 2>&1 || true
    for u in $OLD_UNITS; do systemctl enable --now "$u" >/dev/null 2>&1 || true; done
    journalctl -u "$SVC" -n 30 --no-pager 2>/dev/null | tail -30
    die "설치 중단 (예전 중계는 그대로 동작합니다)" ;;
esac

CHART=$(curl -s --max-time 20 -X POST "http://127.0.0.1:$RADAR_PORT/chart" \
  -H 'Content-Type: application/json' -H "X-Relay-Token: $TOKEN" \
  -d '{"path":"/api/dostk/chart","api_id":"ka10080","list_key":"stk_min_pole_chart_qry","pages":1,"payload":{"stk_cd":"005930_AL","tic_scope":"60","upd_stkpc_tp":"1"}}' || true)
case "$CHART" in
  *'"rows"'*) ok "/chart   → 키움 통합차트 응답 정상 (${#CHART} bytes)" ;;
  *) warn "/chart 응답: ${CHART:0:180}" ;;
esac

PAGE=$(curl -s --max-time 8 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$RADAR_PORT/" || true)
ICON=$(curl -s --max-time 8 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$RADAR_PORT/icon-192.png" || true)
ok "화면 / → HTTP $PAGE · 아이콘 → HTTP $ICON"

TRADER=$(curl -s --max-time 10 "http://127.0.0.1:$RADAR_PORT/api/trader/status" || true)
AUTHST=$(curl -s --max-time 8 "http://127.0.0.1:$RADAR_PORT/api/auth/status" || true)
case "$AUTHST" in
  *'"setup":true'*)      ok "🔐 앱 입장 잠금 켜짐 — 첫 접속 때 입장 비밀번호를 정합니다 (실전 PIN 확인)" ;;
  *'"logged_in":false'*) ok "🔐 앱 입장 잠금 켜짐 — 폰에서 비밀번호·지문으로 열고 들어갑니다" ;;
  *'"enabled":false'*)   ok "🔐 앱 입장 잠금 꺼짐 (RADAR_AUTH=off)" ;;
  *) warn "🔐 잠금 상태 응답: ${AUTHST:0:160}" ;;
esac
case "$TRADER" in
  *'"enabled":false'*) ok "🤖 자동매매 API 정상 · 시작 상태 OFF" ;;
  *unauthorized*)      ok "🤖 자동매매 API 는 잠금 뒤에 있습니다 — 폰에서 로그인하면 열립니다" ;;
  *) warn "🤖 자동매매 API 응답: ${TRADER:0:160}" ;;
esac
case "$TRADER" in
  *'"ws"'*) ok "⚡ 실시간 WebSocket 상태 필드 정상 (ws)" ;;
  *unauthorized*) : ;;
  *) warn "⚡ 실시간 상태(ws)가 응답에 없습니다 — ws_feed.py 배포를 확인하세요" ;;
esac

# 🔎 읽기 전용 감시 API — 토큰 없이 401, 토큰으로 200 이어야 한다
MON_NO=$(curl -s --max-time 8 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$RADAR_PORT/api/monitor" || true)
MTOK=$(tr -d '\r\n' < "$DATA_DIR/monitor_token.txt" 2>/dev/null || true)
if [ -z "$MTOK" ]; then
  # 첫 요청이 토큰 파일을 만든다 — 아직 없으면 한 번 더 두드린다
  curl -s --max-time 8 -o /dev/null "http://127.0.0.1:$RADAR_PORT/api/monitor" || true
  MTOK=$(tr -d '\r\n' < "$DATA_DIR/monitor_token.txt" 2>/dev/null || true)
fi
if [ -n "$MTOK" ]; then
  MON_OK=$(curl -s --max-time 8 -o /dev/null -w '%{http_code}' \
    -H "X-Monitor-Key: $MTOK" "http://127.0.0.1:$RADAR_PORT/api/monitor" || true)
else
  MON_OK=""
fi
case "$MON_NO/$MON_OK" in
  401/200) ok "🔎 감시 API 정상 — 토큰 없이 401 · 토큰으로 200 (읽기 전용)" ;;
  *)       warn "🔎 감시 API 응답: 토큰없이 $MON_NO · 토큰으로 ${MON_OK:-?} (${DATA_DIR}/monitor_token.txt)" ;;
esac

IP=$(curl -s --max-time 5 https://api.ipify.org 2>/dev/null || true)
cat <<DONE

────────────────────────────────────────────────────────────
 ✅ 설치 완료

   폰 크롬에서 여세요 :  http://${IP:-<서버IP>}/
   홈 화면에 추가      :  크롬 오른쪽 위 ⋮ → 「홈 화면에 추가」

   · 포착 레이더 / 관심종목 / 📊 수익률 테스트 / 🤖 자동매매 4개 탭
   · 🔐 첫 접속 때 «입장 비밀번호»(4~12자리)를 정하면 그 뒤로는 그 비밀번호나 폰 지문으로만 들어옵니다
     (실전 잠금 PIN 이 이미 있으면 그 PIN 을 한 번 확인합니다 · 지문은 https 주소에서 등록)
   · 스캔은 이 서버가 직접 끝까지 돌립니다 (폰 꺼도 계속)
   · 🤖 자동매매는 설치 직후 «OFF + 🧪 가상» — 앱에서 직접 켜야 돕니다
   · 📈 +5% 닿으면 롤링 익절(고점 대비 -2%p) · ⏸️ 신규 매수만 정지해도 보유 감시는 계속
   · ⚡ 장중에는 키움 실시간 체결(WebSocket)로 수 초 안에 판정 — 연결이 안 되면 3분 순환(REST)으로 자동 대체
   · 💰 실전은 🔐 «실전 잠금 PIN» 을 먼저 정해야 켜집니다 (PIN 없이 OFF·🚨 긴급 청산은 즉시)
   · 🕯️ 자동매매는 **완성봉이 마감된 뒤**에만 판정·매수 · 주문 뒤 **실제 체결(kt00007) 확인**
   · 🔎 읽기 전용 감시 API :  sudo cat ${DATA_DIR}/monitor_token.txt  →  curl -H "X-Monitor-Key: <토큰>" http://<서버IP>/api/monitor
   · 예전 키움 중계(/health, /chart)도 이 서버가 그대로 받습니다

   다시 설치 :  curl -fsSL $RAW/install.sh | sudo bash
   상태 보기 :  sudo systemctl status radar
   로그      :  sudo journalctl -u radar -n 100 --no-pager
────────────────────────────────────────────────────────────
DONE
