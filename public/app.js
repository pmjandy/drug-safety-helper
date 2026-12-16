// 우리 집 약 안전 도우미 — F1 이름 검색, F2 모양 검색, F3 상세, F4 바구니(F5·F11·F6·F7 검사), 내 정보, F8·F9 근처 약국·상비약, 공통(F10)
// 원문은 모두 textContent 로만 넣는다(innerHTML 금지, PRD 4.3).
import { S } from './lib/strings.js';
import { buildNameIndex, searchByName, FLAG } from './lib/search.js';
import { buildShapeIndex, searchByShape, hasCondition, ETC } from './lib/shape.js';
import * as basket from './lib/basket.js';
import { analyze, recallFor } from './lib/safety.js';
import { pharmacyStatus, seoulNow, STATUS, fmtDistance, regionsNear, nearest, RADII, telHref, kakaoMap, naverMap, HOLIDAYS_UNTIL } from './lib/nearby.js';

const PAGE = 20;
const STALE_DAYS = 45;
const NEDRUG = 'https://nedrug.mfds.go.kr';
const app = document.getElementById('app');

// ---------- DOM 도우미 ----------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const link = (href, attrs, ...kids) => h('a', { href, 'data-link': true, ...attrs }, ...kids);

// ---------- 데이터 ----------
const cache = new Map();
async function getJson(path) {
  if (!cache.has(path)) {
    cache.set(path, fetch(path).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch((e) => { cache.delete(path); throw e; }));
  }
  return cache.get(path);
}
let nameIdx, nameBySeq, shapeIdx;
async function getNameIndex() {
  if (!nameIdx) {
    nameIdx = buildNameIndex(await getJson('/data/search.json'));
    nameBySeq = new Map(nameIdx.map((it) => [it.seq, it]));
  }
  return nameIdx;
}
async function getShapeIndex() {
  if (!shapeIdx) { await getNameIndex(); shapeIdx = buildShapeIndex(await getJson('/data/shape.json'), (s) => nameBySeq.get(s)); }
  return shapeIdx;
}
const bucketOf = (seq) => String(Number(seq) % 1000).padStart(3, '0');
async function getDrug(seq) { return (await getJson(`/data/drug/${bucketOf(seq)}.json`))[seq] ?? null; }
const getMeta = () => getJson('/data/meta.json');
const getContra = () => getJson('/data/contra.json');
const getRecallNoSeq = () => getJson('/data/recall_noseq.json');
const collectedAt = (meta, id) => meta?.datasets.find((x) => x.id === id)?.collectedAt ?? '';

// ---------- 공통 화면 요소 ----------
function loading() { return h('p', { class: 'status', role: 'status' }, S.loading); }
function loadError(retry) {
  return h('div', { class: 'notice error', role: 'alert' }, h('p', {}, S.loadError), h('button', { type: 'button', class: 'btn', onclick: retry }, S.retry));
}

function card(it) {
  const photo = it.img
    ? h('img', { src: it.img, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.replaceWith(noPhoto()) })
    : noPhoto();
  const kind = it.flags & FLAG.OTC ? S.card.otc : S.card.etc;
  return h('li', {}, link(`/drug/${it.seq}`, { class: 'card' },
    h('div', { class: 'thumb' }, photo),
    h('div', { class: 'card-body' },
      h('strong', { class: 'card-name' }, it.name),
      h('span', { class: 'card-sub' }, it.entp),
      h('span', { class: 'tags' }, h('span', { class: 'tag' }, kind), !(it.flags & FLAG.PERMITTED) ? h('span', { class: 'tag muted' }, S.card.old) : null))));
}
const noPhoto = () => h('span', { class: 'no-photo' }, S.card.noPhoto);

// 결과 목록 + 20개씩 더보기
function resultList(items) {
  const ul = h('ul', { class: 'cards' });
  const more = h('button', { type: 'button', class: 'btn secondary more' }, S.card.more);
  let shown = 0;
  const step = () => {
    for (const it of items.slice(shown, shown + PAGE)) ul.append(card(it));
    shown = Math.min(items.length, shown + PAGE);
    more.hidden = shown >= items.length;
  };
  more.addEventListener('click', step);
  step();
  return h('div', {}, ul, more);
}

function tabs(active) {
  return h('nav', { class: 'tabs', 'aria-label': '찾는 방법' },
    link('/search', { class: active === 'name' ? 'active' : '', 'aria-current': active === 'name' ? 'page' : null }, S.nav.name),
    link('/shape', { class: active === 'shape' ? 'active' : '', 'aria-current': active === 'shape' ? 'page' : null }, S.nav.shape));
}

