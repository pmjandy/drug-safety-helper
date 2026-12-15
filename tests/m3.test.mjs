// M3: F8 근처 약국, F9 상비약 파는 곳 (PRD 4.9·4.10)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pharmacyStatus, seoulNow, prevDay, STATUS, HOLIDAYS, haversineKm, fmtDistance, regionsNear, nearest, telHref, kakaoMap, naverMap } from '../public/lib/nearby.js';
import { S } from '../public/lib/strings.js';
import { findBanned } from '../public/lib/banned.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data', rel), 'utf8'));
const F = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/m3_fixtures.json'), 'utf8'));
const loadAll = (type) => { const idx = read(`${type}/index.json`); return { idx, rows: idx.flatMap((r) => read(`${type}/${r.id}.json`).map((x) => ({ x, r }))) }; };
const PH = loadAll('pharmacy');

// ---------- AC-F8-01: 영업 상태 표 8행 ----------
const week = (o) => { const t = [null, null, null, null, null, null, null, null]; for (const [k, v] of Object.entries(o)) t[k - 1] = v; return t; };
const at = (ymd, dow, hhmm) => ({ ymd, dow, min: Math.floor(hhmm / 100) * 60 + (hhmm % 100) });
const ROWS = [
  ['수 10:00', week({ 3: '0900-1900' }), at('2027-01-13', 3, 1000), 'open'],
  ['수 18:40', week({ 3: '0900-1900' }), at('2027-01-13', 3, 1840), 'closing'],
  ['수 19:00', week({ 3: '0900-1900' }), at('2027-01-13', 3, 1900), 'closed'],
  ['수 08:59', week({ 3: '0900-1900' }), at('2027-01-13', 3, 859), 'closed'],
  ['화 01:00 (월 0900-2600)', week({ 1: '0900-2600' }), at('2027-01-12', 2, 100), 'open'],
  ['화 01:45 (월 0900-2600)', week({ 1: '0900-2600' }), at('2027-01-12', 2, 145), 'closing'],
  ['토 14:00 (토 값 없음)', week({ 1: '0900-1900' }), at('2027-01-16', 6, 1400), 'none'],
  ['공휴일 12:00 (공휴일 값 없음)', week({ 1: '0900-1900' }), at('2027-03-01', 1, 1200), 'holidayNone'],
];
for (const [label, times, now, want] of ROWS) {
  test(`AC-F8-01: ${label} → ${STATUS[want]}`, () => assert.equal(pharmacyStatus(times, now), want));
}

test('F8 공휴일: 공휴일 값이 있으면 그 값으로, 공휴일 다음 날 새벽은 공휴일 심야 값으로 판정', () => {
  const t = week({ 1: '0900-1900', 2: '0900-1900', 8: '1000-2500' });
  assert.equal(pharmacyStatus(t, at('2027-03-01', 1, 1200)), 'open');
  assert.equal(pharmacyStatus(t, at('2027-03-02', 2, 20)), 'open'); // 3/1 공휴일 10:00~다음 날 01:00
  assert.equal(pharmacyStatus(t, at('2027-03-02', 2, 40)), 'closing');
  assert.equal(pharmacyStatus(t, at('2027-03-02', 2, 100)), 'closed');
  assert.ok(HOLIDAYS.has('2027-02-09') && HOLIDAYS.has('2027-12-27')); // 대체공휴일
});

test('F8 서울 시각: 기기 시간대와 무관하게 Asia/Seoul로 계산', () => {
  assert.deepEqual(seoulNow(new Date('2027-01-13T01:00:00Z')), { ymd: '2027-01-13', dow: 3, min: 600 });
  assert.deepEqual(seoulNow(new Date('2027-01-12T16:30:00Z')), { ymd: '2027-01-13', dow: 3, min: 90 }); // UTC로는 전날 16:30
  assert.equal(prevDay('2027-03-01'), '2027-02-28');
  assert.equal(prevDay('2028-03-01'), '2028-02-29');
});

// ---------- 거리·표시 ----------
test('F8 거리: 하버사인, 100m 단위 표시', () => {
  const d = haversineKm(37.5665, 126.978, 37.5547, 126.9707); // 서울시청 → 서울역 약 1.5km
  assert.ok(d > 1.3 && d < 1.6, String(d));
  assert.equal(fmtDistance(0.04), '100m');
  assert.equal(fmtDistance(0.349), '300m');
  assert.equal(fmtDistance(0.96), '1.0km');
  assert.equal(fmtDistance(2.449), '2.4km');
});

// ---------- AC-F8-03: 반경 자동 확장 ----------
test('AC-F8-03: 1km 안에 0건인 고정 좌표에서 반경이 넓어진다', () => {
  const { lat, lon } = F.noPharmacyWithin1km;
  const files = regionsNear(PH.idx, lat, lon, 5).map((r) => r.id);
  const rows = PH.rows.filter((o) => files.includes(o.r.id)).map((o) => o.x);
  const res = nearest(rows, lat, lon);
  assert.equal(res.expanded, true);
  assert.ok(res.radius > 1);
  assert.ok(res.items.length > 0 && res.items.length <= 50);
  assert.ok(res.items.every((x, i, a) => x.km <= res.radius && (i === 0 || a[i - 1].km <= x.km)));
});

