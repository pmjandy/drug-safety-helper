// 화면 코드 정적 검사: replaceChildren 은 null 을 "null" 글자로 넣는다(h()와 달리 걸러 주지 않음).
// 조건부로 null 을 넘기는 호출은 반드시 [...].filter(Boolean) 로 감싸야 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');

function calls(text, name) {
  const out = []; let i = 0;
  while ((i = text.indexOf(`${name}(`, i)) >= 0) {
    let k = i + name.length + 1, depth = 1;
    while (depth && k < text.length) { const c = text[k]; if (c === '(') depth++; else if (c === ')') depth--; k++; }
    out.push({ line: text.slice(0, i).split('\n').length, body: text.slice(i, k) });
    i = k;
  }
  return out;
}

test('replaceChildren/append 에 조건부 null 을 그대로 넘기지 않는다', () => {
  const bad = ['replaceChildren', '.append', '.prepend']
    .flatMap((n) => calls(src, n))
    .filter((c) => /:\s*null\b/.test(c.body) && !c.body.includes('.filter(Boolean)'))
    .map((c) => `app.js:${c.line}`);
  assert.deepEqual(bad, []);
});