// ---------- F1 이름 검색 ----------
function viewName(params) {
  const q0 = params.get('q') ?? '';
  const input = h('input', { id: 'q', type: 'search', value: q0, placeholder: S.name.placeholder, autocomplete: 'off', enterkeyhint: 'search', 'aria-describedby': 'q-hint' });
  const out = h('div', { 'aria-live': 'polite' });
  let timer;
  const run = async () => {
    const q = input.value;
    syncTips();
    history.replaceState(null, '', q ? `/search?q=${encodeURIComponent(q)}` : '/search');
    if (!q.trim()) { out.replaceChildren(); return; }
    out.replaceChildren(loading());
    try {
      const idx = await getNameIndex();
      if (input.value !== q) return;
      const items = searchByName(idx, q);
      if (!items.length) {
        const tooShort = /^[ㄱ-ㅎ]$/.test(q.trim());
        out.replaceChildren(h('p', { class: 'status' }, tooShort ? S.name.hint : S.name.empty));
        return;
      }
      out.replaceChildren(h('p', { class: 'status' }, S.name.count(items.length)), resultList(items));
    } catch { out.replaceChildren(loadError(run)); }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 200); });
  const syncTips = () => { tips.hidden = !!input.value.trim(); };
  const tips = h('aside', { class: 'tips', 'aria-labelledby': 'tips-title' },
    h('h2', { id: 'tips-title' }, S.name.tryTitle),
    h('div', { class: 'tip-chips' }, S.name.examples.map((w) => h('button', { type: 'button', class: 'tip', onclick: () => { input.value = w; clearTimeout(timer); run(); input.focus(); } }, w))));
  input.addEventListener('input', () => syncTips());
  const form = h('form', { role: 'search', onsubmit: (e) => { e.preventDefault(); clearTimeout(timer); run(); } },
    h('label', { for: 'q' }, S.name.label),
    h('div', { class: 'search-box' }, input, h('button', { type: 'submit', class: 'search-go', 'aria-label': S.name.submit }, h('span', { class: 'ico ico-search', 'aria-hidden': 'true' }))),
    h('p', { id: 'q-hint', class: 'hint with-ico' }, h('span', { class: 'ico ico-info', 'aria-hidden': 'true' }), S.name.hint));
  if (q0) run(); else getNameIndex().catch(() => {});
  setTimeout(() => input.focus(), 0);
  syncTips();
  return [tabs('name'), h('h1', { class: 'with-ico' }, h('span', { class: 'ico ico-search', 'aria-hidden': 'true' }), S.name.title), form, tips, out];
}

// ---------- 첫 화면: 기능 고르기 ----------
function viewHome() {
  return Object.assign([
    h('section', { class: 'hero' },
      h('div', { class: 'hero-art', 'aria-hidden': 'true' }),
      h('h1', {}, S.main.titleA, h('em', {}, S.main.titleB)),
      h('p', { class: 'pre' }, S.main.lead)),
    h('nav', { class: 'menu', 'aria-label': S.main.menuLabel },
      S.main.menu.map(([href, ico, label, sub]) => link(href, { class: 'menu-card' },
        h('span', { class: `ico ico-${ico}`, 'aria-hidden': 'true' }),
        h('span', { class: 'menu-text' }, h('strong', {}, label), h('small', {}, sub))))),
    h('a', { class: 'menu-card sos', href: 'tel:119' },
      h('span', { class: 'ico ico-phone', 'aria-hidden': 'true' }),
      h('span', { class: 'menu-text' }, h('strong', {}, S.emergency), h('small', {}, S.main.sos))),
  ], { isHome: true });
}

// ---------- F2 모양 검색 ----------
function chips(name, legend, values, selected) {
  return h('fieldset', { class: 'chips' }, h('legend', {}, legend),
    ...values.map((v) => h('label', { class: 'chip' },
      h('input', { type: 'checkbox', name, value: v, checked: selected.includes(v) }), h('span', {}, v))));
}

function viewShape(params) {
  const wrap = h('div', {}, loading());
  const out = h('div', { 'aria-live': 'polite' });
  const render = async () => {
    let idx;
    try { idx = await getShapeIndex(); } catch { wrap.replaceChildren(loadError(render)); return; }
    const sel = {
      shapes: params.getAll('shape'), colors: params.getAll('color'), forms: params.getAll('form'),
      mark: params.get('mark') ?? '', line: params.get('line') ?? '',
    };
    const withEtc = (g) => (g.rare.size ? [...g.main, ETC] : g.main);
    const submit = h('button', { type: 'submit', class: 'btn' }, S.shape.submit);
    const needOne = h('p', { class: 'hint', id: 'need-one' }, S.shape.needOne);
    const form = h('form', { class: 'shape-form', 'aria-describedby': 'need-one' },
      chips('shape', S.shape.shape, withEtc(idx.options.shape), sel.shapes),
      chips('color', S.shape.color, withEtc(idx.options.color), sel.colors),
      h('div', { class: 'field' }, h('label', { for: 'mark' }, S.shape.mark),
        h('input', { id: 'mark', name: 'mark', value: sel.mark, autocomplete: 'off', 'aria-describedby': 'mark-hint' }),
        h('p', { id: 'mark-hint', class: 'hint' }, S.shape.markHint)),
      h('div', { class: 'field' }, h('label', { for: 'line' }, S.shape.line),
        h('select', { id: 'line', name: 'line' }, ...S.shape.lineOptions.map(([v, t]) => h('option', { value: v, selected: v === sel.line }, t)))),
      chips('form', S.shape.form, withEtc(idx.options.form), sel.forms),
      h('div', { class: 'actions' }, submit, link('/shape', { class: 'btn secondary' }, S.shape.reset)), needOne);
    const read = () => {
      const fd = new FormData(form);
      return { shapes: fd.getAll('shape'), colors: fd.getAll('color'), forms: fd.getAll('form'), mark: String(fd.get('mark') ?? ''), line: String(fd.get('line') ?? '') };
    };
    const sync = () => { const ok = hasCondition(read()); submit.disabled = !ok; needOne.hidden = ok; };
    form.addEventListener('input', sync); form.addEventListener('change', sync); sync();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = read(); if (!hasCondition(q)) return;
      const p = new URLSearchParams();
      q.shapes.forEach((v) => p.append('shape', v)); q.colors.forEach((v) => p.append('color', v)); q.forms.forEach((v) => p.append('form', v));
      if (q.mark.trim()) p.set('mark', q.mark.trim()); if (q.line) p.set('line', q.line);
      history.replaceState(null, '', `/shape?${p}`);
      show(q);
    });
    const show = (q) => {
      const r = searchByShape(idx, q);
      if (!r.total) { out.replaceChildren(h('p', { class: 'status' }, S.shape.empty)); return; }
      out.replaceChildren(h('p', { class: 'status' }, r.capped ? S.shape.capped(r.total) : S.shape.count(r.total)), resultList(r.items));
      out.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    wrap.replaceChildren(form);
    if (hasCondition(sel)) show(sel);
  };
  render();
  return [tabs('shape'), h('h1', {}, S.shape.title), h('p', { class: 'notice info' }, S.shape.notice), wrap, out];
}

