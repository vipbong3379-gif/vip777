# 🍀 AI 로또복권 번호 발급기 (`vip777`)

이 저장소에는 **AI 로또복권 번호 발급기** 하나만 남아 있습니다. (2026-12-26 정리)

- **라이브**: https://vipbong3379-gif.github.io/vip777/lotto/
- 루트 주소 https://vipbong3379-gif.github.io/vip777/ 는 `./lotto/` 로 이동합니다 (`gh-pages` 브랜치).
- **소스**: `lotto-src/` → 빌드 `node tools/build-lotto.mjs` → `www/lotto/index.html`
- **테스트**: `npm test` (`test/ai-lotto*.test.mjs`)
- **당첨번호 데이터**: `node tools/gen-lotto-data.mjs <all.json>` → `lotto-src/draws.json`
- **아이콘**: `python3 tools/gen-lotto-icons.py` → `www/lotto/icon-*.png`

> 매매 레이더(`radar-server/`), 무인도·도시 시뮬레이션(`island-src/` · `city-src/`), AI 회의실 관련 파일은 저장소와 이력에서 제거했습니다.
