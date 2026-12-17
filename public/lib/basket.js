// F4 내 약 바구니 저장 (PRD 4.4)와 F6 내 정보(나이·임신 여부)
// sessionStorage에 저장한다: 새로고침해도 남고, 탭(창)을 닫으면 브라우저가 지운다.
export const MAX_ITEMS = 10;
const KEY = 'drug-helper:v1';
const empty = () => ({ schemaVersion: 1, items: [], profile: { age: null, ageMonths: null, pregnant: null } });

let memory = null; // sessionStorage를 못 쓸 때 대신 보관
export const status = { persistent: true, resetNotice: false };

// 예전 버전이 localStorage에 남긴 바구니·내 정보를 지운다 (창을 닫아도 남아 있던 기록)
export function clearLegacy(storage = globalThis.localStorage) {
  try { storage?.removeItem(KEY); } catch { /* 저장소 사용 불가 */ }
}
clearLegacy();

export function load(storage = globalThis.sessionStorage) {
  if (memory) return memory;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return empty();
    const v = JSON.parse(raw);
    if (v?.schemaVersion !== 1 || !Array.isArray(v.items)) throw new Error('schema');
    v.profile = { ...empty().profile, ...(v.profile ?? {}) };
    return v;
  } catch (e) {
    if (e?.message === 'schema' || e instanceof SyntaxError) {
      status.resetNotice = true;
      try { storage.removeItem(KEY); } catch { /* 저장소 사용 불가 */ }
      return empty();
    }
    status.persistent = false;
    memory = empty();
    return memory;
  }
}

function save(v, storage = globalThis.sessionStorage) {
  if (memory) { memory = v; return; }
  try { storage.setItem(KEY, JSON.stringify(v)); }
  catch { status.persistent = false; memory = v; }
}

export const has = (seq) => load().items.some((x) => x.itemSeq === seq);

// 반환: 'added' | 'duplicate' | 'full'
export function add(seq, name) {
  const v = load();
  if (v.items.some((x) => x.itemSeq === seq)) return 'duplicate';
  if (v.items.length >= MAX_ITEMS) return 'full';
  v.items.push({ itemSeq: seq, name, addedAt: new Date().toISOString() });
  save(v);
  return 'added';
}

export function remove(seq) {
  const v = load();
  v.items = v.items.filter((x) => x.itemSeq !== seq);
  save(v);
}

export function clearAll() { save(empty()); }

export const profile = () => load().profile;

// 입력값 검사. 반환: { ok: true, value } | { ok: false, error: 'age' | 'months' }
// 빈 칸은 '입력 안 함'(null). 1세 이상이면 개월은 null.
export function validateProfile({ age, ageMonths, pregnant }) {
  const int = (x) => (String(x ?? '').trim() === '' ? null : /^\d+$/.test(String(x).trim()) ? Number(x) : NaN);
  const a = int(age);
  if (Number.isNaN(a) || (a != null && a > 120)) return { ok: false, error: 'age' };
  let m = a === 0 ? int(ageMonths) : null;
  if (Number.isNaN(m) || (m != null && m > 11)) return { ok: false, error: 'months' };
  const p = pregnant === 'yes' || pregnant === 'no' ? pregnant : null;
  return { ok: true, value: { age: a, ageMonths: m, pregnant: p } };
}

export function setProfile(value) {
  const v = load();
  v.profile = { ...value };
  save(v);
}

export function clearProfile() { setProfile(empty().profile); }

// 테스트 전용: 모듈 상태 초기화
export function _reset() { memory = null; status.persistent = true; status.resetNotice = false; }
