// M1 수락 기준: F1 이름 검색, F2 모양 검색, F3 상세 데이터 (실제 public/data 사용)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normSearch, chosung, isAllChosung, normMatch } from '../public/lib/text.js';
import { buildNameIndex, searchByName } from '../public/lib/search.js';
import { buildShapeIndex, searchByShape, MAX_RESULTS, normImprint } from '../public/lib/shape.js';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const nameIdx = buildNameIndex(read('search.json'));
const bySeq = new Map(nameIdx.map((it) => [it.seq, it]));
const shapeIdx = buildShapeIndex(read('shape.json'), (s) => bySeq.get(s));
const drug = (seq) => read(`drug/${String(Number(seq) % 1000).padStart(3, '0')}.json`)[seq];
const seqs = (arr) => arr.map((x) => x.seq).sort();

// ---------- F1 ----------
test('AC-F1-05 N-검색 정규화 예시', () => {
  assert.equal(normSearch('타이레놀정500밀리그람'), '타이레놀정');
  assert.equal(normSearch('타이레놀 500mg'), '타이레놀');
  assert.equal(normSearch('타이레놀500'), '타이레놀');
  assert.equal(normSearch('판콜에이내복액'), '판콜에이내복액');
  assert.equal(normSearch('타이레놀&amp;정(아세트아미노펜)'), '타이레놀&정');
});

test('N-대조는 함량을 지우지 않는다 (F7 대비)', () => {
  assert.notEqual(normMatch('타이레놀정500밀리그램'), normMatch('타이레놀정160밀리그램'));
});

test('초성 판정', () => {
  assert.equal(chosung('타이레놀정'), 'ㅌㅇㄹㄴㅈ');
  assert.ok(isAllChosung('ㅌㅇㄹㄴ'));
  assert.ok(!isAllChosung('타ㅇ'));
});

test('AC-F1-01 "타이레" 상위 5개는 모두 "타이레"로 시작', () => {
  const r = searchByName(nameIdx, '타이레');
  assert.ok(r.length >= 5);
  for (const it of r.slice(0, 5)) assert.ok(it.n.startsWith('타이레'), it.name);
});

test('AC-F1-02 "타이레놀 500mg" = "타이레놀500", "ㅌㅇㄹㄴ"는 그 집합을 포함', () => {
  const a = seqs(searchByName(nameIdx, '타이레놀 500mg'));
  const b = seqs(searchByName(nameIdx, '타이레놀500'));
  assert.deepEqual(a, b);
  const c = new Set(searchByName(nameIdx, 'ㅌㅇㄹㄴ').map((x) => x.seq));
  for (const s of a) assert.ok(c.has(s), s);
});

test('AC-F1-03 검색 계산 100ms 이내 (CPU 감속 없는 Node 기준, 참고값)', () => {
  const t = performance.now();
  for (const q of ['타', '타이레놀', 'ㅌㅇ', '아세트', '한미']) searchByName(nameIdx, q);
  const avg = (performance.now() - t) / 5;
  assert.ok(avg < 100, `평균 ${avg.toFixed(1)}ms`);
});

test('AC-F1-04 같은 품목코드는 한 번만', () => {
  for (const q of ['타이레놀', '아스피린', 'ㄱㅂㄹ']) {
    const r = searchByName(nameIdx, q);
    assert.equal(new Set(r.map((x) => x.seq)).size, r.length, q);
  }
});

test('초성 1자·빈 입력은 결과 없음', () => {
  assert.equal(searchByName(nameIdx, 'ㅌ').length, 0);
  assert.equal(searchByName(nameIdx, '   ').length, 0);
});

// ---------- F2 ----------
test('AC-F2-01 고정 10개 품목: 자기 각인·모양·색으로 찾으면 첫 페이지(20개) 안에 있다', () => {
  const pool = shapeIdx.items.filter((it) => it.print[0] && it.colors.length && it.shape);
  const picks = Array.from({ length: 10 }, (_, i) => pool[Math.floor((i + 0.5) * pool.length / 10)]);
  for (const it of picks) {
    const r = searchByShape(shapeIdx, { shapes: [shapeIdx.options.shape.rare.has(it.shape) ? '기타' : it.shape], colors: [it.colors[0]], mark: it.printRaw[0] });
    assert.ok(r.items.slice(0, 20).some((x) => x.seq === it.seq), `${it.name} (${it.printRaw[0]})`);
  }
});

