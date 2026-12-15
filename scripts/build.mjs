#!/usr/bin/env node
// 수집한 원본(data/raw/pages) → 앱이 쓰는 정적 파일(public/data) 만들기 (PRD 7장)
//
// 사용법 (약안전도우미 폴더에서):  node scripts/build.mjs
//
// 만드는 파일
//   public/data/meta.json              데이터별 수집일·건수 (F10)
//   public/data/search.json            이름 검색 색인 (F1)
//   public/data/shape.json             모양 검색 색인 (F2)
//   public/data/drug/{000~999}.json    약 상세 (F3, F5·F6·F7·F11 판정 재료). 품목기준코드 % 1000 으로 나눔
//   public/data/contra.json            병용금기 성분 규칙 (F5, DUR 성분정보 D2b)
//   public/data/recall_noseq.json      품목기준코드가 빈 회수 행 (F7)
//   public/data/pharmacy/index.json    약국 시군구 목록 + 경계 상자 (F8)
//   public/data/pharmacy/{id}.json     시군구별 약국
//   public/data/store/index.json       상비약 판매처 시군구 목록 (F9)
//   public/data/store/{id}.json        시군구별 상비약 판매처
//   data/build_report.json             건수·변환 실패율·크기 점검 결과
//
// 외부 패키지 없음. Node 18 이상.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = path.join(ROOT, 'data', 'raw', 'pages');
const OUT = path.join(ROOT, 'public', 'data');
const STORE_CSV = path.join(ROOT, '건강_안전상비의약품 판매업소.csv');
const report = { builtAt: new Date().toISOString(), counts: {}, checks: {}, sizes: {} };

// ---------- 읽기 도우미 ----------
function each(id, fn) {
  const dir = path.join(PAGES, id);
  if (!fs.existsSync(dir)) throw new Error(`수집 데이터 없음: ${id} (node scripts/collect.mjs ${id})`);
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort()) {
    for (const r of JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))))) fn(r);
  }
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·' };
function clean(s) {
  if (s == null) return '';
  return String(s)
    .replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/\s*p\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#'
      ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1))
      : (ENT[e.toLowerCase()] ?? m))
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const s = (v) => (v == null ? '' : String(v).trim());
const latest = (map, key, row, dateOf) => { const old = map.get(key); if (!old || s(dateOf(row)) > s(dateOf(old))) map.set(key, row); };
function writeJson(rel, obj) {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const text = JSON.stringify(obj);
  fs.writeFileSync(f, text);
  return { raw: Buffer.byteLength(text), gz: zlib.gzipSync(text).length };
}
const kb = (n) => Math.round(n / 1024);

// ---------- 1. 품목 원본 모으기 ----------
console.log('1/6 품목 데이터 읽는 중');
const d1 = new Map(); each('d1_easy_drug', (r) => latest(d1, s(r.itemSeq), r, (x) => x.updateDe));
const d3 = new Map(); each('d3_pill', (r) => latest(d3, s(r.ITEM_SEQ), r, (x) => x.CHANGE_DATE));
const d2 = new Map(); each('d2_item', (r) => latest(d2, s(r.ITEM_SEQ), r, (x) => x.CHANGE_DATE));
const permit = new Map(); each('d7_permit', (r) => permit.set(s(r.ITEM_SEQ), r));
report.counts.raw = { d1: d1.size, d3: d3.size, d2_item: d2.size, d7_permit: permit.size };

// 검색 대상 = D1 ∪ D3 ∪ D2 품목 (PRD 4.1)
const universe = [...new Set([...d1.keys(), ...d3.keys(), ...d2.keys()])].filter(Boolean).sort();

// ---------- 2. 성분 (F11) ----------
// 같은 성분 키: DUR 성분코드(D…)를 우선 쓰고, 없으면 정규화한 원료명.
// 원료코드(M…) → DUR 성분코드 연결은 DUR 각 목록의 MAIN_INGR "[M……]이름" 에서 얻는다.
console.log('2/6 성분 연결 만드는 중');
const mCodes = (v) => (s(v).match(/\[M\d+\]/g) || []).map((x) => x.slice(1, -1));
// M(원료코드) → D(DUR 성분코드): MAIN_INGR에 원료가 하나뿐인 행(단일제)에서만 배운다.
// 복합제 행은 MAIN_INGR에 원료가 여럿인데 INGR_CODE는 하나라 짝을 알 수 없다(모두 같은 D로 묶이는 오류가 생긴다).
// 여러 D가 나오면 가장 많이 나온 D를 쓴다.
const mVotes = new Map(); const dName = new Map();
const mToD = new Map();
function settleMToD() {
  mToD.clear(); let conflicts = 0;
  for (const [m, votes] of mVotes) {
    const ranked = [...votes].sort((a, b) => b[1] - a[1]);
    if (ranked.length > 1) conflicts++;
    mToD.set(m, ranked[0][0]);
  }
  return conflicts;
}
const durItem = new Map(); // itemSeq → { codes:Set, efcy:[], age:[], preg:[], elder:[], cap:[], period:[], split:[] }
const durOf = (seq) => { if (!durItem.has(seq)) durItem.set(seq, { codes: new Set(), efcy: [], age: [], preg: [], elder: [], cap: [], period: [], split: [] }); return durItem.get(seq); };
const noteIngr = (seq, d, nm, main) => {
  if (!d) return;
  if (seq) durOf(seq).codes.add(d);
  if (nm && !dName.has(d)) dName.set(d, nm);
  const ms = mCodes(main);
  if (ms.length === 1) {
    if (!mVotes.has(ms[0])) mVotes.set(ms[0], new Map());
    const v = mVotes.get(ms[0]); v.set(d, (v.get(d) || 0) + 1);
  }
};
// 원료명 정규화: 공백·괄호·제법 접미어 제거 ("아세트아미노펜 제피세립", "아세트아미노펜(미분화)" → "아세트아미노펜")
const SUFFIX = /(제피세립|제피과립|과립|세립|미분화|분말|산제|건조엑스|엑스|수화물|무수물|코팅)$/;
function normIngr(n) {
  let x = s(n).replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/\s+/g, '');
  for (let i = 0; i < 3; i++) { const y = x.replace(SUFFIX, ''); if (y === x) break; x = y; }
  return x;
}

