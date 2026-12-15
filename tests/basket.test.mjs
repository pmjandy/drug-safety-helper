// F4 바구니 저장 규칙 (AC-F4-01·02·04·05)와 F6 입력 검사
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as basket from '../public/lib/basket.js';

class MemStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
class BrokenStorage { getItem() { throw new Error('denied'); } setItem() { throw new Error('denied'); } removeItem() {} }

beforeEach(() => { globalThis.localStorage = new MemStorage(); basket._reset(); });

test('AC-F4-01: 담은 약은 다시 읽어도 남아 있다', () => {
  assert.equal(basket.add('1', '가'), 'added');
  basket._reset(); // 새로고침과 같은 효과(메모리 상태 초기화)
  assert.deepEqual(basket.load().items.map((x) => x.itemSeq), ['1']);
});

test('AC-F4-02: 중복과 11번째는 거부된다', () => {
  for (let i = 0; i < 10; i++) assert.equal(basket.add(String(i), `약${i}`), 'added');
  assert.equal(basket.add('3', '약3'), 'duplicate');
  assert.equal(basket.add('10', '약10'), 'full');
  assert.equal(basket.load().items.length, 10);
});

test('AC-F4-04: 전체 지우기 후 바구니와 프로필이 모두 빈다', () => {
  basket.add('1', '가'); basket.setProfile({ age: 30, ageMonths: null, pregnant: 'yes' });
  basket.clearAll();
  const v = basket.load();
  assert.deepEqual(v.items, []);
  assert.deepEqual(v.profile, { age: null, ageMonths: null, pregnant: null });
});

test('AC-F4-05: 손상된 JSON은 초기화 안내와 함께 비운다', () => {
  localStorage.setItem('drug-helper:v1', '{깨진');
  assert.deepEqual(basket.load().items, []);
  assert.equal(basket.status.resetNotice, true);
  assert.equal(basket.add('1', '가'), 'added');
});

test('schemaVersion이 다르면 초기화한다', () => {
  localStorage.setItem('drug-helper:v1', JSON.stringify({ schemaVersion: 2, items: [] }));
  basket.load();
  assert.equal(basket.status.resetNotice, true);
});

test('저장소를 못 쓰면 메모리에만 보관한다', () => {
  globalThis.localStorage = new BrokenStorage();
  assert.equal(basket.add('1', '가'), 'added');
  assert.equal(basket.status.persistent, false);
  assert.equal(basket.has('1'), true);
});

test('F6 입력 검사: 나이·개월 범위, 빈 칸은 입력 안 함', () => {
  const v = (age, ageMonths = '', pregnant = '') => basket.validateProfile({ age, ageMonths, pregnant });
  assert.deepEqual(v('30', '', 'yes'), { ok: true, value: { age: 30, ageMonths: null, pregnant: 'yes' } });
  assert.deepEqual(v('0', '5'), { ok: true, value: { age: 0, ageMonths: 5, pregnant: null } });
  assert.deepEqual(v('3', '5').value.ageMonths, null); // 1세 이상이면 개월은 버린다
  assert.deepEqual(v(''), { ok: true, value: { age: null, ageMonths: null, pregnant: null } });
  assert.equal(v('121').error, 'age');
  assert.equal(v('-1').error, 'age');
  assert.equal(v('1.5').error, 'age');
  assert.equal(v('0', '12').error, 'months');
});

test('프로필 저장·지우기', () => {
  basket.setProfile({ age: 70, ageMonths: null, pregnant: 'no' });
  assert.equal(basket.profile().age, 70);
  basket.clearProfile();
  assert.equal(basket.profile().age, null);
});
