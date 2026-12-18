"""테스트 공통 — 🔐 앱 입장 잠금은 기본적으로 꺼 두고, `test_auth.py` 만 스스로 켠다.

`RADAR_AUTH=off` 는 서버·테스트 전용 스위치다(실서비스 systemd 유닛에는 넣지 않는다).
각 테스트 파일은 `python3 tests/test_x.py` 로도 돌기 때문에, 파일 맨 위에서도 같은 값을 세운다.
"""

import os

os.environ.setdefault("RADAR_AUTH", "off")

# 🧾 재무·공시(DART) 위험 필터 — 테스트는 실제 네이버를 부르지 않는다(대역은 각 테스트가 따로 꽂는다).
try:
    import dart_risk
except Exception:          # noqa: BLE001
    dart_risk = None
if dart_risk is not None:
    dart_risk.set_fetcher(lambda code: ({}, []))
