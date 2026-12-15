// 금지 표현 (PRD 4.11, 완결 목록). 직접 작성한 화면 문구에 쓰면 안 된다.
// 예외는 없다. 정당한 문구가 걸리면 PRD와 tests/banned.test.mjs 허용 예문을 함께 고친다.
export const BANNED = [
  /안전(합니다|해요|하니|한\s?(약|조합)|하게\s?(드|복용))/,
  /(드셔|먹어|복용해|복용하셔)도\s?(됩니다|돼요|괜찮)/,
  /괜찮(습니다|아요|은)/,
  /문제\s?(없|가\s?없)/,
  /안심/,
  /효과가\s?좋/,
  /추천(합니다|해요|드려)/,
  /권장(합니다|해요)/,
  /걱정\s?(마|하지)/,
];

export function findBanned(text) {
  return BANNED.filter((re) => re.test(text)).map((re) => re.source);
}
