// tools/build-island.mjs
// island-src/ 의 조각(core.js · app.js · style.css · body.html)을 하나의 HTML 로 묶는다.
//   node tools/build-island.mjs            → www/island/index.html + ../downloads/ai-island.html 생성
//   node tools/build-island.mjs --check    → 지금 파일과 같은지만 확인
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const OUT_WWW = path.join(REPO_ROOT, 'www', 'island', 'index.html');
const OUT_DL = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-island.html');

export function buildIslandHtml(root = REPO_ROOT) {
  const src = path.join(root, 'island-src');
  const read = (f) => fs.readFileSync(path.join(src, f), 'utf8');
  const css = read('style.css');
  const body = read('body.html');
  const core = read('core.js');
  const app = read('app.js');
  const three3d = read('three3d.js');
  /* 로컬 번들 Three.js — 단일 HTML에서도 그대로 인라인된다 */
  const vendorPath = path.join(root, 'www', 'vendor', 'three.min.js');
  const three = fs.existsSync(vendorPath) ? fs.readFileSync(vendorPath, 'utf8') : '';

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#04121a">
<meta name="description" content="AI 무인도 문명 v6 — 24×24 넓은 무인도에서 AI들이 대화·감정·협동·물물교환·무리·농사·사냥·옷·무기·조형물로 문명을 만들어 가는 장난감 디오라마 3D 관찰 샌드박스 (WebGL 불가 시 2.5D 자동 전환)">
<title>🏝️ AI 무인도 문명 v6 · AI Deserted Island 3D</title>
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
${three3d}
</script>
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
  const html = buildIslandHtml();
  if (check) {
    const a = fs.existsSync(OUT_WWW) ? fs.readFileSync(OUT_WWW, 'utf8') : '';
    const b = fs.existsSync(OUT_DL) ? fs.readFileSync(OUT_DL, 'utf8') : '';
    if (a !== html || b !== html) {
      console.error('✗ www/island/index.html 또는 downloads/ai-island.html 이 최신이 아닙니다. node tools/build-island.mjs 로 다시 만드세요.');
      process.exit(1);
    }
    console.log('✓ AI 무인도 문명 관찰기 최신');
  } else {
    fs.mkdirSync(path.dirname(OUT_WWW), { recursive: true });
    fs.mkdirSync(path.dirname(OUT_DL), { recursive: true });
    fs.writeFileSync(OUT_WWW, html);
    fs.writeFileSync(OUT_DL, html);
    console.log('✓ 작성: www/island/index.html (' + html.length.toLocaleString() + '자)');
    console.log('✓ 작성: ' + OUT_DL);
  }
}
