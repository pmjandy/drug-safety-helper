// M3 F8 근처 약국 · F9 상비약 파는 곳: 순수 함수만 둔다. 브라우저와 Node 테스트가 함께 쓴다.

// ---------- 공휴일 (PRD 4.9: 관보 공고를 옮긴 코드 상수) ----------
// 출처: 2027년 월력요항(우주항공청 고시, 한국천문연구원 생활천문관 달력에 반영). 대체공휴일 포함.
// 다음 해 월력요항이 나오면(매년 6월경) 여기에 덧붙이고 HOLIDAYS_UNTIL을 늘린다.
export const HOLIDAYS = new Set([
  '2026-12-25',
  '2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-03-01',
  '2027-05-01', '2027-05-03', '2027-05-05', '2027-05-13', '2027-06-06', '2027-07-17', '2027-07-19',
  '2027-08-15', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-03', '2027-10-04',
  '2027-10-09', '2027-10-11', '2027-12-25', '2027-12-27',
]);
export const HOLIDAYS_UNTIL = '2027-12-31';

// ---------- 서울 시각 ----------
// 기기 시간대와 무관하게 Asia/Seoul 기준 날짜·요일(1=월 … 7=일)·분을 얻는다.
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' });
const DOW = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
export function seoulNow(date = new Date()) {
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { ymd: `${p.year}-${p.month}-${p.day}`, dow: DOW[p.weekday], min: Number(p.hour) * 60 + Number(p.minute) };
}
// 하루 전 날짜(문자열 계산, 시간대 영향 없음)
export function prevDay(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// ---------- 영업 상태 (PRD 4.9, AC-F8-01) ----------
export const STATUS = { none: '영업시간 정보 없음', holidayNone: '공휴일 영업 여부 정보 없음', closing: '곧 마감', open: '영업 중', closed: '마감' };
const toMin = (hhmm) => { const m = String(hhmm).match(/^(\d{1,2})(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
// "0900-2600" → [540, 1560]. 종료가 2400을 넘으면 다음 날 새벽까지
export function parseRange(v) {
  if (!v) return null;
  const [a, b] = String(v).split('-'); const s = toMin(a), e = toMin(b);
  return s == null || e == null ? null : [s, e];
}
const judge = (now, [s, e]) => (now >= e - 30 && now < e ? 'closing' : now >= s && now < e ? 'open' : 'closed');

// times: [월, 화, 수, 목, 금, 토, 일, 공휴일] 각 "HHMM-HHMM" 또는 null
// now: seoulNow() 결과. holidays: 공휴일 Set
export function pharmacyStatus(times, now, holidays = HOLIDAYS) {
  const keyOf = (ymd, dow) => (holidays.has(ymd) ? 8 : dow);
  const today = keyOf(now.ymd, now.dow);
  // 1) 지금이 새벽이고 전날 종료가 2400을 넘으면, 전날 영업시간으로 먼저 판정
  const yKey = keyOf(prevDay(now.ymd), now.dow === 1 ? 7 : now.dow - 1);
  const y = parseRange(times?.[yKey - 1]);
  if (y && y[1] > 1440 && now.min < y[1] - 1440) return judge(now.min, [y[0] - 1440, y[1] - 1440]);
  // 2) 오늘 영업시간으로 판정
  const t = parseRange(times?.[today - 1]);
  if (!t) return today === 8 ? 'holidayNone' : 'none';
  return judge(now.min, t);
}

// ---------- 거리 ----------
const R = 6371.0088; // 지구 평균 반지름(km)
const rad = (d) => (d * Math.PI) / 180;
export function haversineKm(lat1, lon1, lat2, lon2) {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
// 100m 단위 표시: 1km 미만은 "300m", 이상은 "1.2km"
export function fmtDistance(km) {
  const m = Math.max(100, Math.round((km * 1000) / 100) * 100);
  return m < 1000 ? `${m}m` : `${(m / 1000).toFixed(1)}km`;
}

// ---------- 시군구 고르기 ----------
// 경계 상자 [최소위도, 최소경도, 최대위도, 최대경도]와 반경 원이 겹치는 시군구
export function regionsNear(index, lat, lon, km) {
  return index.filter(({ bbox: [a, b, c, d] }) => {
    const plat = Math.min(Math.max(lat, a), c), plon = Math.min(Math.max(lon, b), d);
    return haversineKm(lat, lon, plat, plon) <= km;
  });
}

export const RADII = [1, 3, 5];
export const MAX_RESULTS = 50;
// rows: 위치 [이름, 주소, 전화, 위도, 경도, …] 배열. 1km에 없으면 3km, 5km로 넓힌다.
// 반환: { radius, expanded, items: [{ row, km }] } — 5km에도 없으면 items 빈 배열
export function nearest(rows, lat, lon) {
  const all = rows.map((row) => ({ row, km: haversineKm(lat, lon, row[3], row[4]) })).sort((x, y) => x.km - y.km);
  for (const r of RADII) {
    const items = all.filter((x) => x.km <= r);
    if (items.length) return { radius: r, expanded: r > RADII[0], items: items.slice(0, MAX_RESULTS) };
  }
  return { radius: RADII.at(-1), expanded: true, items: [] };
}

// ---------- 링크 ----------
export const telHref = (tel) => { const d = String(tel || '').replace(/[^\d+]/g, ''); return d ? `tel:${d}` : null; };
// 지도 웹 주소(API 키 불필요). 카카오맵은 이름·위경도로 핀을 찍고, 네이버지도는 이름·주소로 검색한다.
export const kakaoMap = (name, lat, lon) => `https://map.kakao.com/link/map/${encodeURIComponent(String(name).replace(/,/g, ' '))},${lat},${lon}`;
export const naverMap = (name, addr) => `https://map.naver.com/p/search/${encodeURIComponent(`${name} ${addr || ''}`.trim())}`;
