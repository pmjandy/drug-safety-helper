// M2 바구니 안전 검사: F5 병용금기·효능군중복, F11 같은 성분, F6 나에게 주의, F7 회수 (PRD 4.5~4.8)
// 순수 함수만 둔다. 브라우저와 Node 테스트가 함께 쓴다.
import { normMatch, normCompany } from './text.js';

export const ELDER_AGE = 65;     // 노인주의 기준 나이 (PRD 4.7)
export const AGE_CHECK_UNDER = 19; // 해석 못 한 연령 기준을 보여 줄 나이 상한(미만) (2026-12-15 결정)

// 약 하나의 성분 키: D7 주성분 키 + DUR 성분코드. 비어 있으면 "확인하지 못한 약"
export function ingredientKeys(rec) {
  const keys = new Map();
  for (const i of rec?.ingr ?? []) keys.set(i.k, i.n);
  for (const d of rec?.dur?.codes ?? []) if (!keys.has(d)) keys.set(d, null);
  return keys; // key → 이름(없으면 null)
}

// ---------- F7: 회수 행 대조 ----------
// 코드가 있는 행은 빌드에서 품목에 붙어 온다(rec.recall). 코드가 빈 행은 제품명·업체명(N-대조)으로 맞춘다.
export function recallFor(rec, noSeqRows = []) {
  const out = (rec?.recall ?? []).map((r) => ({ ...r, kind: 'match' }));
  const name = normMatch(rec?.n);
  if (name) {
    const entp = normCompany(rec.e);
    for (const r of noSeqRows) {
      if (normMatch(r.p) !== name) continue;
      out.push({ ...r, kind: normCompany(r.e) === entp ? 'match' : 'similar' });
    }
  }
  return out.sort((a, b) => String(b.d).localeCompare(String(a.d)));
}

// ---------- F6: 연령 ----------
// 사용자의 나이를 개월 범위로: 개월 입력이 있으면 그 달, 세만 있으면 [세×12, 세×12+11]
export function userMonths(profile) {
  if (profile?.age == null) return null;
  if (profile.age === 0 && profile.ageMonths != null) return [profile.ageMonths, profile.ageMonths];
  return [profile.age * 12, profile.age * 12 + 11];
}
// 기준({min|max, …Inclusive, unit})을 개월 범위로. "세 이하"는 그 해의 마지막 달까지, "세 초과"는 다음 해부터.
export function ruleMonths(r) {
  const y = r.unit === '세';
  const lo = r.min == null ? 0 : y ? (r.minInclusive ? r.min * 12 : (r.min + 1) * 12) : (r.minInclusive ? r.min : r.min + 1);
  const hi = r.max == null ? Infinity : y ? (r.maxInclusive ? r.max * 12 + 11 : r.max * 12 - 1) : (r.maxInclusive ? r.max : r.max - 1);
  return [Math.ceil(lo), Math.floor(hi)];
}
// 조금이라도 겹치면 표시 (과잉 표시 원칙)
export const overlaps = (a, b) => a[0] <= b[1] && b[0] <= a[1];

function cautionFor(rec, profile) {
  const out = { elder: [], age: [], ageCheck: [], preg: [] };
  const dur = rec.dur;
  if (!dur) return out;
  const um = userMonths(profile);
  if (um) {
    for (const a of dur.age) {
      if (a.r) { if (overlaps(um, ruleMonths(a.r))) out.age.push(a); }
      else if (profile.age < AGE_CHECK_UNDER) out.ageCheck.push(a);
    }
    if (profile.age >= ELDER_AGE) out.elder.push(...dur.elder);
  }
  if (profile?.pregnant === 'yes') out.preg.push(...dur.preg);
  return out;
}