// ---------- F3 상세 ----------
const fmtDate = (d) => (d && d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d || '');

const recallNone = (base) => h('p', { class: 'notice subtle' }, S.recall.none(base), ' ', h('a', { href: NEDRUG, target: '_blank', rel: 'noopener' }, S.recall.link));

// 회수 행 목록: 5년 이내는 펼치고, 그 전은 "과거 회수 이력"으로 접는다 (PRD 4.8)
function recallRows(rows, base) {
  const cutoff = base ? `${Number(base.slice(0, 4)) - 5}${base.slice(5, 7)}${base.slice(8, 10)}` : '';
  const recent = rows.filter((r) => !cutoff || r.d >= cutoff);
  const past = rows.filter((r) => cutoff && r.d < cutoff);
  const item = (r) => h('li', {}, h('strong', {}, fmtDate(r.d)), ` · ${r.f ? S.recall.forced : S.recall.voluntary}`,
    r.kind === 'similar' ? h('span', { class: 'tag muted' }, `${S.recallList.similar}: ${r.p} (${r.e})`) : null,
    r.r ? h('div', {}, r.r) : null);
  return [recent.length ? h('ul', {}, recent.map(item)) : null,
    past.length ? h('details', {}, h('summary', {}, S.recall.past(past.length)), h('ul', {}, past.map(item))) : null];
}

function recallBlock(rows, base) {
  if (!rows.length) return recallNone(base);
  return h('section', { class: 'notice warn', role: 'alert', 'aria-labelledby': 'recall-title' },
    h('h2', { id: 'recall-title' }, h('span', { 'aria-hidden': 'true' }, '⚠ '), S.recall.title),
    ...recallRows(rows, base),
    h('p', {}, S.recall.caution));
}

function durBlock(d, contra, durDate) {
  if (!d.dur) return null;
  const badges = Object.entries(S.detail.badges).filter(([k]) => d.dur[k]?.length).map(([k, label]) => h('li', { class: 'badge' }, label));
  const codes = new Set(d.dur.codes);
  const partners = new Map();
  // 복합 규칙은 이 약이 필요한 성분을 모두 가질 때만 상대 성분을 보여 준다.
  for (const [a, b, , na = [], nb = []] of contra.pairs) {
    if (codes.has(a) && !codes.has(b) && na.every((k) => codes.has(k))) partners.set(b, [b, ...nb].map((k) => contra.names[k] ?? k).join('+'));
    else if (codes.has(b) && !codes.has(a) && nb.every((k) => codes.has(k))) partners.set(a, [a, ...na].map((k) => contra.names[k] ?? k).join('+'));
  }
  const details = (key) => d.dur[key]?.length
    ? h('details', {}, h('summary', {}, S.detail.badges[key]), h('ul', {}, [...new Set(d.dur[key].map((x) => x.t).filter(Boolean))].map((t) => h('li', {}, t))))
    : null;
  if (!badges.length && !partners.size) return null;
  return h('section', { 'aria-labelledby': 'dur-title' }, h('h2', { id: 'dur-title' }, S.detail.durTitle),
    badges.length ? h('ul', { class: 'badges' }, badges) : null,
    ...['age', 'preg', 'elder', 'cap', 'period', 'split'].map(details),
    partners.size ? h('details', {}, h('summary', {}, S.detail.contra(partners.size)),
      h('ul', { class: 'cols' }, [...partners.values()].sort((x, y) => x.localeCompare(y, 'ko')).map((n) => h('li', {}, n)))) : null,
    h('p', { class: 'hint' }, S.detail.durLimit(durDate)));
}

