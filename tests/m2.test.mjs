// M2: F4 바구니, F5·F11 조합 검사, F6 나에게 주의, F7 회수 + PRD 9.2 안전 골든셋
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, recallFor, userMonths, ruleMonths, overlaps } from '../public/lib/safety.js';
import { findBanned } from '../public/lib/banned.js';
import { S } from '../public/lib/strings.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data', rel), 'utf8'));
const G = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/golden.json'), 'utf8'));
const contra = read('contra.json');
const shards = new Map();
const rec = (seq) => {
  const b = String(Number(seq) % 1000).padStart(3, '0');
  if (!shards.has(b)) shards.set(b, read(`drug/${b}.json`));
  return shards.get(b)[seq] ?? null;
};
const drug = (seq) => { const r = rec(seq); return { itemSeq: seq, name: r?.n ?? seq, rec: r }; };
const run = (seqs, profile = {}, noSeq = []) => analyze(seqs.map(drug), contra, profile, noSeq);

// ---------- 골든셋 (PRD 9.2, AC-F5-01, AC-F11-01·03) ----------
test('골든셋 품목이 모두 현재 데이터에 있다', () => {
  const all = [G.contra, G.efcy, G.same, G.notSame, G.noDur].flat().flatMap((p) => [p.a, p.b])
    .concat(G.unchecked.a, G.unchecked.b, G.threeDrugs.items, G.elder.item, G.age.item, G.form.hasAge.item, G.form.noAge.item, G.preg.item, G.recallByCode.item);
  for (const s of all) assert.ok(rec(s), `없는 품목 ${s}`);
});

for (const p of G.contra) {
  test(`골든셋 병용금기: ${p.note}`, () => {
    const r = run([p.a, p.b]);
    assert.equal(r.counts.contra, 1);
    assert.ok(r.contra[0].pairs.length >= 1);
  });
}
for (const p of G.efcy) {
  test(`골든셋 효능군중복: ${p.note}`, () => {
    const r = run([p.a, p.b]);
    assert.ok(r.efcy.some((g) => g.group === p.group), JSON.stringify(r.efcy.map((g) => g.group)));
  });
}
for (const p of G.same) {
  test(`골든셋 같은 성분: ${p.note}`, () => {
    const r = run([p.a, p.b]);
    // 겹치는 성분은 정확히 그 하나여야 한다(복합제 성분이 한 키로 뭉치면 여기서 걸린다)
    assert.deepEqual(r.same.map((g) => g.name.includes(p.ingr)), [true], JSON.stringify(r.same.map((g) => g.name)));
  });
}

test('복합제의 서로 다른 성분은 서로 다른 성분 키를 가진다', () => {
  const r = rec('198801643'); // 코푸레스정: 슈도에페드린 + 클로르페니라민 + 아세트아미노펜
  assert.equal(new Set(r.ingr.map((i) => i.k)).size, 3, JSON.stringify(r.ingr));
  const three = run(['202106092', '198801643', '196000011']);
  assert.deepEqual(three.same.map((g) => g.drugs.length), [2, 2]);
});
for (const p of G.notSame) {
  test(`골든셋 같은 성분 아님: ${p.note}`, () => assert.equal(run([p.a, p.b]).counts.same, 0));
}
for (const p of G.noDur) {
  test(`골든셋 금기 없음(둘 다 DUR 목록 밖): ${p.note}`, () => {
    const r = run([p.a, p.b]);
    assert.deepEqual([r.counts.contra, r.counts.same, r.counts.efcy], [0, 0, 0]);
    assert.equal(r.unchecked.length, 0); // DUR 목록에 없다고 확인 불가가 아니다
  });
}

test('AC-F5-02: 성분 정보 없는 약 + 정상 약 → 확인하지 못한 약', () => {
  const r = run([G.unchecked.a, G.unchecked.b]);
  assert.deepEqual(r.unchecked.map((x) => x.itemSeq), [G.unchecked.a]);
  assert.match(S.check.partial(r.unchecked.map((x) => x.name).join(', ')), /일부 약은 확인하지 못했어요/);
});

test('AC-F5-04: 약 3개(A–B 병용금기, C 무관) → 병용금기 1건', () => {
  const r = run(G.threeDrugs.items);
  assert.equal(r.counts.contra, G.threeDrugs.contraPairs);
  assert.deepEqual(r.contra[0].drugs.map((x) => x.itemSeq).sort(), G.threeDrugs.items.slice(0, 2).sort());
});