// ---------- 전체 검사 ----------
// drugs: [{ itemSeq, name, rec }]  rec 이 null 이면 현재 데이터에 없는 약
// contra: contra.json, profile: 바구니 프로필, noSeqRows: recall_noseq.json
export function analyze(drugs, contra, profile = {}, noSeqRows = []) {
  const gone = drugs.filter((x) => !x.rec);
  const live = drugs.filter((x) => x.rec).map((x) => ({ ...x, keys: ingredientKeys(x.rec) }));
  const checkable = live.filter((x) => x.keys.size);
  const unchecked = live.filter((x) => !x.keys.size);

  // F5 병용금기: 약 쌍마다 성분 쌍을 찾아 모은다. 셈 = 약 쌍의 수
  // contra.pairs: [a, b, 사유, a쪽 추가 필요 성분?, b쪽 추가 필요 성분?]. 같은 쌍에 규칙이 여럿일 수 있다.
  const pairIdx = new Map();
  for (const [a, b, r, na = [], nb = []] of contra.pairs) {
    const k = `${a}|${b}`; if (!pairIdx.has(k)) pairIdx.set(k, []);
    pairIdx.get(k).push({ a, r, na, nb });
  }
  const reasonsFor = (a, b, A, B) => {
    const rules = pairIdx.get(a < b ? `${a}|${b}` : `${b}|${a}`); if (!rules) return null;
    const out = new Set();
    for (const x of rules) {
      const [needA, needB] = x.a === a ? [x.na, x.nb] : [x.nb, x.na];
      if (needA.every((k) => A.keys.has(k)) && needB.every((k) => B.keys.has(k))) for (const i of x.r) out.add(i);
    }
    return out.size ? [...out] : null;
  };
  const contraHits = [];
  for (let i = 0; i < checkable.length; i++) {
    for (let j = i + 1; j < checkable.length; j++) {
      const A = checkable[i], B = checkable[j];
      const found = [];
      for (const a of A.keys.keys()) for (const b of B.keys.keys()) {
        if (a === b) continue;
        const r = reasonsFor(a, b, A, B);
        if (r) found.push({ a: contra.names[a] ?? A.keys.get(a) ?? a, b: contra.names[b] ?? B.keys.get(b) ?? b, reasons: r.map((k) => contra.reasons[k]).filter(Boolean) });
      }
      if (found.length) contraHits.push({ drugs: [A, B], pairs: found });
    }
  }

  // F11 같은 성분: 두 약 이상에 겹치는 성분마다 카드 하나. 셈 = 겹치는 성분의 수
  const byKey = new Map();
  for (const x of checkable) for (const [k, n] of x.keys) {
    if (!byKey.has(k)) byKey.set(k, { key: k, name: n, drugs: [] });
    const g = byKey.get(k); if (!g.name && n) g.name = n; g.drugs.push(x);
  }
  const efcyName = (k) => { for (const x of checkable) for (const e of x.rec.dur?.efcy ?? []) if (e.d === k && e.n) return e.n; return null; };
  const same = [...byKey.values()].filter((g) => g.drugs.length > 1)
    .map((g) => ({ ...g, name: g.name ?? contra.names[g.key] ?? efcyName(g.key) ?? g.key.replace(/^[NM]:/, '') }));

  // F5 효능군중복: 같은 효능군에 성분 구성이 서로 다른 약이 2개 이상. 셈 = 효능군의 수
  const byGroup = new Map();
  for (const x of checkable) {
    const groups = new Map();
    for (const e of x.rec.dur?.efcy ?? []) { if (!e.g) continue; if (!groups.has(e.g)) groups.set(e.g, new Set()); if (e.c) groups.get(e.g).add(e.c); }
    for (const [g, series] of groups) {
      if (!byGroup.has(g)) byGroup.set(g, { group: g, series: new Set(), drugs: [] });
      const b = byGroup.get(g); series.forEach((c) => b.series.add(c)); b.drugs.push(x);
    }
  }
  const compo = (x) => [...x.keys.keys()].sort().join('+');
  const efcy = [...byGroup.values()]
    .filter((b) => b.drugs.length > 1 && new Set(b.drugs.map(compo)).size > 1)
    .map((b) => ({ ...b, series: [...b.series] }));

  // F6 나에게 주의. 셈 = 주의 항목이 하나 이상인 약의 수
  const caution = live.map((x) => ({ drug: x, ...cautionFor(x.rec, profile) }))
    .filter((c) => c.elder.length || c.age.length || c.ageCheck.length || c.preg.length);
  const pregUnknown = profile?.pregnant == null ? live.filter((x) => x.rec.dur?.preg?.length) : [];

  // F7 회수. 셈 = 회수 정보가 있는 약의 수
  const recall = live.map((x) => ({ drug: x, rows: recallFor(x.rec, noSeqRows) })).filter((r) => r.rows.length);

  return {
    total: drugs.length, gone, unchecked, enough: live.length >= 2,
    contra: contraHits, same, efcy, caution, pregUnknown, recall,
    ageMissing: profile?.age == null,
    counts: { contra: contraHits.length, same: same.length, efcy: efcy.length, caution: caution.length, recall: recall.length },
  };
}