function basketButton(d) {
  const btn = h('button', { type: 'button', class: 'btn' });
  const msg = h('p', { class: 'hint', role: 'status' });
  const paint = () => { const on = basket.has(d.s); btn.textContent = on ? S.detail.added : S.detail.add; btn.setAttribute('aria-pressed', String(on)); };
  btn.addEventListener('click', () => {
    if (basket.has(d.s)) basket.remove(d.s);
    else if (basket.add(d.s, d.n) === 'full') { msg.textContent = S.detail.full; return; }
    msg.textContent = basket.status.persistent ? '' : S.basket.notStored;
    paint(); updateBasketCount();
  });
  paint();
  return h('div', { class: 'actions' }, btn, msg);
}

function viewDrug(seq) {
  const wrap = h('div', {}, loading());
  const render = async () => {
    let d, meta, contra, noSeq;
    try { [d, meta, contra, noSeq] = await Promise.all([getDrug(seq), getMeta(), getContra(), getRecallNoSeq()]); }
    catch { wrap.replaceChildren(loadError(render)); return; }
    if (!d) { wrap.replaceChildren(h('p', { class: 'notice subtle' }, S.detail.notFound), link('/search', { class: 'btn secondary' }, S.nav.name)); return; }
    document.title = `${d.n} · ${S.appName}`;
    const F = S.detail.fields;
    const sh = d.shape;
    const shapeTable = sh ? h('section', { 'aria-labelledby': 'shape-title' }, h('h2', { id: 'shape-title' }, S.detail.shapeInfo),
      h('dl', { class: 'facts' },
        ...[[F.chart, sh.chart], [F.shape, sh.shape], [F.color, sh.color.filter(Boolean).join(' / ')],
          [F.print, [sh.print[0] && `${S.detail.front} ${sh.print[0]}`, sh.print[1] && `${S.detail.back} ${sh.print[1]}`].filter(Boolean).join(', ')],
          [F.line, sh.line.filter(Boolean).join(' / ')], [F.form, sh.form], [F.size, sh.size.filter(Boolean).join(' × ')]]
          .filter(([, v]) => v).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))) : null;
    const info = d.info
      ? h('section', { 'aria-labelledby': 'info-title' }, h('h2', { id: 'info-title', class: 'sr-only' }, S.detail.source),
        h('p', { class: 'hint' }, S.detail.source),
        ...Object.entries(S.detail.sections).filter(([k]) => d.info[k]).map(([k, label]) => h('div', { class: 'text-block' }, h('h3', {}, label), h('p', { class: 'pre' }, d.info[k]))),
        d.info.updateDe ? h('p', { class: 'hint' }, S.detail.updated(d.info.updateDe)) : null)
      : h('p', { class: 'notice subtle' }, S.detail.noSummary);
    const photo = d.img ? h('img', { src: d.img, alt: `${d.n} 사진`, onerror: (e) => e.target.replaceWith(noPhoto()) }) : noPhoto();
    wrap.replaceChildren(...[
      recallBlock(recallFor(d, noSeq), collectedAt(meta, 'D4')),
      h('header', { class: 'drug-head' },
        h('div', { class: 'drug-photo' }, photo),
        h('div', {}, h('h1', {}, d.n), h('p', { class: 'card-sub' }, d.e),
          h('span', { class: 'tags' }, h('span', { class: 'tag' }, /일반/.test(d.k) ? S.card.otc : S.card.etc)))),
      !d.cur ? h('p', { class: 'notice subtle' }, S.detail.old) : null,
      basketButton(d),
      d.ingr.length ? h('p', {}, h('strong', {}, `${S.detail.ingr} `), d.ingr.map((i) => i.n).join(', ')) : null,
      durBlock(d, contra, collectedAt(meta, 'D2b')),
      shapeTable,
      info,
    ].filter(Boolean));
  };
  render();
  return [wrap];
}

// ---------- F4 바구니 + F5·F11·F6·F7 검사 ----------
const names = (list) => list.map((x) => x.name).join(', ');
const reasonList = (reasons) => (reasons.length
  ? h('ul', { class: 'raw' }, reasons.map((t) => h('li', {}, t)))
  : h('p', { class: 'hint' }, S.check.noReason));

function section(id, title, ...kids) {
  return h('section', { class: 'check', 'aria-labelledby': id }, h('h2', { id }, title), ...kids);
}
function sub(title, count, ...kids) {
  return h('div', { class: 'check-group' }, h('h3', {}, `${title} ${count}건`), ...(count ? kids : [h('p', { class: 'status' }, S.check.none)]));
}

