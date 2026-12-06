// tools/gen-jelly-art.mjs
// www/index.html 안의 젤리 그림 함수(jellySvg)를 그대로 실행해, 작은 아바타용
// CSS 배경(--jel-1~5)을 다시 만든다. 그림은 앱 안 한 곳에서만 고치면 된다.
//   node tools/gen-jelly-art.mjs           → :root 의 --jel-N 다시 채움
//   node tools/gen-jelly-art.mjs --check   → 지금 파일이 그림과 같은지만 확인
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const APP = path.join(REPO_ROOT, 'www', 'index.html');

const ART_START = '  /* @@JELLY_ART_START@@ */';
const ART_END = '  /* @@JELLY_ART_END@@ */';
const CSS_START = '    /* @@JELLY_CSS_START@@ */\n';
const CSS_END = '    /* @@JELLY_CSS_END@@ */\n';

export function jellySvgFor(slot, withFace) {
  const html = fs.readFileSync(APP, 'utf8');
  const a = html.indexOf(ART_START);
  const b = html.indexOf(ART_END, a);
  if (a < 0 || b < 0) throw new Error('jellySvg 함수 표지를 찾지 못했습니다');
  const src = html.slice(a + ART_START.length, b);
  const ctx = vm.createContext({});
  vm.runInContext(src + '\nthis.jellySvg = jellySvg;', ctx);
  return vm.runInContext(`jellySvg(${Number(slot)}, ${withFace ? 'true' : 'false'})`, ctx);
}

export function cssVars() {
  let out = '';
  for (let slot = 1; slot <= 5; slot++) {
    const svg = jellySvgFor(slot, true).replace(/\n\s*/g, '');
    out += `    --jel-${slot}:url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}");\n`;
  }
  return out;
}

export function withJellyCss(html) {
  const a = html.indexOf(CSS_START);
  const b = html.indexOf(CSS_END, a);
  if (a < 0 || b < 0) throw new Error('--jel CSS 표지를 찾지 못했습니다');
  return html.slice(0, a + CSS_START.length) + cssVars() + html.slice(b);
}

const runDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (runDirect) {
  const html = fs.readFileSync(APP, 'utf8');
  const next = withJellyCss(html);
  const check = process.argv.indexOf('--check') >= 0;
  if (check) {
    if (next !== html) {
      console.error('✗ --jel CSS 가 jellySvg 그림과 다릅니다. node tools/gen-jelly-art.mjs 로 다시 만드세요.');
      process.exit(1);
    }
    console.log('✓ --jel CSS 최신');
  } else {
    fs.writeFileSync(APP, next);
    console.log('✓ --jel 1~5 CSS 배경 갱신 (' + (next.length - html.length).toLocaleString() + '자)');
  }
}
