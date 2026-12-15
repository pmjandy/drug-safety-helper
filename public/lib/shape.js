// F2 알약 모양으로 찾기 (PRD 4.2)
import { FLAG } from './search.js';

export const MAX_RESULTS = 200;
const RARE = 0.01; // 출현 빈도 1% 미만 값은 "기타"로 묶는다
const COLOR_MODIFIERS = new Set(['옅은', '진한']); // 색 앞뒤에 붙는 수식어. 색 선택지로 쓰지 않는다
export const ETC = '기타';

// 각인: 대소문자 통일, 공백·하이픈·마침표 제거, 설명어("마크", "분할선", "십자분할선") 제거
export function normImprint(s) {
  return String(s ?? '').toUpperCase().replace(/십자분할선|분할선|마크/g, '').replace(/[\s\-.]/g, '');
}
export const splitColors = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter((x) => x && !COLOR_MODIFIERS.has(x));

// shape.json + 이름 색인(품목코드 → {name, entp, flags, img}) → 모양 색인과 선택지
export function buildShapeIndex(data, infoOf) {
  const items = data.items.map(([seq, shape, c1, c2, pf, pb, lf, lb, form]) => {
    const info = infoOf(seq) ?? {};
    return {
      seq, name: info.name ?? seq, entp: info.entp ?? '', flags: info.flags ?? 0, img: info.img ?? null,
      shape: data.values.shape[shape] ?? '', form: data.values.form[form] ?? '',
      colors: [...new Set([...splitColors(c1), ...splitColors(c2)])],
      printRaw: [pf, pb], print: [normImprint(pf), normImprint(pb)],
      line: [lf, lb],
    };
  });
  const options = {
    shape: groupRare(items.map((it) => [it.shape])),
    color: groupRare(items.map((it) => it.colors)),
    form: groupRare(items.map((it) => [it.form])),
  };
  return { items, options };
}

// 값별 빈도 → { main: [자주 나오는 값…], rare: Set(드문 값) }
function groupRare(lists) {
  const cnt = new Map();
  for (const vs of lists) for (const v of vs) if (v) cnt.set(v, (cnt.get(v) || 0) + 1);
  const total = lists.length;
  const main = [], rare = new Set();
  for (const [v, n] of [...cnt.entries()].sort((a, b) => b[1] - a[1])) {
    if (v === ETC || n / total < RARE) rare.add(v); else main.push(v);
  }
  return { main, rare };
}

const pick = (selected, value, group) => selected.some((s) => (s === ETC ? group.rare.has(value) : s === value));

// 분할선: '' 상관없음 | 'none' 없음 | '-' 일자 | '+' 십자 | 'etc' 기타
function lineMatch(want, [f, b]) {
  if (!want) return true;
  const vals = [f, b].map((x) => String(x ?? '').trim());
  if (want === 'none') return vals.every((v) => !v);
  if (want === 'etc') return vals.some((v) => v && v !== '-' && v !== '+');
  return vals.includes(want);
}

export const hasCondition = (q) => !!(q.shapes?.length || q.colors?.length || q.forms?.length || normImprint(q.mark) || q.line);

// 반환: { items(최대 200), total, capped }
export function searchByShape(idx, q) {
  if (!hasCondition(q)) return { items: [], total: 0, capped: false };
  const mark = normImprint(q.mark);
  const hits = [];
  for (const it of idx.items) {
    if (q.shapes?.length && !pick(q.shapes, it.shape, idx.options.shape)) continue;
    if (q.forms?.length && !pick(q.forms, it.form, idx.options.form)) continue;
    if (q.colors?.length && !it.colors.some((c) => pick(q.colors, c, idx.options.color))) continue;
    if (!lineMatch(q.line, it.line)) continue;
    let r = 1;
    if (mark) {
      if (it.print.includes(mark)) r = 0;
      else if (it.print.some((p) => p && p.includes(mark))) r = 1;
      else continue;
    }
    hits.push([r, it]);
  }
  // 각인 정확 일치 → 현재 허가 품목 → 이름순
  const old = (it) => (it.flags & FLAG.PERMITTED ? 0 : 1);
  hits.sort((a, b) => a[0] - b[0] || old(a[1]) - old(b[1]) || a[1].name.localeCompare(b[1].name, 'ko'));
  return { items: hits.slice(0, MAX_RESULTS).map((h) => h[1]), total: hits.length, capped: hits.length > MAX_RESULTS };
}