// D2 품목정보 목록: 품목↔성분코드 연결(codes)과 M→D 학습에만 쓴다. 판정(연령·임부·노인·효능군 등)은 D2b 성분정보로 한다.
// 단, 분할주의(split)는 성분정보에 없으므로 D2 품목정보 그대로 쓴다.
const D2_LISTS = ['d2_efcy_dplct', 'd2_age', 'd2_pregnancy', 'd2_elderly', 'd2_capacity', 'd2_period', 'd2_split'];
for (const id of D2_LISTS) {
  each(id, (r) => {
    const seq = s(r.ITEM_SEQ); const d = s(r.INGR_CODE);
    noteIngr(seq, d, s(r.INGR_NAME || r.INGR_KOR_NAME), r.MAIN_INGR);
    if (id !== 'd2_split') return;
    const t = clean(r.PROHBT_CONTENT); const arr = durOf(seq).split;
    if (!arr.some((x) => x.d === d && x.t === t)) arr.push({ t, d, n: s(r.INGR_NAME || r.INGR_KOR_NAME) });
  });
}
// D2 병용금기(79만 행)도 품목↔성분 연결에만 쓴다.
console.log('3/6 DUR 품목정보 연결 읽는 중 (79만 행)');
let usjntRows = 0;
each('d2_usjnt', (r) => {
  usjntRows++;
  noteIngr(s(r.ITEM_SEQ), s(r.INGR_CODE), s(r.INGR_KOR_NAME), r.MAIN_INGR);
  noteIngr(s(r.MIXTURE_ITEM_SEQ), s(r.MIXTURE_INGR_CODE), s(r.MIXTURE_INGR_KOR_NAME), r.MIXTURE_MAIN_INGR);
});