// F5·F11 결과: 병용금기 > 같은 성분 > 효능군중복 순서
function checkSection(r, durDate) {
  if (!r.enough) return section('check-title', S.check.title, h('p', { class: 'status' }, S.check.needTwo));
  const contraCards = r.contra.map((c) => h('article', { class: 'result danger' },
    h('p', { class: 'result-label' }, S.check.contraLabel),
    h('h4', {}, c.drugs.map((x) => x.name).join(' + ')),
    ...c.pairs.map((p) => h('div', {}, h('p', {}, h('strong', {}, `${S.check.ingr}: `), `${p.a} + ${p.b}`),
      h('p', { class: 'hint' }, S.check.reason), reasonList(p.reasons)))));
  const sameCards = r.same.map((g) => h('article', { class: 'result warn' },
    h('p', { class: 'result-label' }, S.check.same),
    h('h4', {}, S.check.sameCard(g.name)),
    h('ul', {}, g.drugs.map((x) => h('li', {}, x.name)))));
  const efcyCards = r.efcy.map((g) => h('article', { class: 'result warn' },
    h('p', { class: 'result-label' }, S.check.efcy),
    h('h4', {}, S.check.efcyCard(g.group)),
    g.series.length ? h('p', { class: 'hint' }, `${S.check.series}: ${g.series.join(', ')}`) : null,
    h('ul', {}, g.drugs.map((x) => h('li', {}, x.name)))));
  const zero = !r.counts.contra && !r.counts.same && !r.counts.efcy;
  const closing = zero
    ? h('p', { class: 'notice subtle' }, r.unchecked.length ? S.check.partial(names(r.unchecked)) : S.check.allClear)
    : r.unchecked.length ? h('p', { class: 'notice subtle' }, S.check.unchecked(names(r.unchecked))) : null;
  return section('check-title', S.check.title,
    sub(S.check.contra, r.counts.contra, ...contraCards),
    sub(S.check.same, r.counts.same, ...sameCards),
    sub(S.check.efcy, r.counts.efcy, ...efcyCards),
    closing,
    h('p', { class: 'hint' }, S.check.note),
    h('aside', { class: 'notice subtle limit', 'aria-label': S.check.limitTitle },
      h('p', {}, h('strong', {}, S.check.limitTitle)), h('p', {}, S.check.limit(durDate))));
}

// F6 결과
function cautionSection(r, profile) {
  const summary = S.profile.summary(profile);
  const head = h('p', {}, summary ? S.caution.profile(summary) : S.caution.noProfile, ' ', link('/profile', {}, S.caution.edit));
  const raw = (list, withRemark) => h('ul', { class: 'raw' }, list.map((x) => h('li', {},
    x.n ? h('strong', {}, `${x.n}: `) : null, x.t || S.caution.noText, withRemark && x.m ? h('span', { class: 'hint' }, ` (${x.m})`) : null)));
  const cards = r.caution.map((c) => h('article', { class: 'result warn' },
    h('h4', {}, c.drug.name),
    c.age.length ? h('div', {}, h('p', { class: 'result-label' }, S.caution.age), raw(c.age)) : null,
    c.ageCheck.length ? h('div', {}, h('p', { class: 'result-label' }, S.caution.ageCheck), raw(c.ageCheck)) : null,
    c.elder.length ? h('div', {}, h('p', { class: 'result-label' }, S.caution.elder), raw(c.elder)) : null,
    c.preg.length ? h('div', {}, h('p', { class: 'result-label' }, S.caution.preg), raw(c.preg, true)) : null));
  return section('caution-title', S.caution.title, head,
    r.ageMissing ? h('p', { class: 'notice subtle' }, S.caution.ageMissing) : null,
    ...cards,
    !cards.length ? h('p', { class: 'status' }, S.caution.none) : null,
    r.pregUnknown.length ? h('details', {}, h('summary', {}, S.caution.pregUnknown(r.pregUnknown.length)),
      ...r.pregUnknown.map((x) => h('div', {}, h('h4', {}, x.name), raw(x.rec.dur.preg, true)))) : null);
}

// F7 결과
function recallSection(r, base) {
  if (!r.recall.length) return section('recall-list-title', S.recallList.title, recallNone(base));
  return section('recall-list-title', S.recallList.title,
    ...r.recall.map((x) => h('article', { class: 'result danger', role: 'alert' },
      h('p', { class: 'result-label' }, h('span', { 'aria-hidden': 'true' }, '⚠ '), S.recall.title),
      h('h4', {}, link(`/drug/${x.drug.itemSeq}`, {}, x.drug.name)),
      ...recallRows(x.rows, base))),
    h('p', { class: 'hint' }, S.recall.caution));
}

