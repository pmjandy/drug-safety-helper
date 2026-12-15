// 이름 정규화와 초성 (PRD 4장 공통 규칙). 브라우저와 Node 테스트가 함께 쓴다.

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return String(s ?? '').replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENT[e.toLowerCase()] ?? m;
  });
}

// N-기본: 엔티티 디코딩 → 소문자·전각→반각 → 괄호와 내용 제거 → 공백 제거
export function normBase(s) {
  return decodeEntities(s)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/\s+/g, '');
}

// N-검색: N-기본 + 이름 맨 끝 함량 표기 제거 (F1 전용)
const DOSE_TAIL = /\d+(\.\d+)?(밀리그램|밀리그람|마이크로그램|밀리리터|그램|mg|mcg|μg|ml|iu|g|%)?(정|캡슐)?$/i;
export function normSearch(s) {
  return normBase(s).replace(DOSE_TAIL, '');
}

// N-대조: N-기본만, 함량 보존 (F7 전용). 업체명은 법인 표기도 지운다.
export function normMatch(s) { return normBase(s); }
export function normCompany(s) {
  return normBase(String(s ?? '').replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, ''));
}

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
// 한글 음절은 초성으로 바꾸고, 그 밖의 글자는 버린다.
export function chosung(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code >= 0 && code < 11172) out += CHO[Math.floor(code / 588)];
    else if (CHO.includes(ch)) out += ch;
  }
  return out;
}

export function isAllChosung(q) {
  const t = String(q ?? '').replace(/\s+/g, '');
  return t.length > 0 && /^[ㄱ-ㅎ]+$/.test(t);
}