test('F8: 5km 안에 없으면 빈 결과 (바다 위 좌표)', () => {
  const res = nearest(PH.rows.map((o) => o.x), 34.0, 125.0);
  assert.equal(res.items.length, 0);
});

// ---------- AC-F8-04: 시군구 경계 ----------
test('AC-F8-04: 경계 근처 좌표에서 이웃 시군구 약국이 포함되고, 전체를 다 뒤진 결과와 같다', () => {
  const { lat, lon, nearSgg, otherSgg } = F.boundary;
  const files = regionsNear(PH.idx, lat, lon, 5);
  const rows = PH.rows.filter((o) => files.includes(o.r)).map((o) => o.x);
  const mine = nearest(rows, lat, lon);
  const brute = nearest(PH.rows.map((o) => o.x), lat, lon);
  assert.deepEqual(mine.items.map((x) => x.row[0] + x.row[1]), brute.items.map((x) => x.row[0] + x.row[1]));
  const sggOf = new Map(PH.rows.map((o) => [o.x, o.r.sgg]));
  assert.equal(sggOf.get(mine.items[0].row), nearSgg);
  assert.ok(mine.items.some((x) => sggOf.get(x.row) === otherSgg));
});

// ---------- 데이터 형식·크기 (PRD 4.9 데이터 분할) ----------
test('F8 데이터: 시군구 파일마다 경계 상자와 건수가 맞고, 영업시간은 8칸(월~일, 공휴일)', () => {
  for (const r of PH.idx) {
    const rows = read(`pharmacy/${r.id}.json`);
    assert.equal(rows.length, r.n);
    for (const x of rows) {
      const e = 1e-5; // 경계 상자는 소수 5자리로 반올림
      assert.ok(x[3] >= r.bbox[0] - e && x[3] <= r.bbox[2] + e && x[4] >= r.bbox[1] - e && x[4] <= r.bbox[3] + e);
      assert.equal(x[5].length, 8);
    }
  }
});

// ---------- 링크 ----------
test('F8 출력: 전화 tel 링크, 지도 웹 주소(키 없음)', () => {
  assert.equal(telHref('055-752-3006'), 'tel:0557523006');
  assert.equal(telHref(''), null);
  assert.equal(kakaoMap('1번약국', 35.1, 128.1), 'https://map.kakao.com/link/map/1%EB%B2%88%EC%95%BD%EA%B5%AD,35.1,128.1');
  assert.ok(kakaoMap('가,나', 1, 2).includes('%EA%B0%80%20%EB%82%98,1,2')); // 쉼표는 구분자라 공백으로
  assert.ok(naverMap('1번약국', '경상남도 진주시').startsWith('https://map.naver.com/p/search/'));
});

// ---------- F9 ----------
const ST = loadAll('store');
test('AC-F9-01: 상비약 판매처 상태는 항상 "영업시간 정보 없음"', () => {
  assert.equal(STATUS.none, '영업시간 정보 없음');
  // 판매처 행에는 영업시간 칸이 없다 → 화면은 늘 none 상태를 쓴다
  assert.ok(ST.rows.every((o) => o.x.length === 5));
  assert.ok(!/24시간/.test(Object.values(S.nearby).filter((v) => typeof v === 'string').join(' ')));
});

test('AC-F9-02: 폐업 고정 행 3개가 결과에 없다', () => {
  const key = (n, a) => `${n}|${a}`.replace(/\s+/g, '');
  const have = new Set(ST.rows.map((o) => key(o.x[0], o.x[1])));
  const names = new Set(ST.rows.map((o) => o.x[0].replace(/\s+/g, '')));
  for (const c of F.closedStores) { assert.ok(!have.has(key(c.name, c.addr)), c.name); assert.ok(!names.has(c.name.replace(/\s+/g, '')), c.name); }
});

test('AC-F9-03: 변환 좌표 표본 20건이 주소의 시군구 범위(같은 시군구 약국 경계 상자 ±0.02°) 안', () => {
  const box = new Map(PH.idx.map((r) => [`${r.sido} ${r.sgg}`, r.bbox]));
  const step = Math.floor(ST.rows.length / 20);
  const sample = Array.from({ length: 20 }, (_, i) => ST.rows[i * step]);
  for (const { x, r } of sample) {
    assert.ok(x[1].includes(r.sgg.split(' ')[0]), `${x[1]} / ${r.sgg}`);
    const b = box.get(`${r.sido} ${r.sgg}`);
    assert.ok(b, r.sgg);
    assert.ok(x[3] >= b[0] - 0.02 && x[3] <= b[2] + 0.02 && x[4] >= b[1] - 0.02 && x[4] <= b[3] + 0.02, `${x[0]} ${x[3]},${x[4]}`);
  }
});

test('M3 문구: 영업시간 안내·품목 안내가 있고 금지 표현이 없다', () => {
  assert.match(S.nearby.hoursNote, /방문 전에 전화로 확인하세요/);
  assert.match(S.nearby.storeNote, /법으로 정한 일부 품목만/);
  const all = Object.values(S.nearby).map((v) => (typeof v === 'function' ? v(3, 1) : v)).join(' ');
  assert.deepEqual(findBanned(all), []);
});
