// tools/gen-lotto-data.mjs
// 동행복권 로또 6/45 실제 당첨번호를 앱에 넣을 수 있는 압축 JSON 으로 바꾼다.
//
//   node tools/gen-lotto-data.mjs tmp/lotto_all_smok.json
//     → lotto-src/draws.json  ( [회차, "YYYY-MM-DD", [6개], 보너스] 의 배열 )
//
// 입력 파일은 https://smok95.github.io/lotto/results/all.json (동행복권 공개 결과 가공본) 또는
// visionary153.github.io/lotto-api/results/all.json 형식. 두 형식을 모두 받는다.
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const input = process.argv[2];
if (!input) {
  console.error('사용법: node tools/gen-lotto-data.mjs <all.json 경로>');
  process.exit(1);
}

const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), input), 'utf8'));
const list = Array.isArray(raw) ? raw : (raw.results || raw.data || []);
if (!list.length) {
  console.error('✗ 회차 배열을 찾지 못했습니다.');
  process.exit(1);
}

const rows = [];
for (const d of list) {
  const no = Number(d.draw_no ?? d.round ?? d.drwNo);
  const nums = d.numbers || d.winning_numbers || d.nums;
  const bonus = Number(d.bonus_no ?? d.bonus ?? d.bnusNo);
  const dateRaw = d.date || d.draw_date || '';
  const date = String(dateRaw).slice(0, 10);
  if (!no || !Array.isArray(nums) || nums.length !== 6) continue;
  const six = nums.map(Number).sort((a, b) => a - b);
  if (six.some((n) => !Number.isInteger(n) || n < 1 || n > 45)) continue;
  if (new Set(six).size !== 6) continue;
  rows.push([no, date, six, Number.isInteger(bonus) ? bonus : 0]);
}
rows.sort((a, b) => a[0] - b[0]);

const out = path.join(REPO_ROOT, 'lotto-src', 'draws.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(rows));
console.log('✓ 작성: lotto-src/draws.json — ' + rows.length + '회차 (' +
  rows[0][0] + '회 ' + rows[0][1] + ' ~ ' + rows[rows.length - 1][0] + '회 ' + rows[rows.length - 1][1] + ')');
