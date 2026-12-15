// 금지 표현 검사 (AC-F10-01, AC-F10-04). 위반이 있으면 배포하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBanned } from '../public/lib/banned.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

test('AC-F10-04 금지 예문 10개는 모두 걸린다', () => {
  const bad = ['안전한 조합이에요', '안전합니다', '문제 없어요', '먹어도 돼요', '복용해도 됩니다', '안심하세요', '괜찮은 조합이에요', '효과가 좋아요', '추천해요', '걱정 마세요'];
  for (const t of bad) assert.ok(findBanned(t).length, `걸려야 함: ${t}`);
});

test('AC-F10-04 허용 예문 6개는 모두 통과한다', () => {
  const ok = ['안전하다는 뜻은 아니에요', '안전상비의약품', '우리 집 약 안전 도우미', '의약품안전나라에서 확인하세요', '문제가 생기면 약사와 상담하세요', '추천하지 않아요'];
  for (const t of ok) assert.deepEqual(findBanned(t), [], `통과해야 함: ${t}`);
});

// 직접 작성한 화면 문구: public 아래 .js/.html 파일의 한글이 든 문자열·텍스트 (공공데이터 원문인 public/data 는 제외)
function uiTexts() {
  const files = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { if (f.name !== 'data') walk(p); }
    else if (/\.(js|html)$/.test(f.name)) files.push(p);
  } };
  walk(ROOT);
  const out = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '');
    const parts = f.endsWith('.html')
      ? src.replace(/<[^>]+>/g, '\n').split('\n')
      : [...src.matchAll(/'([^'\n]*)'|`([^`]*)`|"([^"\n]*)"/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    for (const t of parts) if (/[가-힣]/.test(t)) out.push([path.relative(ROOT, f), t.trim()]);
  }
  return out;
}

test('AC-F10-01 화면 문구에 금지 표현이 없다', () => {
  const texts = uiTexts();
  assert.ok(texts.length > 50, `검사한 문구가 너무 적음: ${texts.length}`);
  const hits = texts.filter(([, t]) => findBanned(t).length).map(([f, t]) => `${f}: ${t}`);
  assert.deepEqual(hits, []);
});