// ---------- 3. DUR 성분정보 (D2b): 판정 기준 ----------
// 의약품안전나라 상세 화면은 성분 기준 DUR을 보여 준다. 삭제(DEL_YN=삭제) 행은 뺀다.
// 복합 행(MIX_TYPE=복합)은 "INGR_CODE + MIX의 [D……] 성분을 모두 가진 약"에만 해당한다(need).
const dCodes = (v) => (s(v).match(/\[D\d+\]/g) || []).map((x) => x.slice(1, -1));
const oriPairs = (v) => s(v).split('/').map((x) => x.match(/^\s*\[(M\d+)\](.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]);
const mFromB = new Map(); const nameFromB = new Map();
const b2 = {}; let b2Deleted = 0;
const B2_IDS = ['d2b_usjnt', 'd2b_age', 'd2b_pregnancy', 'd2b_elderly', 'd2b_capacity', 'd2b_period', 'd2b_efcy_dplct'];
for (const id of B2_IDS) {
  b2[id] = [];
  each(id, (r) => {
    if (s(r.DEL_YN) === '삭제') { b2Deleted++; return; }
    b2[id].push(r);
    const sides = id === 'd2b_usjnt'
      ? [[r.INGR_CODE, r.INGR_KOR_NAME, r.MIX_TYPE, r.ORI], [r.MIXTURE_INGR_CODE, r.MIXTURE_INGR_KOR_NAME, r.MIXTURE_MIX_TYPE, r.MIXTURE_ORI]]
      : [[r.INGR_CODE, r.INGR_NAME, r.MIX_TYPE, r.ORI_INGR]];
    for (const [code, nm, mix, ori] of sides) {
      const d = s(code); if (!d) continue;
      if (nm) { dName.set(d, s(nm)); nameFromB.set(normIngr(nm), d); }
      // 단일 행의 원료(ORI)는 모두 그 성분의 염·제법 차이라 M→D로 바로 쓸 수 있다.
      if (s(mix) === '단일') for (const [m, mn] of oriPairs(ori)) { mFromB.set(m, d); if (mn) nameFromB.set(normIngr(mn), d); }
    }
  });
}
// 복합 행의 MIX "[D001266]Anhydrous Caffeine(카페인무수물)" 에서 성분 이름도 얻는다.
const mixNames = (v) => [...s(v).matchAll(/\[(D\d+)\]([^\[]*)/g)].map((m) => { const k = m[2].match(/\(([^()]*)\)\s*$/); return [m[1], (k ? k[1] : m[2]).trim()]; });
for (const id of B2_IDS) for (const r of b2[id]) for (const v of [r.MIX, r.MIXTURE_MIX, r.MIX_INGR]) for (const [d, n] of mixNames(v)) if (n && !dName.has(d)) dName.set(d, n);
// 같은 성분인데 코드가 둘인 경우가 있다(카페인무수물: D000852와 D001266). 정규화한 이름이 같은 코드끼리 묶는다.
const aliasOf = new Map();
{
  const byName = new Map();
  for (const [d, n] of dName) { const k = normIngr(n); if (!k) continue; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(d); }
  for (const ds of byName.values()) if (ds.length > 1) for (const d of ds) aliasOf.set(d, ds);
  report.counts.dAliasGroups = [...byName.values()].filter((x) => x.length > 1).length;
}
const withAliases = (set) => { const out = new Set(set); for (const d of set) for (const a of aliasOf.get(d) || []) out.add(a); return out; };
report.counts.d2b = Object.fromEntries(B2_IDS.map((id) => [id, b2[id].length]));
report.counts.d2b.deleted = b2Deleted;

// 병용금기 규칙: [a, b, 사유 번호들, a쪽 추가 필요 성분?, b쪽 추가 필요 성분?] (a < b)
const reasonIdx = new Map(); const reasons = [];
const ruleMap = new Map();
for (const r of b2.d2b_usjnt) {
  let a = s(r.INGR_CODE), b = s(r.MIXTURE_INGR_CODE);
  if (!a || !b || a === b) continue;
  let na = s(r.MIX_TYPE) === '복합' ? dCodes(r.MIX).filter((x) => x !== a).sort() : [];
  let nb = s(r.MIXTURE_MIX_TYPE) === '복합' ? dCodes(r.MIXTURE_MIX).filter((x) => x !== b).sort() : [];
  if (a > b) { [a, b] = [b, a]; [na, nb] = [nb, na]; }
  const t = clean(r.PROHBT_CONTENT);
  if (!reasonIdx.has(t)) { reasonIdx.set(t, reasons.length); reasons.push(t); }
  const k = JSON.stringify([a, b, na, nb]);
  if (!ruleMap.has(k)) ruleMap.set(k, new Set());
  ruleMap.get(k).add(reasonIdx.get(t));
}
const contraPairs = [...ruleMap.entries()].sort().map(([k, v]) => {
  const [a, b, na, nb] = JSON.parse(k);
  const row = [a, b, [...v].sort((x, y) => x - y)];
  if (na.length || nb.length) row.push(na, nb);
  return row;
});
const contra = {
  pairs: contraPairs,
  reasons,
  names: Object.fromEntries([...new Set(contraPairs.flatMap(([a, b, , na = [], nb = []]) => [a, b, ...na, ...nb]))].sort().map((d) => [d, dName.get(d) || d])),
};
report.counts.contra = { d2bRows: b2.d2b_usjnt.length, rules: contraPairs.length, withNeed: contraPairs.filter((x) => x.length > 3).length, reasons: reasons.length, d2UsjntRowsReadForLinks: usjntRows };

// 제형 맞추기: 성분정보 규칙의 제형(FORM_NAME, '/'로 구분)과 품목 제형을 비교한다.
// - 품목 제형을 정확히 알면(낱알식별 D3 FORM_CODE_NAME) 같은 이름이면 해당.
// - 규칙의 '정제'·'캡슐'·'고형제'·'액제' 같은 큰 이름은 그 계열(정제류·캡슐류…) 품목 모두에 해당.
// - 품목 제형을 제품명으로만 알면 계열이 같을 때 해당. 계열도 모르면 해당으로 본다(과잉 표시 원칙).
// 근거(2026-12-15 의약품안전나라 대조): '정제' 규칙은 나정·필름코팅정 품목에 나오고, '서방정…' 규칙은 필름코팅정 품목에 나오지 않는다.
const EXT_RE = /흡입|분무|점안|점이|점비|크림|연고|겔|젤|로션|패취|패치|피부|샴푸|질정|질좌|질세정|질용|질크림|직장|좌제|좌약|외용|도료|관류|이식|틴크|리니멘트|가글|양치|첩부|카타플라스마|플라스타|에어로솔|스프레이|폼|경피/;
function formFamily(f) {
  const x = s(f).replace(/\s+/g, '');
  if (!x) return null;
  if (/주사|^주$/.test(x)) return 'inj';
  if (EXT_RE.test(x)) return 'ext';
  if (/캡슐|캅셀/.test(x)) return 'cap';
  if (/정|트로키|로젠지|껌/.test(x)) return 'tab';
  if (/산제|과립|세립|분말|가루|^산$/.test(x)) return 'pow';
  if (/시럽|액|현탁|레모네이드|엘릭서|드롭|에멀젼|유제/.test(x)) return 'liq';
  return null;
}
const GENERIC_FORM = { 정제: ['tab'], 캡슐: ['cap'], 고형제: ['tab', 'cap', 'pow'], 액제: ['liq'], 시럽: ['liq'], 산제: ['pow'], 반고형제: ['ext'], 주사제: ['inj'] };
const ruleForms = (v) => { const xs = s(v).split('/').map((x) => x.trim()).filter(Boolean); return xs.length ? xs : null; };
function formMatches(forms, item) {
  if (!forms || !item.fam) return true;
  for (const f of forms) {
    if (item.exact && f === item.exact) return true;
    if (GENERIC_FORM[f]?.includes(item.fam)) return true;
    if (!item.exact && formFamily(f) === item.fam) return true;
  }
  return false;
}
// 품목 제형: 낱알식별(D3) 제형 이름 → 없으면 제품명에서 계열만
function itemForm(seq, name) {
  const b = s(d3.get(seq)?.FORM_CODE_NAME);
  if (b) return { exact: b, fam: formFamily(b) };
  const nm = s(name).replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/\s+/g, '');
  const fam = (/캡슐|캅셀/.test(nm) && 'cap') || (/주사|주(\d|$)/.test(nm) && 'inj') || (/(크림|연고|겔|패취|패치|로션|좌제|스프레이|점안액|외용액)/.test(nm) && 'ext')
    || (/(정|정제)(\d|$)/.test(nm) && 'tab') || (/(시럽|액|현탁액)(\d|$)/.test(nm) && 'liq') || (/(산|과립|세립)(\d|$)/.test(nm) && 'pow') || null;
  return { exact: null, fam };
}
const formLabel = (v) => { const parts = [...new Set(s(v).split('/').map((x) => x.trim()).filter(Boolean))]; return parts.length > 3 ? `${parts.slice(0, 3).join('·')} 외` : parts.join('·'); };

// 성분 하나에 붙는 목록 규칙: d → [{ field, need, forms, v }]
const listRules = new Map();
const addRule = (r, field, v) => {
  const d = s(r.INGR_CODE); if (!d) return;
  const need = s(r.MIX_TYPE) === '복합' ? dCodes(r.MIX_INGR).filter((x) => x !== d) : [];
  if (!listRules.has(d)) listRules.set(d, []);
  listRules.get(d).push({ field, need, forms: ruleForms(r.FORM_NAME), v: { ...v, d, n: s(r.INGR_NAME) || dName.get(d) || d } });
};
const unq = (t) => s(t).replace(/^"+|"+$/g, '').trim();
const withForm = (t, r) => { t = unq(t); const f = formLabel(r.FORM_NAME); return f ? `[${f}] ${t}`.trim() : t; };
for (const r of b2.d2b_efcy_dplct) addRule(r, 'efcy', { g: s(r.EFFECT_CODE), c: s(r.SERS_NAME), t: clean(r.PROHBT_CONTENT) });
for (const r of b2.d2b_age) {
  const base = s(r.AGE_BASE); const body = clean(r.PROHBT_CONTENT);
  addRule(r, 'age', { t: withForm(base ? (body ? `${base}: ${body}` : base) : body, r), base, raw: body });
}
for (const r of b2.d2b_pregnancy) addRule(r, 'preg', { t: withForm(clean(r.PROHBT_CONTENT), r), m: [s(r.GRADE), s(r.REMARK).replace(/^"+|"+$/g, '')].filter(Boolean).join(' · ') });
// 노인주의 중 내용(PROHBT_CONTENT)이 빈 행(2020년 이후 고시 114행: 해열진통제·항히스타민제 등)은 의약품안전나라 상세 화면에 나오지 않는다
// (2026-12-15 확인: 페니라민정·이부프로펜·아세트아미노펜 품목). 화면 기준에 맞춰 뺀다.
let elderEmpty = 0;
for (const r of b2.d2b_elderly) { const t = clean(r.PROHBT_CONTENT); if (!t) { elderEmpty++; continue; } addRule(r, 'elder', { t: withForm(t, r) }); }
report.counts.d2b.elderlyEmptySkipped = elderEmpty;
for (const r of b2.d2b_capacity) addRule(r, 'cap', { t: withForm(clean(r.PROHBT_CONTENT) || (s(r.MAX_QTY) ? `1일 최대 투여량: ${s(r.MAX_QTY)}` : ''), r) });
for (const r of b2.d2b_period) addRule(r, 'period', { t: withForm(clean(r.PROHBT_CONTENT) || (s(r.MAX_DOSAGE_TERM) ? `최대 투여기간: ${s(r.MAX_DOSAGE_TERM)}` : ''), r) });

// D7 주성분 → 같은 성분 키
// M→D: D2 품목정보 투표로 먼저 정하고, D2b 단일 성분 행의 원료 목록(ORI)이 있으면 그것을 우선한다.
{
  const conflicts = settleMToD(); let overridden = 0;
  for (const [m, d] of mFromB) { if (mToD.has(m) && mToD.get(m) !== d) overridden++; mToD.set(m, d); }
  report.counts.mToD = { fromD2Votes: mVotes.size, d2VoteConflicts: conflicts, fromD2b: mFromB.size, d2bOverrode: overridden, total: mToD.size };
}
const d7Ingr = new Map(); // itemSeq → Map(key → name)
const nameToD = new Map(nameFromB); // 정규화 원료명 → D코드 (D2b 성분명·원료명 + M코드로 연결된 D7 원료명)
each('d7_main_ingr', (r) => {
  const m = s(r.MTRAL_CODE); const nm = s(r.MTRAL_NM);
  if (m && mToD.has(m) && nm && !nameToD.has(normIngr(nm))) nameToD.set(normIngr(nm), mToD.get(m));
});
let ingrViaD = 0, ingrViaName = 0;
each('d7_main_ingr', (r) => {
  const seq = s(r.ITEM_SEQ); const m = s(r.MTRAL_CODE); const nm = s(r.MTRAL_NM);
  if (!seq || (!m && !nm)) return;
  const nn = normIngr(nm);
  let key;
  if (m && mToD.has(m)) { key = mToD.get(m); ingrViaD++; }
  else if (nn && nameToD.has(nn)) { key = nameToD.get(nn); ingrViaD++; }
  else if (nn) { key = 'N:' + nn; ingrViaName++; }
  else { key = 'M:' + m; ingrViaName++; }
  if (!d7Ingr.has(seq)) d7Ingr.set(seq, new Map());
  if (!d7Ingr.get(seq).has(key)) d7Ingr.get(seq).set(key, nm || dName.get(key) || key);
});
report.counts.ingredientRows = { viaDurCode: ingrViaD, viaName: ingrViaName };
// 검증: 서로 다른 원료(정규화 이름 기준)가 같은 성분 키 하나로 합쳐진 품목 수. 많으면 M→D 연결을 의심한다.
{
  const names = new Map();
  each('d7_main_ingr', (r) => { const seq = s(r.ITEM_SEQ); const nn = normIngr(r.MTRAL_NM); if (!seq || !nn) return; if (!names.has(seq)) names.set(seq, new Set()); names.get(seq).add(nn); });
  let merged = 0; const samples = [];
  for (const [seq, set] of names) {
    const keys = d7Ingr.get(seq);
    if (keys && set.size > keys.size) { merged++; if (samples.length < 5) samples.push([seq, [...set].join('+'), [...keys.keys()].join('+')]); }
  }
  report.checks.ingredientMerge = { merged, samples, ok: merged / Math.max(1, names.size) < 0.01 };
}

// ---------- 4. 연령 기준 해석 (F6) ----------
// PROHBT_CONTENT 문장에서 "N세 미만" 같은 기준을 찾는다. 못 찾으면 null → 화면에서 "연령 기준 확인 필요".
function parseAge(t) {
  const m = s(t).match(/(\d+(?:\.\d+)?)\s*(세|개월|주)\s*(미만|이하|이상|초과)/);
  if (!m) return null;
  let n = Number(m[1]); let unit = m[2]; const op = m[3];
  // 주 단위는 개월로 올림해서 바꾼다(4주 미만 → 1개월 미만). 넓게 잡는 쪽이 과잉 표시 원칙에 맞다.
  if (unit === '주') { n = /미만|이하/.test(op) ? Math.ceil(n / 4) : Math.floor(n / 4.35); unit = '개월'; }
  if (op === '미만') return { max: n, maxInclusive: false, unit };
  if (op === '이하') return { max: n, maxInclusive: true, unit };
  if (op === '이상') return { min: n, minInclusive: true, unit };
  return { min: n, minInclusive: false, unit };
}
let ageTotal = 0, ageParsed = 0;

// ---------- 5. 회수 (F7) ----------
const recall = new Map(); const recallNoSeq = [];
each('d4_recall', (r) => {
  const seq = s(r.ITEM_SEQ);
  const rec = { p: s(r.PRDUCT), e: s(r.ENTRPS), r: clean(r.RTRVL_RESN), d: s(r.RECALL_COMMAND_DATE || r.RTRVL_CMMND_DT).slice(0, 8), f: s(r.ENFRC_YN) === 'Y' };
  if (!seq) { recallNoSeq.push(rec); return; }
  if (!recall.has(seq)) recall.set(seq, []);
  const arr = recall.get(seq);
  if (!arr.some((x) => x.d === rec.d && x.r === rec.r)) arr.push(rec);
});
for (const arr of recall.values()) arr.sort((a, b) => b.d.localeCompare(a.d));

// ---------- 6. 품목 상세·검색·모양 색인 ----------
console.log('4/6 약 상세·검색 색인 만드는 중');
const otcOf = (seq) => s(d3.get(seq)?.ETC_OTC_NAME || d2.get(seq)?.ETC_OTC_CODE || permit.get(seq)?.SPCLTY_PBLC);
const entps = []; const entpIdx = new Map();
const entpId = (e) => { if (!entpIdx.has(e)) { entpIdx.set(e, entps.length); entps.push(e); } return entpIdx.get(e); };
const searchItems = []; const buckets = new Map();
const IMG_PREFIX = 'https://nedrug.mfds.go.kr/pbp/cmn/itemImageDownload/';
const shapeVals = { shape: [], form: [] }; const shapeIdx = { shape: new Map(), form: new Map() };
const sv = (k, v) => { v = s(v); if (!shapeIdx[k].has(v)) { shapeIdx[k].set(v, shapeVals[k].length); shapeVals[k].push(v); } return shapeIdx[k].get(v); };
const shapeItems = [];
let withIngr = 0, curWithIngr = 0, curTotal = 0, formSkipped = 0;
const dUsage = new Map(); // 성분코드 → 그 코드를 쓰는 품목 수 (별칭 중 대표 코드 고르기)

for (const seq of universe) {
  const a = d1.get(seq), b = d3.get(seq), c = d2.get(seq), p = permit.get(seq), du = durItem.get(seq);
  const name = s(b?.ITEM_NAME || a?.itemName || c?.ITEM_NAME || p?.ITEM_NAME);
  const entp = s(b?.ENTP_NAME || a?.entpName || c?.ENTP_NAME || p?.ENTP_NAME);
  const otc = otcOf(seq);
  const cur = !!p && !s(p.CANCEL_DATE);

  // 성분: D7 우선, 없으면 DUR 성분코드
  const ingr = new Map(d7Ingr.get(seq) || []);
  if (!ingr.size && du) for (const d of du.codes) ingr.set(d, dName.get(d) || d);
  if (ingr.size) withIngr++;
  if (cur) { curTotal++; if (ingr.size) curWithIngr++; }

  // DUR 판정: 이 약의 성분코드(D7 키 중 D…, D2 품목 연결 코드)마다 D2b 규칙을 붙인다.
  const dset = new Set([...ingr.keys()].filter((k) => /^D\d+$/.test(k)));
  if (du) for (const d of du.codes) dset.add(d);
  for (const d of dset) dUsage.set(d, (dUsage.get(d) || 0) + 1);
  const dsetA = withAliases(dset);
  const myForm = itemForm(seq, name);
  const lists = { efcy: [], age: [], preg: [], elder: [], cap: [], period: [] };
  for (const d of dsetA) for (const rule of listRules.get(d) || []) {
    if (rule.need.some((x) => !dsetA.has(x))) continue;
    if (!formMatches(rule.forms, myForm)) { formSkipped++; continue; }
    const arr = lists[rule.field]; const key = JSON.stringify(rule.v);
    if (!arr.some((x) => JSON.stringify(x) === key)) arr.push(rule.v);
  }
  const split = du ? du.split.map(({ t, d, n }) => ({ t, d, n })) : [];
  const durOut = dset.size || split.length ? {
    codes: [...dset],
    efcy: lists.efcy.map(({ g, c: cl, t, d, n }) => ({ g, c: cl, t, d, n })),
    age: lists.age.map(({ t, d, n, base, raw }) => { ageTotal++; const r = parseAge(base) || parseAge(raw); if (r) ageParsed++; return { t, d, n, r }; }),
    preg: lists.preg.map(({ t, d, n, m }) => ({ t, d, n, m })),
    elder: lists.elder.map(({ t, d, n }) => ({ t, d, n })),
    cap: lists.cap.map(({ t, d, n }) => ({ t, d, n })),
    period: lists.period.map(({ t, d, n }) => ({ t, d, n })),
    split,
  } : null;

  const detail = {
    s: seq, n: name, e: entp, k: otc, cur,
    img: s(b?.ITEM_IMAGE || a?.itemImage) || null,
    shape: b ? {
      chart: s(b.CHART), shape: s(b.DRUG_SHAPE), color: [s(b.COLOR_CLASS1), s(b.COLOR_CLASS2)],
      print: [s(b.PRINT_FRONT), s(b.PRINT_BACK)], line: [s(b.LINE_FRONT), s(b.LINE_BACK)],
      form: s(b.FORM_CODE_NAME), size: [s(b.LENG_LONG), s(b.LENG_SHORT), s(b.THICK)],
    } : null,
    info: a ? {
      efcy: clean(a.efcyQesitm), use: clean(a.useMethodQesitm), warn: clean(a.atpnWarnQesitm), atpn: clean(a.atpnQesitm),
      intrc: clean(a.intrcQesitm), se: clean(a.seQesitm), deposit: clean(a.depositMethodQesitm), updateDe: s(a.updateDe),
    } : null,
    ingr: [...ingr.entries()].map(([k, n]) => ({ k, n })),
    dur: durOut,
    recall: recall.get(seq) || [],
  };
  const bk = String(Number(seq) % 1000).padStart(3, '0');
  if (!buckets.has(bk)) buckets.set(bk, {});
  buckets.get(bk)[seq] = detail;

  // 검색 색인: [품목코드, 이름, 업체번호, 표시(1=일반 2=낱알 4=e약은요 8=허가유효), 사진 번호]
  // 사진 주소는 모두 IMG_PREFIX 로 시작하므로 뒤쪽 번호만 넣는다(다른 주소면 전체 주소).
  const flags = (/일반/.test(otc) ? 1 : 0) | (b ? 2 : 0) | (a ? 4 : 0) | (cur ? 8 : 0);
  const img = detail.img ? (detail.img.startsWith(IMG_PREFIX) ? detail.img.slice(IMG_PREFIX.length) : detail.img) : '';
  searchItems.push(img ? [seq, name, entpId(entp), flags, img] : [seq, name, entpId(entp), flags]);

  // 모양 색인: [품목코드, 모양, 색 앞, 색 뒤, 각인 앞, 각인 뒤, 분할선 앞, 분할선 뒤, 제형]
  if (b) shapeItems.push([seq, sv('shape', b.DRUG_SHAPE), s(b.COLOR_CLASS1), s(b.COLOR_CLASS2), s(b.PRINT_FRONT), s(b.PRINT_BACK), s(b.LINE_FRONT), s(b.LINE_BACK), sv('form', b.FORM_CODE_NAME)]);
}
// 병용금기 규칙의 코드를 품목들이 실제로 쓰는 코드로 바꾼다(별칭 중 가장 많이 쓰는 것). 화면은 품목 성분 키와 그대로 비교한다.
{
  const canon = (d) => { const as = aliasOf.get(d); if (!as) return d; return [...as].sort((x, y) => (dUsage.get(y) || 0) - (dUsage.get(x) || 0) || x.localeCompare(y))[0]; };
  let changed = 0;
  contra.pairs = contra.pairs.map(([a, b, r, na, nb]) => {
    let A = canon(a), B = canon(b); let NA = (na || []).map(canon), NB = (nb || []).map(canon);
    if (A !== a || B !== b || NA.join() !== (na || []).join() || NB.join() !== (nb || []).join()) changed++;
    if (A > B) { [A, B] = [B, A]; [NA, NB] = [NB, NA]; }
    const row = [A, B, r]; if (NA.length || NB.length) row.push(NA.sort(), NB.sort());
    return row;
  });
  contra.names = Object.fromEntries([...new Set(contra.pairs.flatMap(([a, b, , na = [], nb = []]) => [a, b, ...na, ...nb]))].sort().map((d) => [d, dName.get(d) || d]));
  report.counts.contra.aliasRewritten = changed;
}
report.counts.items = { universe: universe.length, withIngredient: withIngr, permittedNow: curTotal, permittedWithIngredient: curWithIngr };
report.checks.U4 = {
  all: +(100 * withIngr / universe.length).toFixed(1),
  permittedNow: +(100 * curWithIngr / curTotal).toFixed(1),
  pass: curWithIngr / curTotal >= 0.9,
};
report.counts.formSkipped = formSkipped;
report.checks.ageParse = { rules: ageTotal, parsed: ageParsed, failRate: +(100 * (1 - ageParsed / Math.max(ageTotal, 1))).toFixed(1) };
report.counts.recall = { withItemSeq: [...recall.values()].reduce((n, a) => n + a.length, 0), withoutItemSeq: recallNoSeq.length };

// ---------- 7. 약국 (F8) ----------
console.log('5/6 약국·상비약 판매처 만드는 중');
const SIDO = {
  서울: '서울특별시', 서울시: '서울특별시', 부산: '부산광역시', 대구: '대구광역시', 인천: '인천광역시', 대전: '대전광역시', 울산: '울산광역시',
  // 광주광역시와 전라남도는 데이터에 '전남광주통합특별시'로 함께 나온다(2026-12 수집 기준). 옛 이름도 같은 시도로 묶는다.
  광주: '전남광주통합특별시', 광주광역시: '전남광주통합특별시', 전남: '전남광주통합특별시', 전라남도: '전남광주통합특별시',
  세종: '세종특별자치시', 세종시: '세종특별자치시', 경기: '경기도', 강원: '강원특별자치도', 강원도: '강원특별자치도', 충북: '충청북도', 충남: '충청남도',
  전북: '전북특별자치도', 전라북도: '전북특별자치도', 경북: '경상북도', 경남: '경상남도', 제주: '제주특별자치도', 제주도: '제주특별자치도',
};
function region(addr) {
  const t = s(addr).split(/\s+/);
  const sido = SIDO[t[0]] || t[0];
  if (!sido) return null;
  if (sido === '세종특별자치시') return { sido, sgg: '세종특별자치시' };
  const sgg = t[1] && /(시|군|구)$/.test(t[1]) ? t[1] : null;
  return sgg ? { sido, sgg } : null;
}
const regionIds = new Map(); const regionList = [];
const regionId = (r) => { const k = `${r.sido} ${r.sgg}`; if (!regionIds.has(k)) { regionIds.set(k, `r${String(regionList.length + 1).padStart(3, '0')}`); regionList.push({ id: regionIds.get(k), sido: r.sido, sgg: r.sgg }); } return regionIds.get(k); };

const pharm = new Map(); let pharmNoRegion = 0, pharmNoXY = 0, pharmTotal = 0;
each('d5_pharmacy', (r) => {
  pharmTotal++;
  const lat = Number(r.wgs84Lat), lon = Number(r.wgs84Lon);
  if (!lat || !lon) { pharmNoXY++; return; }
  const rg = region(r.dutyAddr); if (!rg) { pharmNoRegion++; return; }
  const id = regionId(rg);
  // 영업시간: 1=월 … 7=일, 8=공휴일. 값 없으면 null
  const times = [];
  for (let d = 1; d <= 8; d++) { const st = s(r[`dutyTime${d}s`]), en = s(r[`dutyTime${d}c`]); times.push(st && en ? `${st}-${en}` : null); }
  if (!pharm.has(id)) pharm.set(id, []);
  pharm.get(id).push([s(r.dutyName), s(r.dutyAddr), s(r.dutyTel1), +lat.toFixed(6), +lon.toFixed(6), times]);
});
const bboxOf = (rows, li, oi) => rows.reduce((b, x) => [Math.min(b[0], x[li]), Math.min(b[1], x[oi]), Math.max(b[2], x[li]), Math.max(b[3], x[oi])], [90, 180, -90, -180]);
const pharmIndex = [];
for (const rg of regionList) {
  const rows = pharm.get(rg.id); if (!rows) continue;
  rows.sort((a, b) => a[0].localeCompare(b[0], 'ko'));
  pharmIndex.push({ ...rg, n: rows.length, bbox: bboxOf(rows, 3, 4).map((v) => +v.toFixed(5)) });
}
report.counts.pharmacy = { total: pharmTotal, written: pharmTotal - pharmNoRegion - pharmNoXY, noRegion: pharmNoRegion, noCoord: pharmNoXY, regions: pharmIndex.length };

// ---------- 8. 상비약 판매처 (F9) — EPSG:5174 → WGS84 ----------
// EPSG:5174: Bessel 1841 횡메르카토르, 원점 38N 127.0028902777778E, 가산 (200000, 500000), k=1
// towgs84 = -115.80,474.99,674.11,1.16,-2.31,-1.63,6.43 (위치 벡터 방식, PROJ 기본값과 같음)
function tmToWgs84(x, y) {
  const a = 6377397.155, f = 1 / 299.1528128, e2 = 2 * f - f * f;
  const lat0 = 38 * Math.PI / 180, lon0 = 127.0028902777778 * Math.PI / 180, k0 = 1, x0 = 200000, y0 = 500000;
  const M = (phi) => a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const m = M(lat0) + (y - y0) / k0;
  const mu = m / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const ep2 = e2 / (1 - e2), C1 = ep2 * Math.cos(phi1) ** 2, T1 = Math.tan(phi1) ** 2;
  const N1 = a / Math.sqrt(1 - e2 * Math.sin(phi1) ** 2), R1 = a * (1 - e2) / (1 - e2 * Math.sin(phi1) ** 2) ** 1.5;
  const D = (x - x0) / (N1 * k0);
  const lat = phi1 - (N1 * Math.tan(phi1) / R1) * (D ** 2 / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * ep2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * ep2 - 3 * C1 ** 2) * D ** 6 / 720);
  const lon = lon0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * ep2 + 24 * T1 ** 2) * D ** 5 / 120) / Math.cos(phi1);
  // Bessel 지심 직교좌표 → 7변수 변환 → WGS84
  const Nb = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  const X = Nb * Math.cos(lat) * Math.cos(lon), Y = Nb * Math.cos(lat) * Math.sin(lon), Z = Nb * (1 - e2) * Math.sin(lat);
  const sec = Math.PI / (180 * 3600), rx = 1.16 * sec, ry = -2.31 * sec, rz = -1.63 * sec, sc = 1 + 6.43e-6;
  const X2 = -115.80 + sc * (X - rz * Y + ry * Z), Y2 = 474.99 + sc * (rz * X + Y - rx * Z), Z2 = 674.11 + sc * (-ry * X + rx * Y + Z);
  const aw = 6378137, fw = 1 / 298.257223563, e2w = 2 * fw - fw * fw;
  const lonW = Math.atan2(Y2, X2), pp = Math.hypot(X2, Y2);
  let latW = Math.atan2(Z2, pp * (1 - e2w));
  for (let i = 0; i < 6; i++) { const Nw = aw / Math.sqrt(1 - e2w * Math.sin(latW) ** 2); latW = Math.atan2(Z2 + e2w * Nw * Math.sin(latW), pp); }
  return [latW * 180 / Math.PI, lonW * 180 / Math.PI];
}

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const storeIndex = []; let storeStats = null;
if (fs.existsSync(STORE_CSV)) {
  const text = new TextDecoder('euc-kr').decode(fs.readFileSync(STORE_CSV));
  const [head, ...rows] = parseCsv(text);
  const col = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  const stores = new Map(); let open = 0, noXY = 0, noRegion = 0, inBox = 0, checked = 0;
  const pharmBox = new Map(pharmIndex.map((r) => [`${r.sido} ${r.sgg}`, r.bbox]));
  for (const r of rows) {
    if (s(r[col['영업상태명']]) !== '영업/정상') continue;
    open++;
    const x = Number(s(r[col['좌표정보(X)']])), y = Number(s(r[col['좌표정보(Y)']]));
    if (!x || !y) { noXY++; continue; }
    const addr = s(r[col['도로명주소']]) || s(r[col['지번주소']]);
    const rg = region(addr); if (!rg) { noRegion++; continue; }
    const [lat, lon] = tmToWgs84(x, y);
    // 좌표계 검증: 같은 시군구 약국 경계 상자(여유 0.02°) 안에 들어오는지
    const bb = pharmBox.get(`${rg.sido} ${rg.sgg}`);
    if (bb) { checked++; if (lat >= bb[0] - 0.02 && lat <= bb[2] + 0.02 && lon >= bb[1] - 0.02 && lon <= bb[3] + 0.02) inBox++; }
    const id = regionId(rg);
    if (!stores.has(id)) stores.set(id, []);
    stores.get(id).push([s(r[col['사업장명']]), addr, s(r[col['전화번호']]), +lat.toFixed(6), +lon.toFixed(6)]);
  }
  for (const rg of regionList) {
    const list = stores.get(rg.id); if (!list) continue;
    list.sort((a, b) => a[0].localeCompare(b[0], 'ko'));
    storeIndex.push({ ...rg, n: list.length, bbox: bboxOf(list, 3, 4).map((v) => +v.toFixed(5)) });
  }
  storeStats = { open, written: open - noXY - noRegion, noCoord: noXY, noRegion, coordRate: +(100 * (open - noXY) / open).toFixed(1) };
  // 정밀 검증: 도로명주소가 같은 약국(D5, WGS84)과의 거리. 좌표계가 틀리면 수백 m~수 km씩 일정하게 어긋난다.
  const addrKey = (a) => s(a).replace(/\(.*?\)/g, '').replace(/,.*$/, '').split(/\s+/).slice(1).join('');
  const pharmByAddr = new Map(); for (const rows of pharm.values()) for (const x of rows) pharmByAddr.set(addrKey(x[1]), x);
  const dists = [];
  for (const list of stores.values()) for (const x of list) { const p = pharmByAddr.get(addrKey(x[1])); if (p) dists.push(Math.hypot((x[3] - p[3]) * 111000, (x[4] - p[4]) * 88000)); }
  dists.sort((a, b) => a - b);
  const median = dists.length ? dists[Math.floor(dists.length / 2)] : null;
  report.checks.storeCrs = {
    epsg: 5174,
    regionBox: { checked, inside: inBox, rate: +(100 * inBox / Math.max(checked, 1)).toFixed(2) },
    sameAddress: { pairs: dists.length, medianM: median && Math.round(median), within100m: +(100 * dists.filter((d) => d < 100).length / Math.max(dists.length, 1)).toFixed(1) },
    pass: dists.length >= 20 && median < 50,
  };
  report.counts.store = storeStats;
  globalThis.__stores = stores;
} else {
  report.counts.store = { skipped: '상비약 CSV 없음' };
}

