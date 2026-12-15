// F1 약 이름으로 찾기 (PRD 4.1)
import { normBase, normSearch, chosung, isAllChosung } from './text.js';

export const FLAG = { OTC: 1, PILL: 2, EASY: 4, PERMITTED: 8 };

// search.json → 검색용 색인
export function buildNameIndex(data) {
  return data.items.map(([seq, name, entpNo, flags, img]) => {
    const n = normSearch(name);
    return {
      seq, name, entp: data.entp[entpNo] ?? '', flags,
      img: img ? (img.startsWith('http') ? img : data.imgPrefix + img) : null,
      n, c: chosung(n), e: normBase(data.entp[entpNo] ?? ''),
    };
  });
}

const byName = (a, b) => a.name.localeCompare(b.name, 'ko');

// 반환: 정렬된 품목 배열. 입력이 너무 짧으면 빈 배열.
export function searchByName(index, query) {
  const raw = String(query ?? '').trim();
  if (isAllChosung(raw)) {
    const q = raw.replace(/\s+/g, '');
    if (q.length < 2) return [];
    const hits = [];
    for (const it of index) {
      const i = it.c.indexOf(q);
      if (i >= 0) hits.push([i === 0 ? 0 : 1, it]);
    }
    return rank(hits);
  }
  let q = normSearch(raw);
  if (!q) q = normBase(raw); // "500"처럼 함량만 입력한 경우
  if (q.length < 1) return [];
  const hits = [];
  for (const it of index) {
    const i = it.n.indexOf(q);
    if (i === 0) hits.push([0, it]);
    else if (i > 0) hits.push([1, it]);
    else if (it.e.includes(q)) hits.push([2, it]);
  }
  return rank(hits);
}

function rank(hits) {
  hits.sort((a, b) => a[0] - b[0] || byName(a[1], b[1]));
  return hits.map((h) => h[1]);
}