function viewBasket() {
  const wrap = h('div', {}, loading());
  const render = async () => {
    const v = basket.load();
    const notes = [];
    if (basket.status.resetNotice) { notes.push(h('p', { class: 'notice warn', role: 'alert' }, S.basket.reset)); basket.status.resetNotice = false; }
    if (!basket.status.persistent) notes.push(h('p', { class: 'notice warn' }, S.basket.notStored));
    if (!v.items.length) {
      wrap.replaceChildren(...notes, h('p', { class: 'status' }, S.basket.empty), link('/search', { class: 'btn' }, S.basket.search));
      return;
    }
    let meta, contra, noSeq, recs;
    try {
      [meta, contra, noSeq, recs] = await Promise.all([getMeta(), getContra(), getRecallNoSeq(), Promise.all(v.items.map((x) => getDrug(x.itemSeq)))]);
    } catch { wrap.replaceChildren(...notes, loadError(render)); return; }
    const drugs = v.items.map((x, i) => ({ itemSeq: x.itemSeq, name: recs[i]?.n || x.name, rec: recs[i] }));
    const r = analyze(drugs, contra, v.profile, noSeq);
    const base = collectedAt(meta, 'D1');
    const list = h('ul', { class: 'basket' }, drugs.map((x) => h('li', {},
      x.rec ? link(`/drug/${x.itemSeq}`, {}, x.name) : h('span', {}, x.name, ' ', h('span', { class: 'tag muted' }, S.basket.gone(base))),
      h('button', { type: 'button', class: 'btn secondary small', 'aria-label': `${x.name} ${S.basket.remove}`, onclick: () => { basket.remove(x.itemSeq); updateBasketCount(); render(); } }, S.basket.remove))));
    wrap.replaceChildren(...[
      ...notes,
      h('p', { class: 'summary', role: 'status' }, h('span', { class: 'sr-only' }, `${S.basket.summaryLabel}: `), S.basket.summary(r.counts)),
      h('h2', {}, S.basket.listTitle(drugs.length)),
      list,
      r.gone.length ? h('p', { class: 'hint' }, S.basket.goneNote) : null,
      h('div', { class: 'actions' }, link('/search', { class: 'btn secondary' }, S.basket.search), link('/nearby', { class: 'btn secondary' }, S.nav.nearby)),
      checkSection(r, collectedAt(meta, 'D2b')),
      cautionSection(r, v.profile),
      recallSection(r, collectedAt(meta, 'D4')),
      h('button', { type: 'button', class: 'btn secondary', onclick: () => { if (confirm(S.basket.confirmClear)) { basket.clearAll(); updateBasketCount(); render(); } } }, S.basket.clear)].filter(Boolean));
  };
  render();
  return [h('h1', {}, S.basket.title), wrap];
}