// ---------- 9. 쓰기 ----------
console.log('6/6 파일 쓰는 중');
fs.rmSync(OUT, { recursive: true, force: true });
const collectMeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'raw', '_collect_meta.json'), 'utf8'));
const metaOut = {
  builtAt: report.builtAt,
  datasets: [
    ['D1', '식품의약품안전처', '의약품개요정보(e약은요)', ['d1_easy_drug']],
    ['D2', '식품의약품안전처', '의약품안전사용서비스(DUR) 품목정보', ['d2_item', 'd2_usjnt', 'd2_efcy_dplct', 'd2_age', 'd2_pregnancy', 'd2_elderly', 'd2_capacity', 'd2_period', 'd2_split']],
    ['D2b', '식품의약품안전처', '의약품안전사용서비스(DUR) 성분정보', ['d2b_usjnt', 'd2b_age', 'd2b_pregnancy', 'd2b_elderly', 'd2b_capacity', 'd2b_period', 'd2b_efcy_dplct']],
    ['D3', '식품의약품안전처', '의약품 낱알식별 정보', ['d3_pill']],
    ['D4', '식품의약품안전처', '의약품 회수·판매중지 정보', ['d4_recall']],
    ['D5', '국립중앙의료원', '전국 약국 정보 조회 서비스', ['d5_pharmacy']],
    ['D7', '식품의약품안전처', '의약품 제품 허가정보', ['d7_main_ingr', 'd7_permit']],
  ].map(([id, org, name, parts]) => ({
    id, org, name,
    collectedAt: parts.map((p) => collectMeta[p]?.collectedAt).filter(Boolean).sort()[0]?.slice(0, 10) ?? null,
    rowCount: parts.reduce((n, p) => n + (collectMeta[p]?.rowCount ?? 0), 0),
  })).concat(fs.existsSync(STORE_CSV) ? [{
    id: 'D6', org: '행정안전부', name: '안전상비의약품 판매업소 표준데이터',
    collectedAt: fs.statSync(STORE_CSV).mtime.toISOString().slice(0, 10), rowCount: storeStats?.open ?? 0,
  }] : []),
};
report.sizes.meta = writeJson('meta.json', metaOut);
report.sizes.search = writeJson('search.json', { imgPrefix: IMG_PREFIX, entp: entps, items: searchItems });
report.sizes.shape = writeJson('shape.json', { values: shapeVals, items: shapeItems });
report.sizes.contra = writeJson('contra.json', contra);
// 품목기준코드가 빈 회수 행: 앱에서 제품명·업체명(N-대조)으로 맞춘다 (F7 규칙 2)
report.sizes.recallNoSeq = writeJson('recall_noseq.json', recallNoSeq);
let maxBucket = { gz: 0 }, maxItem = 0, totalDrug = 0;
for (const [bk, obj] of buckets) {
  const sz = writeJson(`drug/${bk}.json`, obj); totalDrug += sz.gz;
  if (sz.gz > maxBucket.gz) maxBucket = { bucket: bk, ...sz };
  for (const v of Object.values(obj)) maxItem = Math.max(maxItem, Buffer.byteLength(JSON.stringify(v)));
}
report.sizes.drug = { files: buckets.size, totalGz: totalDrug, largestFile: maxBucket, largestItemRaw: maxItem };
let maxPh = 0;
report.sizes.pharmacyIndex = writeJson('pharmacy/index.json', pharmIndex);
for (const rg of pharmIndex) maxPh = Math.max(maxPh, writeJson(`pharmacy/${rg.id}.json`, pharm.get(rg.id)).gz);
report.sizes.pharmacyLargestGz = maxPh;
if (storeIndex.length) {
  let maxSt = 0;
  report.sizes.storeIndex = writeJson('store/index.json', storeIndex);
  for (const rg of storeIndex) maxSt = Math.max(maxSt, writeJson(`store/${rg.id}.json`, globalThis.__stores.get(rg.id)).gz);
  report.sizes.storeLargestGz = maxSt;
}

