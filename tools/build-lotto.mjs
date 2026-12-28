// tools/build-lotto.mjs
// lotto-src/ 의 조각(body.html · style.css · core.js · app.js · three3d.js)과
// 실제 당첨번호(lotto-src/draws.json), 로컬 Three.js 번들을 하나의 HTML 로 묶는다.
//   node tools/build-lotto.mjs            → www/lotto/index.html + ../downloads/ai-lotto.html
//   node tools/build-lotto.mjs --check    → 지금 파일과 같은지만 확인
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const OUT_WWW = path.join(REPO_ROOT, 'www', 'lotto', 'index.html');
const OUT_DL = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');

export function buildLottoHtml(root = REPO_ROOT) {
  const src = path.join(root, 'lotto-src');
  const read = (f) => fs.readFileSync(path.join(src, f), 'utf8');
  const css = read('style.css');
  const body = read('body.html');
  const draws = JSON.parse(read('draws.json'));
  const core = read('core.js');
  const three3d = read('three3d.js');
  const app = read('app.js');
  const vendorPath = path.join(root, 'www', 'vendor', 'three.min.js');
  const three = fs.existsSync(vendorPath) ? fs.readFileSync(vendorPath, 'utf8') : '';

  const latest = draws[draws.length - 1] || [0, '', [], 0];

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#06120c">
<meta name="description" content="AI 로또복권 번호 발급기 — 역대 동행복권 로또 6/45 실제 ${draws.length}회 통계로 🌌 다중통계·🌪️ 이변번호·⚛️ 1:1 공명(상위 3룰·3D 공명 무대·최근 9회차 1:1 스캔·화면 안 AI 위원회 룰 심의)·📊 공명 백테스트(3룰 vs 무작위 기준선 0.80개·5등+ 2.38%)·🏛️ AI 위원회(최근 33회차 실제 당첨번호 조합 입력 · AI 3인 1조합: 다중우주 480우주 수렴 × 최근 33회차 확률 상위 결합·공통 번호)까지 (WebGL 불가 시 2D 폴백). v25 — 1255·1256회 반영 · 같은 6개 조합 중복 차단 · 🎯 패턴 균형 가드(합계 100~175 · 저고 2:4~4:2 · 홀짝 2:4~4:2, 기본 ON 토글) · ⭐ 관심표 패턴 배지·자동 백업·복원. v26 — ⚙️ AI 설정 슬롯 성향(정통 통계·이변 역발상·직감 흐름·균형 황금비·다중우주) 그대로 반영 · 🔀 위원 분산(3인 쌍별 겹침 최대 2개, 기본 ON) · 🎲 AI 3인 번호 뽑기 버튼. 재미와 참고용입니다.">
<title>🍀 AI 로또복권 번호 발급기</title>
<link rel="manifest" href="manifest.json">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="icon" type="image/png" sizes="512x512" href="icon-512.png">
<link rel="apple-touch-icon" sizes="192x192" href="icon-192.png">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="AI 로또">
<meta name="application-name" content="AI 로또">
<style>
${css}
</style>
</head>
<body>
${body}
<script>
${three}
</script>
<script>
/* 동행복권 로또 6/45 실제 당첨번호 — 1회(${draws.length ? draws[0][1] : ''}) ~ ${latest[0]}회(${latest[1] || ''}) */
window.LOTTO_DRAWS_RAW = ${JSON.stringify(draws)};
</script>
<script>
${core}
</script>
<script>
${three3d}
</script>
<script>
${app}
</script>
</body>
</html>
`;
}

const check = process.argv.indexOf('--check') >= 0;
const runDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (runDirect) {
  const html = buildLottoHtml();
  if (check) {
    const a = fs.existsSync(OUT_WWW) ? fs.readFileSync(OUT_WWW, 'utf8') : '';
    const b = fs.existsSync(OUT_DL) ? fs.readFileSync(OUT_DL, 'utf8') : '';
    if (a !== html || b !== html) {
      console.error('✗ www/lotto/index.html 또는 downloads/ai-lotto.html 이 최신이 아닙니다. node tools/build-lotto.mjs 로 다시 만드세요.');
      process.exit(1);
    }
    console.log('✓ AI 로또 발급기 최신');
  } else {
    fs.mkdirSync(path.dirname(OUT_WWW), { recursive: true });
    fs.mkdirSync(path.dirname(OUT_DL), { recursive: true });
    fs.writeFileSync(OUT_WWW, html);
    fs.writeFileSync(OUT_DL, html);
    console.log('✓ 작성: www/lotto/index.html (' + html.length.toLocaleString() + '자)');
    console.log('✓ 작성: ' + OUT_DL);
  }
}