test('AC-F2-02 조건 없이는 검색되지 않는다', () => {
  const r = searchByShape(shapeIdx, { shapes: [], colors: [], forms: [], mark: '  ', line: '' });
  assert.equal(r.total, 0);
});

test('AC-F2-03 200건 초과 시 200건까지만, capped 표시', () => {
  const r = searchByShape(shapeIdx, { colors: ['하양'] });
  assert.ok(r.total > MAX_RESULTS);
  assert.equal(r.items.length, MAX_RESULTS);
  assert.ok(r.capped);
});

test('AC-F2-04 색 "하양"+"노랑"은 둘 중 하나라도 일치하면 모두 나온다', () => {
  const both = searchByShape(shapeIdx, { colors: ['하양', '노랑'], shapes: ['삼각형'] });
  const w = searchByShape(shapeIdx, { colors: ['하양'], shapes: ['삼각형'] });
  const y = searchByShape(shapeIdx, { colors: ['노랑'], shapes: ['삼각형'] });
  const union = new Set([...w.items, ...y.items].map((x) => x.seq));
  assert.equal(both.total, union.size);
});

test('각인 설명어 제거', () => {
  assert.equal(normImprint('Y분할선H'), 'YH');
  assert.equal(normImprint('ck-d 2.5'), 'CKD25');
});

// ---------- F3 ----------
test('AC-F3-01 데이터 조합 상태: D1+D3 / D3만 / D1만 / 둘 다 없음 품목이 모두 존재하고 상세 형태가 맞다', () => {
  const FLAG_PILL = 2, FLAG_EASY = 4;
  const find = (f) => nameIdx.find((it) => f(it.flags));
  const both = find((f) => f & FLAG_PILL && f & FLAG_EASY);
  const pillOnly = find((f) => f & FLAG_PILL && !(f & FLAG_EASY));
  const easyOnly = find((f) => !(f & FLAG_PILL) && f & FLAG_EASY);
  const neither = find((f) => !(f & FLAG_PILL) && !(f & FLAG_EASY));
  const d = [both, pillOnly, easyOnly, neither].map((x) => drug(x.seq));
  assert.ok(d[0].info && d[0].shape);
  assert.ok(!d[1].info && d[1].shape);
  assert.ok(d[2].info && !d[2].shape);
  assert.ok(!d[3].info && !d[3].shape && d[3].n);
});

test('AC-F3-03 없는 품목코드는 null', () => {
  assert.equal(drug('999999999') ?? null, null);
});

test('상세 원문에 HTML 태그가 남아 있지 않다 (수집 단계 정리)', () => {
  let n = 0;
  for (const f of fs.readdirSync(path.join(DATA, 'drug')).slice(0, 100)) {
    for (const d of Object.values(read(`drug/${f}`))) {
      if (!d.info) continue;
      for (const v of Object.values(d.info)) { assert.ok(!/<\/?(p|br|sup|sub|div|span)\b/i.test(v), `${d.s}: ${String(v).slice(0, 60)}`); n++; }
    }
  }
  assert.ok(n > 0);
});

test('F2 결과 카드는 이름 검색과 같은 품목 정보(업체·구분·허가)를 가진다, 허가 품목이 먼저', () => {
  const r = searchByShape(shapeIdx, { shapes: ['원형'], colors: ['하양'], mark: 'YH' });
  assert.ok(r.items.length > 0);
  for (const it of r.items) {
    const ref = bySeq.get(it.seq);
    if (ref) assert.equal(it.flags, ref.flags), assert.equal(it.entp, ref.entp);
  }
  // 같은 각인 순위 안에서 허가 품목이 앞선다
  const exact = r.items.filter((it) => it.print.includes('YH')).map((it) => (it.flags & 8 ? 0 : 1));
  assert.deepEqual(exact, [...exact].sort((a, b) => a - b));
});