// ---------- F8 근처 약국 · F9 상비약 파는 곳 ----------
// 위치는 거리 계산에만 쓰고 저장·전송하지 않는다(주소창에도 넣지 않는다). 지역 선택만 주소창에 남긴다.
const STORE_GUIDE = 'https://nedrug.mfds.go.kr/PPOAE00';
function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('unsupported')); return; }
    const timer = setTimeout(() => reject(new Error('timeout')), 10000);
    navigator.geolocation.getCurrentPosition(
      (p) => { clearTimeout(timer); resolve([p.coords.latitude, p.coords.longitude]); },
      (e) => { clearTimeout(timer); reject(e); },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  });
}
function placeItem(row, type, km, now) {
  const [name, addr, tel, lat, lon, times] = row;
  const st = type === 'store' ? 'none' : pharmacyStatus(times, now);
  const telLink = telHref(tel);
  return h('li', { class: 'place' },
    h('h3', {}, name),
    h('p', { class: 'place-meta' },
      km != null ? h('span', { class: 'dist' }, fmtDistance(km)) : null,
      h('span', { class: `state state-${st}` }, STATUS[st])),
    h('p', { class: 'hint' }, addr),
    h('div', { class: 'place-actions' },
      telLink ? h('a', { class: 'btn small', href: telLink, 'aria-label': `${name} ${S.nearby.tel} ${tel}` }, `${S.nearby.tel} ${tel}`) : h('span', { class: 'hint' }, S.nearby.noTel),
      h('a', { class: 'btn secondary small', href: kakaoMap(name, lat, lon), target: '_blank', rel: 'noopener', 'aria-label': `${name} ${S.nearby.kakao}` }, S.nearby.kakao),
      h('a', { class: 'btn secondary small', href: naverMap(name, addr), target: '_blank', rel: 'noopener', 'aria-label': `${name} ${S.nearby.naver}` }, S.nearby.naver)));
}
function viewNearby(params) {
  const type = params.get('type') === 'store' ? 'store' : 'pharmacy';
  const base = `/data/${type}`;
  const out = h('div', { 'aria-live': 'polite' });
  const msg = h('div', {});
  const sido = h('select', { id: 'sido', name: 'sido' });
  const sgg = h('select', { id: 'sgg', name: 'sgg', disabled: true });
  const qs = (region) => { const p = new URLSearchParams(); if (type === 'store') p.set('type', 'store'); if (region) p.set('region', region); const s = p.toString(); return `/nearby${s ? `?${s}` : ''}`; };
  const tab = (t, label) => link(t === 'store' ? '/nearby?type=store' : '/nearby', { class: type === t ? 'active' : '', 'aria-current': type === t ? 'page' : null }, label);

  let index = [];
  const fillSgg = (sd, selected) => {
    const list = index.filter((r) => r.sido === sd).sort((a, b) => a.sgg.localeCompare(b.sgg, 'ko'));
    sgg.replaceChildren(h('option', { value: '' }, S.nearby.choose), ...list.map((r) => h('option', { value: r.id, selected: r.id === selected }, r.sgg)));
    sgg.disabled = !list.length;
  };
  const showRegion = async (id) => {
    const rg = index.find((r) => r.id === id); if (!rg) return;
    history.replaceState(null, '', qs(id));
    out.replaceChildren(loading());
    let rows;
    try { rows = await getJson(`${base}/${id}.json`); } catch { out.replaceChildren(loadError(() => showRegion(id))); return; }
    const sorted = [...rows].sort((a, b) => a[0].localeCompare(b[0], 'ko'));
    const now = seoulNow();
    const ul = h('ul', { class: 'places' });
    const more = h('button', { type: 'button', class: 'btn secondary' });
    let shown = 0;
    const step = () => {
      ul.append(...sorted.slice(shown, shown + PAGE).map((row) => placeItem(row, type, null, now)));
      shown = Math.min(sorted.length, shown + PAGE);
      more.hidden = shown >= sorted.length; more.textContent = S.nearby.more(sorted.length - shown);
    };
    more.addEventListener('click', step);
    step();
    out.replaceChildren(h('h2', {}, `${rg.sido} ${rg.sgg}`), h('p', { class: 'status' }, sorted.length ? S.nearby.regionCount(sorted.length) : S.nearby.regionEmpty), ul, more);
  };
  sido.addEventListener('change', () => { fillSgg(sido.value); out.replaceChildren(); });
  sgg.addEventListener('change', () => { if (sgg.value) showRegion(sgg.value); });

  const fallback = () => {
    msg.replaceChildren(h('p', { class: 'notice warn', role: 'alert' }, S.nearby.noLocation));
    out.replaceChildren();
    sido.focus();
  };
  const locate = async () => {
    msg.replaceChildren(h('p', { class: 'status', role: 'status' }, S.nearby.locating));
    let pos;
    try { pos = await getPosition(); } catch { fallback(); return; }
    msg.replaceChildren();
    out.replaceChildren(loading());
    try {
      const [lat, lon] = pos;
      const files = regionsNear(index, lat, lon, RADII.at(-1));
      const rows = (await Promise.all(files.map((r) => getJson(`${base}/${r.id}.json`)))).flat();
      const res = nearest(rows, lat, lon);
      if (!res.items.length) { out.replaceChildren(h('p', { class: 'status' }, S.nearby.nothing)); return; }
      const now = seoulNow();
      out.replaceChildren(...[
        res.expanded ? h('p', { class: 'notice info' }, S.nearby.expanded) : null,
        h('p', { class: 'status' }, S.nearby.found(res.items.length, res.radius)),
        h('ul', { class: 'places' }, res.items.map((x) => placeItem(x.row, type, x.km, now)))].filter(Boolean));
    } catch { out.replaceChildren(loadError(locate)); }
  };

  const wrap = h('div', {}, loading());
  (async () => {
    let meta;
    try { [index, meta] = await Promise.all([getJson(`${base}/index.json`), getMeta().catch(() => null)]); } catch { wrap.replaceChildren(loadError(() => route())); return; }
    const sidos = [...new Set(index.map((r) => r.sido))].sort((a, b) => a.localeCompare(b, 'ko'));
    const want = index.find((r) => r.id === params.get('region'));
    sido.replaceChildren(h('option', { value: '' }, S.nearby.choose), ...sidos.map((s) => h('option', { value: s, selected: want?.sido === s }, s)));
    if (want) fillSgg(want.sido, want.id); else fillSgg('');
    const d = collectedAt(meta, type === 'store' ? 'D6' : 'D5');
    wrap.replaceChildren(...[
      type === 'store'
        ? h('div', { class: 'notice info' }, h('p', {}, S.nearby.storeNote, ' ', h('a', { href: STORE_GUIDE, target: '_blank', rel: 'noopener' }, S.nearby.storeLink)), h('p', {}, S.nearby.storeHours))
        : h('p', { class: 'notice info' }, S.nearby.hoursNote, ' ', S.nearby.holidayNote(HOLIDAYS_UNTIL)),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: locate }, S.nearby.useLocation)),
      h('p', { class: 'hint' }, S.nearby.locationPrivacy),
      msg,
      h('fieldset', { class: 'region' }, h('legend', {}, S.nearby.pickRegion),
        h('div', { class: 'field' }, h('label', { for: 'sido' }, S.nearby.sido), sido),
        h('div', { class: 'field' }, h('label', { for: 'sgg' }, S.nearby.sgg), sgg)),
      d ? h('p', { class: 'hint' }, S.nearby.base(d)) : null,
      out].filter(Boolean));
    if (want) showRegion(want.id);
  })();
  return [h('nav', { class: 'tabs', 'aria-label': '찾을 곳' }, tab('pharmacy', S.nearby.tabPharmacy), tab('store', S.nearby.tabStore)), h('h1', {}, S.nearby.title), wrap];
}

