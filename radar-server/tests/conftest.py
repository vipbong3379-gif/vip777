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

# 🗓️ 주말에 돌리면 장중 가드(`now.weekday() >= 5`)에 걸려 평일 기준 테스트가 깨진다.
#    주말이면 `_now()` 를 쓰는 모듈을 모두 직전 금요일 장중 시각으로 맞춰 평일과 같게 돌린다.
#    (평일에는 아무 것도 바꾸지 않는다)
import datetime as _dt
import importlib as _il

try:
    _trader_mod = _il.import_module("trader")
    _real_now = _trader_mod._now()
    if _real_now.weekday() >= 5:
        _fri = _real_now.date() - _dt.timedelta(days=_real_now.weekday() - 4)
        _FIXED_NOW = _dt.datetime(_fri.year, _fri.month, _fri.day, 10, 0,
                                  tzinfo=_real_now.tzinfo)
        for _mname in ("trader", "trade_journal", "live_log", "shadow_lv2"):
            try:
                _mod = _il.import_module(_mname)
            except Exception:      # noqa: BLE001 — 없는 모듈은 건너뛴다
                continue
            if hasattr(_mod, "_now"):
                _mod._now = (lambda _f=_FIXED_NOW: _f)
except Exception:                  # noqa: BLE001 — 동결이 실패해도 테스트는 그대로 돈다
    pass