test('F5: 약 1개면 검사하지 않는다', () => assert.equal(run([G.contra[0].a]).enough, false));

test('AC-F11-04 / AC-F4-03: 현재 데이터에 없는 약은 오류 없이 빠진다', () => {
  const r = analyze([drug(G.contra[0].a), { itemSeq: '999999999', name: '옛날약', rec: null }], contra, {});
  assert.deepEqual(r.gone.map((x) => x.name), ['옛날약']);
  assert.equal(r.enough, false);
});

// ---------- F6 (AC-F6-01~05) ----------
test('AC-F6-01: 노인주의 65 표시, 64 미표시', () => {
  assert.equal(run([G.elder.item], { age: G.elder.show }).caution[0]?.elder.length > 0, true);
  assert.equal(run([G.elder.item], { age: G.elder.hide }).caution.length, 0);
});

test('AC-F6-02 (골든셋): "12세 미만" 품목 + 11세 표시, 12세 미표시', () => {
  assert.ok(run([G.age.item], { age: G.age.show }).caution[0]?.age.length > 0);
  assert.ok(!run([G.age.item], { age: G.age.hide }).caution[0]?.age.length);
});

const fake = (age) => ({ itemSeq: 'x', name: '가상약', rec: { n: '가상약', e: '', ingr: [{ k: 'D1', n: '가' }], recall: [], dur: { codes: ['D1'], efcy: [], age, preg: [], elder: [] } } });
const ageRule = (r) => [{ t: '가상 기준', d: 'D1', r }];
const shows = (rule, profile) => analyze([fake(ageRule(rule))], contra, profile).caution.length > 0;

test('AC-F6-02: 12세 이하 기준 + 12세 표시, 13세 미표시', () => {
  const r = { max: 12, maxInclusive: true, unit: '세' };
  assert.equal(shows(r, { age: 12 }), true);
  assert.equal(shows(r, { age: 13 }), false);
});

test('AC-F6-03: 6개월 미만 + 5개월 표시, 6개월 미표시, 0세(개월 미입력) 표시', () => {
  const r = { max: 6, maxInclusive: false, unit: '개월' };
  assert.equal(shows(r, { age: 0, ageMonths: 5 }), true);
  assert.equal(shows(r, { age: 0, ageMonths: 6 }), false);
  assert.equal(shows(r, { age: 0, ageMonths: null }), true);
});

test('연령 경계: 이상·초과', () => {
  assert.equal(shows({ min: 65, minInclusive: true, unit: '세' }, { age: 65 }), true);
  assert.equal(shows({ min: 65, minInclusive: true, unit: '세' }, { age: 64 }), false);
  assert.equal(shows({ min: 15, minInclusive: false, unit: '세' }, { age: 15 }), false);
  assert.equal(shows({ min: 15, minInclusive: false, unit: '세' }, { age: 16 }), true);
  assert.deepEqual(userMonths({ age: 2 }), [24, 35]);
  assert.deepEqual(ruleMonths({ max: 2, maxInclusive: true, unit: '세' }), [0, 35]);
  assert.equal(overlaps([24, 35], [36, Infinity]), false);
});

test('AC-F6-04: 나이 미입력이면 연령 검사를 건너뛴다', () => {
  const r = run([G.age.item], {});
  assert.equal(r.ageMissing, true);
  assert.equal(r.caution.length, 0);
});

test('AC-F6-05: 해석 못 한 연령 기준은 18세 표시, 19세 미표시 (가상 품목)', () => {
  const r = { s: 'X1', n: '가상약', ingr: [{ k: 'D999999', n: '가상성분' }], dur: { codes: ['D999999'], efcy: [], age: [{ t: '소아 금기', d: 'D999999', n: '가상성분', r: null }], preg: [], elder: [], cap: [], period: [], split: [] } };
  const one = (age) => analyze([{ itemSeq: 'X1', name: '가상약', rec: r }], contra, { age });
  assert.ok(one(18).caution[0]?.ageCheck.length > 0);
  assert.ok(!one(19).caution[0]?.ageCheck.length);
});

test('D2b 제형 맞추기 (골든셋): 캡슐 품목엔 "정제/캡슐" 규칙, 필름코팅정엔 서방정 전용 규칙 안 붙음', () => {
  assert.ok(rec(G.form.hasAge.item).dur.age.some((a) => a.t.includes(G.form.hasAge.rule)));
  assert.equal(rec(G.form.noAge.item).dur?.age?.length ?? 0, 0);
});