// ---------- 내 정보 (F6 입력) ----------
function viewProfile() {
  const p = basket.profile();
  const msg = h('p', { class: 'hint', role: 'status', id: 'profile-msg' });
  const age = h('input', { id: 'age', name: 'age', inputmode: 'numeric', autocomplete: 'off', value: p.age ?? '', 'aria-describedby': 'age-hint profile-msg' });
  const months = h('input', { id: 'months', name: 'months', inputmode: 'numeric', autocomplete: 'off', value: p.ageMonths ?? '', 'aria-describedby': 'months-hint profile-msg' });
  const monthsField = h('div', { class: 'field' }, h('label', { for: 'months' }, S.profile.months), months, h('p', { id: 'months-hint', class: 'hint' }, S.profile.monthsHint));
  const syncMonths = () => { monthsField.hidden = age.value.trim() !== '0'; };
  age.addEventListener('input', syncMonths); syncMonths();
  const radio = (value, label) => h('label', { class: 'chip' },
    h('input', { type: 'radio', name: 'pregnant', value, checked: (p.pregnant ?? '') === value }), h('span', {}, label));
  const form = h('form', { class: 'profile-form', novalidate: true },
    h('div', { class: 'field' }, h('label', { for: 'age' }, S.profile.age), age, h('p', { id: 'age-hint', class: 'hint' }, S.profile.ageHint)),
    monthsField,
    h('fieldset', { class: 'chips' }, h('legend', {}, S.profile.preg), radio('yes', S.profile.yes), radio('no', S.profile.no), radio('', S.profile.unset)),
    h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn' }, S.profile.save),
      h('button', { type: 'button', class: 'btn secondary', onclick: () => {
        basket.clearProfile(); age.value = ''; months.value = ''; syncMonths();
        form.querySelector('input[name=pregnant][value=""]').checked = true; msg.textContent = S.profile.cleared;
      } }, S.profile.clear)),
    msg);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const r = basket.validateProfile({ age: fd.get('age'), ageMonths: fd.get('months'), pregnant: fd.get('pregnant') });
    if (!r.ok) {
      msg.textContent = r.error === 'age' ? S.profile.ageError : S.profile.monthsError;
      (r.error === 'age' ? age : months).setAttribute('aria-invalid', 'true');
      return;
    }
    age.removeAttribute('aria-invalid'); months.removeAttribute('aria-invalid');
    basket.setProfile(r.value);
    msg.textContent = basket.status.persistent ? S.profile.saved : `${S.profile.saved} ${S.basket.notStored}`;
  });
  return [h('h1', {}, S.profile.title), h('p', {}, S.profile.intro), h('p', { class: 'notice info' }, S.profile.local), form,
    link('/basket', { class: 'btn secondary' }, S.profile.back)];
}

// ---------- 머리말·꼬리말·안내 띠 (F10) ----------
function updateBasketCount() {
  const el = document.getElementById('basket-count');
  if (el) { const n = basket.load().items.length; el.textContent = n ? String(n) : ''; el.hidden = !n; }
}

const VISIT_KEY = 'drug-helper:visits';
const DISMISS_KEY = 'drug-helper:disclaimer-closed';
let visits = 1;
try { visits = Number(localStorage.getItem(VISIT_KEY) || 0) + 1; localStorage.setItem(VISIT_KEY, String(visits)); } catch { /* 저장소 사용 불가 */ }

function disclaimer(path) {
  const el = document.getElementById('disclaimer');
  const always = path.startsWith('/drug/') || path === '/basket' || path === '/profile';
  let closed = false;
  try { closed = localStorage.getItem(DISMISS_KEY) === '1'; } catch { /* 저장소 사용 불가 */ }
  el.replaceChildren(h('p', {}, S.disclaimer));
  el.hidden = closed && !always;
  if (visits > 1 && !always) {
    el.append(h('button', { type: 'button', class: 'close', 'aria-label': S.close, onclick: () => { el.hidden = true; try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* 무시 */ } } }, '×'));
  }
}

async function footer() {
  const el = document.getElementById('footer');
  try {
    const meta = await getMeta();
    const oldest = meta.datasets.map((x) => x.collectedAt).filter(Boolean).sort()[0];
    const days = oldest ? (Date.now() - Date.parse(oldest)) / 86400000 : 0;
    const stale = document.getElementById('stale');
    if (days > STALE_DAYS) { stale.textContent = S.footer.stale(oldest); stale.hidden = false; }
    el.replaceChildren(h('p', {}, S.footer.note),
      h('details', { class: 'sources' }, h('summary', {}, S.footer.summary(meta.datasets.length, oldest ?? '')),
        h('ul', {}, meta.datasets.map((x) => h('li', {}, `${x.org} · ${x.name} · ${x.collectedAt ?? ''}`)))));
  } catch { el.replaceChildren(h('p', {}, S.footer.note)); }
}

// ---------- 라우터 ----------
function route() {
  const url = new URL(location.href);
  const path = url.pathname;
  let view;
  document.title = S.appName;
  const m = path.match(/^\/drug\/(\d+)$/);
  if (m) view = viewDrug(m[1]);
  else if (path === '/shape') view = viewShape(url.searchParams);
  else if (path === '/basket') view = viewBasket();
  else if (path === '/profile') view = viewProfile();
  else if (path === '/nearby') view = viewNearby(url.searchParams);
  else if (path === '/search') view = viewName(url.searchParams);
  else view = viewHome();
  document.body.classList.toggle('home', !!view.isHome);
  for (const a of document.querySelectorAll('.site-nav a')) a.toggleAttribute('aria-current', a.getAttribute('href') === path);
  disclaimer(path);
  app.replaceChildren(...view);
  window.scrollTo(0, 0);
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  e.preventDefault();
  history.pushState(null, '', a.getAttribute('href'));
  route();
});
window.addEventListener('popstate', route);

document.getElementById('emergency').textContent = S.emergency;
updateBasketCount();
route();
footer();
