// tools/build-city.mjs
// city-src/ 의 조각(core.js · app.js · style.css · body.html)을 하나의 HTML 로 묶는다.
//   node tools/build-city.mjs            → www/city/index.html + ../downloads/ai-city.html 생성
//   node tools/build-city.mjs --check    → 지금 파일과 같은지만 확인
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(REPO_ROOT, 'city-src');
const OUT_WWW = path.join(REPO_ROOT, 'www', 'city', 'index.html');
const OUT_DL = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-city.html');

export function buildCityHtml(root = REPO_ROOT) {
  const src = path.join(root, 'city-src');
  const read = (f) => fs.readFileSync(path.join(src, f), 'utf8');
  const css = read('style.css');
  const body = read('body.html');
  const core = read('core.js');
  const app = read('app.js');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#05070f">
<meta name="description" content="AI 창조주 도시 v2 — 16×16 대도시에서 낮·노을·밤이 흐르고 AI 시민들이 일하고 먹고 자며 살아가는 2.5D 샌드박스 도시">
<title>🏙️ AI 창조주 도시 v2 · AI Sandbox City</title>
<style>
${css}
</style>
</head>
<body>
${body}
<script>
${core}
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
  const html = buildCityHtml();
  if (check) {
    const a = fs.existsSync(OUT_WWW) ? fs.readFileSync(OUT_WWW, 'utf8') : '';
    const b = fs.existsSync(OUT_DL) ? fs.readFileSync(OUT_DL, 'utf8') : '';
    if (a !== html || b !== html) {
      console.error('✗ www/city/index.html 또는 downloads/ai-city.html 이 최신이 아닙니다. node tools/build-city.mjs 로 다시 만드세요.');
      process.exit(1);
    }
    console.log('✓ AI 창조주 도시 최신');
  } else {
    fs.mkdirSync(path.dirname(OUT_WWW), { recursive: true });
    fs.mkdirSync(path.dirname(OUT_DL), { recursive: true });
    fs.writeFileSync(OUT_WWW, html);
    fs.writeFileSync(OUT_DL, html);
    console.log('✓ 작성: www/city/index.html (' + html.length.toLocaleString() + '자)');
    console.log('✓ 작성: ' + OUT_DL);
  }
}
