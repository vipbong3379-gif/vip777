#!/usr/bin/env bash
# =============================================================================
#  짝선 레이더 — 무료 HTTPS (Caddy + sslip.io) 자동 설정
#  사전 조건: AWS Lightsail 네트워킹에서 443(HTTPS) 포트 열기
#  실행: curl -fsSL https://raw.githubusercontent.com/vipbong3379-gif/vip777/main/radar-server/enable-https.sh | sudo bash
# =============================================================================
set -euo pipefail

[ "$(id -u)" = "0" ] || { echo "sudo 로 실행해 주세요" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive

IP=$(curl -fsSL --max-time 5 http://checkip.amazonaws.com 2>/dev/null | tr -d '[:space:]' || true)
[ -n "$IP" ] || IP="3.36.244.138"
DOMAIN="${IP//./-}.sslip.io"

echo "▸ 1/4 Caddy 설치"
if ! command -v caddy >/dev/null 2>&1; then
  apt-get update -qq
  if ! apt-get install -y -qq caddy >/dev/null 2>&1; then
    apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https curl >/dev/null
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
    apt-get update -qq && apt-get install -y -qq caddy >/dev/null
  fi
fi

echo "▸ 2/4 radar 포트를 8080(내부)으로 이동"
if [ -f /etc/systemd/system/radar.service ]; then
  sed -i 's/Environment=PORT=80$/Environment=PORT=8080/' /etc/systemd/system/radar.service
  systemctl daemon-reload
  systemctl restart radar
fi

echo "▸ 3/4 Caddyfile 작성 ($DOMAIN)"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
    reverse_proxy 127.0.0.1:8080
}

:80 {
    reverse_proxy 127.0.0.1:8080
}
EOF

systemctl enable --now caddy
systemctl restart caddy

echo "▸ 4/4 HTTPS 인증서 발급 확인 (최대 20초 대기)"
for i in $(seq 1 10); do
  if curl -fsS --max-time 5 "https://$DOMAIN/health" >/dev/null 2>&1; then
    echo "  ✓ HTTPS 연결 성공!"
    echo ""
    echo "============================================================"
    echo "  폰 크롬에서 아래 주소를 열고 ⋮ → '앱 설치' 를 누르세요!"
    echo "  https://$DOMAIN/"
    echo "============================================================"
    exit 0
  fi
  sleep 2
done

echo "  ! HTTPS 확인이 아직 안 됩니다. Lightsail 네트워킹에서 443 포트가 열려 있는지 확인해 주세요."
echo "  (기존 http://$IP/ 는 계속 정상 작동합니다)"
exit 0