test('D2b 복합 규칙: 필요한 성분을 모두 가진 약에만 해당 (가상 규칙)', () => {
  const c = { pairs: [['D1', 'D3', [0], ['D2'], []]], reasons: ['이유'], names: { D1: '가', D2: '나', D3: '다' } };
  const mk = (id, ks) => ({ itemSeq: id, name: id, rec: { s: id, n: id, ingr: ks.map((k) => ({ k, n: k })), dur: null } });
  assert.equal(analyze([mk('A', ['D1', 'D2']), mk('B', ['D3'])], c).contra.length, 1);
  assert.equal(analyze([mk('A', ['D1']), mk('B', ['D3'])], c).contra.length, 0);
});

test('F6 임부금기: 예 → 표시, 아니오 → 미표시, 입력 안 함 → 접힌 개수만', () => {
  assert.ok(run([G.preg.item], { pregnant: 'yes' }).caution[0]?.preg.length > 0);
  const no = run([G.preg.item], { pregnant: 'no' });
  assert.equal(no.caution.length, 0); assert.equal(no.pregUnknown.length, 0);
  const unset = run([G.preg.item], { pregnant: null });
  assert.equal(unset.caution.length, 0); assert.equal(unset.pregUnknown.length, 1);
});

// ---------- F7 (AC-F7-01·03) ----------
test('AC-F7-01 (골든셋): 코드가 같은 회수 행은 일치', () => {
  const r = run([G.recallByCode.item]);
  assert.equal(r.counts.recall, 1);
  assert.ok(r.recall[0].rows.every((x) => x.kind === 'match'));
});

// D4 행은 모두 품목기준코드가 있어서(U6) 이름 대조 규칙은 고정 테스트 데이터로 검증한다
const target = { n: '가나다정500밀리그램(아세트아미노펜)', e: '(주)가나제약', recall: [] };
test('AC-F7-01 (고정 데이터): 코드 빈 행 — 이름·업체 같으면 일치, 이름만 같으면 이름이 비슷한 제품', () => {
  const rows = [
    { p: '가나다정 500밀리그램', e: '가나제약㈜', r: '사유1', d: '20250101', f: false },
    { p: '가나다정500밀리그램(아세트아미노펜)', e: '다른제약', r: '사유2', d: '20240101', f: false },
  ];
  const r = recallFor(target, rows);
  assert.deepEqual(r.map((x) => x.kind), ['match', 'similar']);
});
test('AC-F7-03: 이름이 같고 함량만 다르면 일치하지 않는다', () => {
  assert.equal(recallFor(target, [{ p: '가나다정160밀리그램', e: '(주)가나제약', r: '', d: '20250101', f: false }]).length, 0);
});

// ---------- 문구 (AC-F5-03) ----------
test('AC-F5-03: 결과 문구에 금지 표현이 없다', () => {
  const texts = [S.check.allClear, S.check.partial('가'), S.check.unchecked('가'), S.check.none, S.caution.none, S.caution.ageMissing,
    S.basket.summary({ contra: 0, same: 0, efcy: 0, caution: 0, recall: 0 }), S.check.needTwo, S.check.note];
  for (const t of texts) assert.deepEqual(findBanned(t), [], t);
});

test('F4 재계산: 10개 바구니 검사가 100ms 안에 끝난다', () => {
  const seqs = [...new Set([G.contra, G.same].flat().flatMap((p) => [p.a, p.b]))].slice(0, 10);
  seqs.forEach(rec); // 샤드는 미리 불러온 상태 기준 (PRD 4.4)
  const t = performance.now(); run(seqs, { age: 70, pregnant: 'yes' });
  assert.ok(performance.now() - t < 100);
});

test('한계 안내: 병용금기 검사와 상세 DUR에 데이터 기준일과 누락 가능성을 알린다', () => {
  for (const f of [S.check.limit, S.detail.durLimit]) {
    assert.match(f('2026-12-15'), /2026\u201112\u201115 받음/u);
    assert.match(f('2026-12-15'), /최근 추가된 일부/);
    assert.match(f(''), /받은 날짜 모름/);
    assert.deepEqual(findBanned(f('2026-12-15')), []);
  }
});
