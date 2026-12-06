// tools/build-single-file.mjs
// www/index.html(PWA 설치용)에서 PWA 전용 부분만 덜어 내 downloads/ai-meeting-room-v4.html
// (그냥 더블클릭해서 열어 보는 단일 파일 판)을 만든다.
// 앱 본문을 따로 관리하지 않으므로 두 파일이 어긋날 일이 없다.
//   node tools/build-single-file.mjs            → 파일 생성
//   node tools/build-single-file.mjs --check    → 지금 파일과 같은지만 확인
//
// v19: 실시간 3D 무대의 Three.js(www/vendor/three.min.js)는 단일 파일에서도
//      인터넷 없이 열리도록 <script> 안에 그대로 인라인한다.
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(REPO_ROOT, 'www', 'index.html');
const OUT = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-meeting-room-v4.html');
const VENDOR_TAG = '<script src="vendor/three.min.js"></script>';

const PWA_START = '<!-- ───────── PWA 설정 ───────── -->\n';
const PWA_END = '<link rel="apple-touch-icon" sizes="512x512" href="icon-512.png">\n';
const SW_START = '<script>\n  /* ───────── Service Worker 등록';

export function toSingleFile(html, opts = {}) {
  const root = opts.root || REPO_ROOT;
  let out = html;

  /* 1) Three.js 로컬 번들을 인라인으로 (file:// 에서도 3D 무대가 열린다) */
  if (out.indexOf(VENDOR_TAG) >= 0) {
    const vendorPath = path.join(root, 'www', 'vendor', 'three.min.js');
    const three = fs.readFileSync(vendorPath, 'utf8');
    /* 치환 함수를 쓴다 — 압축된 Three.js 안의 '$&'·'$\'' 같은 조합이
       replace 의 특수 패턴으로 해석되면 코드가 깨진다. */
    out = out.replace(VENDOR_TAG, function () { return '<script>\n' + three + '\n</script>'; });
  }

  const a = out.indexOf(PWA_START);
  if (a < 0) throw new Error('PWA 설정 블록을 찾지 못했습니다');
  const b = out.indexOf(PWA_END, a);
  if (b < 0) throw new Error('PWA 설정 블록의 끝을 찾지 못했습니다');
  out = out.slice(0, a) + out.slice(b + PWA_END.length);

  const s = out.indexOf(SW_START);
  if (s < 0) throw new Error('Service Worker 등록 블록을 찾지 못했습니다');
  const e = out.indexOf('</script>', s);
  if (e < 0) throw new Error('Service Worker 등록 블록의 끝을 찾지 못했습니다');
  /* 앞의 "\n"까지 지워 </script>\n</body> 모양을 유지한다 */
  const s2 = out[s - 1] === '\n' ? s - 1 : s;
  out = out.slice(0, s2) + out.slice(e + '</script>'.length);

  return out;
}

const check = process.argv.indexOf('--check') >= 0;
/* import 로 불러올 때(테스트)는 파일을 건드리지 않는다 */
const runDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (runDirect) {
  const html = fs.readFileSync(SRC, 'utf8');
  const single = toSingleFile(html);

  if (check) {
    const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (now !== single) {
      console.error('✗ ai-meeting-room-v4.html 이 www/index.html 과 다릅니다. node tools/build-single-file.mjs 로 다시 만드세요.');
      process.exit(1);
    }
    console.log('✓ ai-meeting-room-v4.html 최신');
  } else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, single);
    console.log('✓ 작성: ' + OUT + ' (' + single.length.toLocaleString() + '자)');
  }
}
