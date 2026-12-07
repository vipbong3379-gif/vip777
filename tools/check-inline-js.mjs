// tools/check-inline-js.mjs
// index.html 은 CSS/HTML/JS 가 한 파일에 들어 있어 `node --check index.html` 로는 검사할 수 없다.
// <script> 블록만 뽑아 문법을 검사한다.  실행: npm run check:js
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const targets = process.argv.slice(2);
const files = targets.length ? targets : ['www/index.html', '../downloads/ai-meeting-room-v4.html', 'www/city/index.html', '../downloads/ai-city.html', 'www/island/index.html', '../downloads/ai-island.html', 'www/lotto/index.html', '../downloads/ai-lotto.html'];

let failed = false;
for (const rel of files) {
  const file = path.resolve(import.meta.dirname, '..', rel);
  if (!fs.existsSync(file)) {
    console.log(`- ${rel}: 없음 (건너뜀)`);
    continue;
  }
  const html = fs.readFileSync(file, 'utf8');
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  let block = 0;
  let srcChars = 0;
  while ((m = re.exec(html)) !== null) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/.test(attrs)) continue;      // 외부 스크립트는 대상 아님
    if (/type\s*=\s*["'](?!text\/javascript|module|application\/javascript)/i.test(attrs)) continue;
    block += 1;
    const code = m[2];
    srcChars += code.length;
    try {
      new vm.Script(code, { filename: `${rel}#script${block}` });
    } catch (err) {
      failed = true;
      console.error(`✗ ${rel} script#${block}: ${err.message}`);
    }
  }
  if (block === 0) {
    failed = true;
    console.error(`✗ ${rel}: <script> 블록을 찾지 못했습니다`);
  } else {
    console.log(`✓ ${rel}: script ${block}개 · ${srcChars.toLocaleString()}자 문법 OK`);
  }
}

process.exit(failed ? 1 : 0);
