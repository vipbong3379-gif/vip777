"""테스트 공통 — 🔐 앱 입장 잠금은 기본적으로 꺼 두고, `test_auth.py` 만 스스로 켠다.

`RADAR_AUTH=off` 는 서버·테스트 전용 스위치다(실서비스 systemd 유닛에는 넣지 않는다).
각 테스트 파일은 `python3 tests/test_x.py` 로도 돌기 때문에, 파일 맨 위에서도 같은 값을 세운다.
"""

import os

os.environ.setdefault("RADAR_AUTH", "off")