// PRD 크기 기준 점검 (8장)
report.checks.size = {
  searchGzUnder1MB: report.sizes.search.gz <= 1024 * 1024,
  shapeGzUnder1MB: report.sizes.shape.gz <= 1024 * 1024,
  drugItemUnder20KB: maxItem <= 20 * 1024,
  pharmacyFileGzUnder100KB: maxPh <= 100 * 1024,
};
fs.writeFileSync(path.join(ROOT, 'data', 'build_report.json'), JSON.stringify(report, null, 2));

// ---------- 요약 ----------
const c = report.checks;
console.log(`
완료 → public/data
  검색 색인   ${universe.length.toLocaleString()}품목  ${kb(report.sizes.search.gz)}KB(gzip)  ${c.size.searchGzUnder1MB ? '✓' : '✗ 1MB 초과'}
  모양 색인   ${shapeItems.length.toLocaleString()}품목  ${kb(report.sizes.shape.gz)}KB(gzip)  ${c.size.shapeGzUnder1MB ? '✓' : '✗ 1MB 초과'}
  약 상세     ${buckets.size}개 파일, 가장 큰 품목 ${kb(maxItem)}KB  ${c.size.drugItemUnder20KB ? '✓' : '✗ 20KB 초과'}
  병용금기    ${contra.pairs.length}규칙 (DUR 성분정보 ${b2.d2b_usjnt.length.toLocaleString()}행, 복합 조건 ${report.counts.contra.withNeed})  ${kb(report.sizes.contra.gz)}KB(gzip)
  약국        ${report.counts.pharmacy.written.toLocaleString()}곳 / ${pharmIndex.length}개 시군구, 가장 큰 파일 ${kb(maxPh)}KB(gzip)  ${c.size.pharmacyFileGzUnder100KB ? '✓' : '✗ 100KB 초과'}
  상비약      ${storeStats ? `${storeStats.written.toLocaleString()}곳, 좌표 검증: 같은 주소 약국과 거리 중앙값 ${c.storeCrs.sameAddress.medianM}m (${c.storeCrs.sameAddress.pairs}쌍), 시군구 범위 안 ${c.storeCrs.regionBox.rate}% ${c.storeCrs.pass ? '✓' : '✗'}` : '건너뜀'}
  U4 성분     전체 ${c.U4.all}% · 현재 허가 품목 ${c.U4.permittedNow}%  ${c.U4.pass ? '✓' : '✗'}
  성분 합쳐짐 ${c.ingredientMerge.merged}품목 (서로 다른 원료가 한 키로)  ${c.ingredientMerge.ok ? '✓' : '✗ M→D 연결 확인'}  M→D ${report.counts.mToD.total}개 (성분정보 ${report.counts.mToD.fromD2b}, 품목정보와 다름 ${report.counts.mToD.d2bOverrode})
  연령 기준   ${c.ageParse.rules}건 중 해석 ${c.ageParse.parsed}건 (실패 ${c.ageParse.failRate}%)
  상세 보고   data/build_report.json`);
