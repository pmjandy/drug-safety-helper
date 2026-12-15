#!/usr/bin/env node
// 공공데이터포털 API 전체 수집 스크립트 (PRD 7장)
//
// 사용법 (약안전도우미 폴더에서):
//   node scripts/collect.mjs --list            수집 대상 목록
//   node scripts/collect.mjs                   전체 수집 (이어받기)
//   node scripts/collect.mjs d2_usjnt d5       일부만 수집
//   node scripts/collect.mjs --max-pages 2     시험 수집 (대상마다 2페이지)
//   node scripts/collect.mjs --merge-only      받은 페이지를 합치기만
//
// - 인증키는 .env 에서 읽는다. 대상별 변수 → 없으면 DATA_GO_KR_KEY. 키는 출력하지 않는다.
// - 페이지마다 data/raw/pages/{대상}/p00001.json.gz 로 저장한다. 이미 받은 페이지는 건너뛴다(이어받기).
// - 일일 호출 한도에 걸리면 멈추고, 다음 날 같은 명령으로 이어서 받으면 된다.
// - 다 받은 대상은 data/raw/{대상}.json 으로 합치고, data/raw/_collect_meta.json 에 건수·수집일을 남긴다.
// - Node 18 이상, 외부 패키지 없음.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data', 'raw');
const PAGES = path.join(RAW, 'pages');
const MFDS = 'https://apis.data.go.kr/1471000';
const DUR = `${MFDS}/DURPrdlstInfoService03`;
const DUR_INGR = `${MFDS}/DURIrdntInfoService03`;

// 대상 목록: id, PRD 데이터 ID, 설명, 키 변수, 주소, 형식, 한 페이지 건수
const TARGETS = [
  { id: 'd1_easy_drug', ds: 'D1', name: 'e약은요', key: 'MFDS_DRUG_SUMMARY_KEY', url: `${MFDS}/DrbEasyDrugInfoService/getDrbEasyDrugList`, fmt: 'json', rows: 100 },
  { id: 'd2_item', ds: 'D2', name: 'DUR 품목정보', key: 'MFDS_DUR_KEY', url: `${DUR}/getDurPrdlstInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd2_usjnt', ds: 'D2', name: 'DUR 병용금기', key: 'MFDS_DUR_KEY', url: `${DUR}/getUsjntTabooInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd2_efcy_dplct', ds: 'D2', name: 'DUR 효능군중복', key: 'MFDS_DUR_KEY', url: `${DUR}/getEfcyDplctInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd2_age', ds: 'D2', name: 'DUR 특정연령대금기', key: 'MFDS_DUR_KEY', url: `${DUR}/getSpcifyAgrdeTabooInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd2_pregnancy', ds: 'D2', name: 'DUR 임부금기', key: 'MFDS_DUR_KEY', url: `${DUR}/getPwnmTabooInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd2_elderly', ds: 'D2', name: 'DUR 노인주의', key: 'MFDS_DUR_KEY', url: `${DUR}/getOdsnAtentInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd2_capacity', ds: 'D2', name: 'DUR 용량주의', key: 'MFDS_DUR_KEY', url: `${DUR}/getCpctyAtentInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd2_period', ds: 'D2', name: 'DUR 투여기간주의', key: 'MFDS_DUR_KEY', url: `${DUR}/getMdctnPdAtentInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd2_split', ds: 'D2', name: 'DUR 서방정분할주의', key: 'MFDS_DUR_KEY', url: `${DUR}/getSeobangjeongPartitnAtentInfoList03`, fmt: 'json', rows: 500 },
  // D2b: DUR 성분정보 (15056780, 제한 없음). 의약품안전나라 DUR 화면과 같은 성분 기준. 판정은 이것을 우선한다.
  { id: 'd2b_usjnt', ds: 'D2b', name: 'DUR 성분 병용금기', key: 'MFDS_DUR_INGR_KEY', url: `${DUR_INGR}/getUsjntTabooInfoList02`, fmt: 'json', rows: 500 },
  { id: 'd2b_age', ds: 'D2b', name: 'DUR 성분 특정연령대금기', key: 'MFDS_DUR_INGR_KEY', url: `${DUR_INGR}/getSpcifyAgrdeTabooInfoList02`, fmt: 'json', rows: 500 },
  { id: 'd2b_pregnancy', ds: 'D2b', name: 'DUR 성분 임부금기', key: 'MFDS_DUR_INGR_KEY', url: `${DUR_INGR}/getPwnmTabooInfoList02`, fmt: 'json', rows: 500 },
  { id: 'd2b_capacity', ds: 'D2b', name: 'DUR 성분 용량주의', key: 'MFDS_DUR_INGR_KEY', url: `${DUR_INGR}/getCpctyAtentInfoList02`, fmt: 'json', rows: 500 },
  { id: 'd2b_period', ds: 'D2b', name: 'DUR 성분 투여기간주의', key: 'MFDS_DUR_INGR_KEY', url: `${DUR_INGR}/getMdctnPdAtentInfoList02`, fmt: 'json', rows: 500 },
  { id: 'd2b_elderly', ds: 'D2b', name: 'DUR 성분 노인주의', key: 'MFDS_DUR_INGR_KEY', url: `${DUR_INGR}/getOdsnAtentInfoList02`, fmt: 'json', rows: 500 },
  { id: 'd2b_efcy_dplct', ds: 'D2b', name: 'DUR 성분 효능군중복', key: 'MFDS_DUR_INGR_KEY', url: `${DUR_INGR}/getEfcyDplctInfoList02`, fmt: 'json', rows: 500 },
  { id: 'd3_pill', ds: 'D3', name: '낱알식별', key: 'MFDS_PILL_ID_KEY', url: `${MFDS}/MdcinGrnIdntfcInfoService03/getMdcinGrnIdntfcInfoList03`, fmt: 'json', rows: 500 },
  { id: 'd4_recall', ds: 'D4', name: '회수·판매중지(의약품)', key: 'MFDS_RECALL_KEY', url: `${MFDS}/MdcinRtrvlSleStpgeInfoService05/getMdcinRtrvlSleStpgelList05`, fmt: 'json', rows: 500 },
  { id: 'd7_main_ingr', ds: 'D7', name: '제품 허가 주성분', key: 'MFDS_PRODUCT_PERMIT_KEY', url: `${MFDS}/DrugPrdtPrmsnInfoService08/getDrugPrdtMcpnDtlInq08`, fmt: 'json', rows: 500 },
  { id: 'd7_permit', ds: 'D7', name: '제품 허가 목록', key: 'MFDS_PRODUCT_PERMIT_KEY', url: `${MFDS}/DrugPrdtPrmsnInfoService08/getDrugPrdtPrmsnInq08`, fmt: 'json', rows: 500 },
  { id: 'd5_pharmacy', ds: 'D5', name: '전국 약국', key: 'NMC_PHARMACY_KEY', url: 'https://apis.data.go.kr/B552657/ErmctInsttInfoInqireService/getParmacyFullDown', fmt: 'xml', rows: 5000 },
];

// ---------- 인자 ----------
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const MAX_PAGES = Number(opt('--max-pages', Infinity));
const CONCURRENCY = Math.max(1, Number(opt('--concurrency', 3)));
const optValues = new Set([opt('--max-pages'), opt('--concurrency')].filter(Boolean));
const picked = argv.filter((a) => !a.startsWith('--') && !optValues.has(a));

if (flag('--list')) {
  for (const t of TARGETS) console.log(`${t.id.padEnd(15)} ${t.ds}  ${t.name}`);
  process.exit(0);
}
const unknown = picked.filter((p) => !TARGETS.some((t) => t.id === p));
if (unknown.length) { console.error(`모르는 대상: ${unknown.join(', ')} (--list 로 확인)`); process.exit(1); }
const targets = picked.length ? TARGETS.filter((t) => picked.includes(t.id)) : TARGETS;

// ---------- .env ----------
function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) { console.error('.env 파일이 없어요: ' + file); process.exit(1); }
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.includes('=') || line.trim().startsWith('#')) continue;
    const k = line.slice(0, line.indexOf('=')).trim();
    const v = line.slice(line.indexOf('=') + 1).split('#')[0].trim().replace(/^["']|["']$/g, '');
    if (v) env[k] = v;
  }
  return env;
}
const env = loadEnv();
const keyFor = (t) => env[t.key] || env.DATA_GO_KR_KEY;
const encKey = (k) => (k.includes('%') ? k : encodeURIComponent(k));
const mask = (s) => String(s).replace(/serviceKey=[^&\s"]+/g, 'serviceKey=***');

// ---------- 응답 해석 ----------
class LimitError extends Error {}
class ApiError extends Error {}

const decodeXml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');

function parse(t, text) {
  if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS|요청.{0,10}초과|트래픽.{0,10}초과/i.test(text)) throw new LimitError('일일 호출 한도 초과');
  if (/SERVICE_KEY_IS_NOT_REGISTERED|등록되지 않은 서비스키/.test(text)) throw new ApiError('등록되지 않은 서비스키 (활용신청 승인·키 확인 필요)');
  if (t.fmt === 'json') {
    let j;
    try { j = JSON.parse(text); } catch { throw new ApiError('JSON이 아닌 응답: ' + text.replace(/\s+/g, ' ').slice(0, 200)); }
    const h = j.header ?? j.response?.header; const b = j.body ?? j.response?.body;
    if (h?.resultCode && h.resultCode !== '00') {
      if (h.resultCode === '22') throw new LimitError(h.resultMsg);
      throw new ApiError(`${h.resultCode} ${h.resultMsg}`);
    }
    let items = b?.items ?? [];
    if (!Array.isArray(items)) items = items.item ? [].concat(items.item) : [];
    return { total: Number(b?.totalCount ?? 0), items: items.map((x) => x?.item ?? x) };
  }
  const code = (text.match(/<resultCode>([^<]*)<\/resultCode>/) || [])[1];
  if (code && code !== '00') {
    const msg = (text.match(/<resultMsg>([^<]*)<\/resultMsg>/) || [])[1];
    if (code === '22') throw new LimitError(msg);
    throw new ApiError(`${code} ${msg}`);
  }
  if (!code && /<errMsg>/.test(text)) throw new ApiError((text.match(/<returnAuthMsg>([^<]*)</) || [])[1] || 'API 오류');
  const total = Number((text.match(/<totalCount>(\d+)<\/totalCount>/) || [])[1] ?? 0);
  const items = text.split('<item>').slice(1).map((chunk) => {
    const body = chunk.split('</item>')[0]; const o = {};
    for (const m of body.matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)) o[m[1]] = decodeXml(m[2]).trim();
    return o;
  });
  return { total, items };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(t, page, rows) {
  const qs = `serviceKey=${encKey(keyFor(t))}&pageNo=${page}&numOfRows=${rows}${t.fmt === 'json' ? '&type=json' : ''}`;
  let lastErr;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(`${t.url}?${qs}`, { signal: AbortSignal.timeout(120_000) });
      const text = await res.text();
      if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      const max = text.match(/numOfRows maximum is =\[(\d+)\]/);
      if (max) return { shrink: Number(max[1]) };
      return parse(t, text);
    } catch (e) {
      if (e instanceof LimitError || e instanceof ApiError) throw e;
      lastErr = e;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw new Error(`${t.id} p${page} 실패: ${mask(lastErr?.message)}`);
}

// ---------- 페이지 저장 ----------
const pageDir = (t) => path.join(PAGES, t.id);
const pageFile = (t, p) => path.join(pageDir(t), `p${String(p).padStart(5, '0')}.json.gz`);
const infoFile = (t) => path.join(pageDir(t), '_info.json');
const writeGz = (f, obj) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(obj))); fs.renameSync(tmp, f); };
const readGz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));

async function collect(t) {
  if (!keyFor(t)) { console.log(`- ${t.id}: 키 없음 (${t.key} 또는 DATA_GO_KR_KEY) → 건너뜀`); return { id: t.id, skipped: true }; }
  fs.mkdirSync(pageDir(t), { recursive: true });
  let info = fs.existsSync(infoFile(t)) ? JSON.parse(fs.readFileSync(infoFile(t), 'utf8')) : null;
  let rows = info?.rows ?? t.rows;

  if (!fs.existsSync(pageFile(t, 1))) {
    let first = await fetchPage(t, 1, rows);
    if (first.shrink) { rows = first.shrink; first = await fetchPage(t, 1, rows); }
    writeGz(pageFile(t, 1), first.items);
    info = { total: first.total, rows, startedAt: new Date().toISOString() };
    fs.writeFileSync(infoFile(t), JSON.stringify(info, null, 2));
  }
  if (info?.rows && info.rows !== rows) rows = info.rows;
  const pages = Math.max(1, Math.ceil(info.total / rows));
  const limit = Math.min(pages, MAX_PAGES);
  const todo = [];
  for (let p = 2; p <= limit; p++) if (!fs.existsSync(pageFile(t, p))) todo.push(p);
  console.log(`- ${t.id} (${t.name}): 전체 ${info.total.toLocaleString()}건, ${pages}페이지 중 남은 ${todo.length}페이지`);

  let done = 0;
  const worker = async () => {
    while (todo.length) {
      const p = todo.shift();
      const r = await fetchPage(t, p, rows);
      writeGz(pageFile(t, p), r.items);
      if (++done % 50 === 0) console.log(`  ${t.id}: ${done}페이지 받음`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length || 1) }, worker));
  return { id: t.id, complete: limit === pages };
}

// ---------- 합치기 ----------
function merge(t) {
  if (!fs.existsSync(infoFile(t))) return null;
  const info = JSON.parse(fs.readFileSync(infoFile(t), 'utf8'));
  const pages = Math.max(1, Math.ceil(info.total / info.rows));
  const missing = [];
  for (let p = 1; p <= pages; p++) if (!fs.existsSync(pageFile(t, p))) missing.push(p);
  if (missing.length) return { dataset: t.id, complete: false, missingPages: missing.length };
  // 페이지 단위로 나눠 쓴다. 한 번에 JSON.stringify 하면 큰 대상(d2_usjnt 약 1.2GB)은
  // V8 문자열 최대 길이를 넘어 RangeError: Invalid string length 가 난다.
  const out = path.join(RAW, `${t.id}.json`);
  const fd = fs.openSync(out + '.tmp', 'w');
  let count = 0;
  try {
    fs.writeSync(fd, '[');
    for (let p = 1; p <= pages; p++) {
      const items = readGz(pageFile(t, p));
      if (!items.length) continue;
      fs.writeSync(fd, (count ? ',' : '') + items.map((it) => JSON.stringify(it)).join(','));
      count += items.length;
    }
    fs.writeSync(fd, ']');
  } finally { fs.closeSync(fd); }
  fs.renameSync(out + '.tmp', out);
  const diff = count - info.total;
  return {
    dataset: t.id, prd: t.ds, name: t.name, source: t.url.replace(/^https:\/\/apis\.data\.go\.kr/, ''),
    collectedAt: info.startedAt, apiTotal: info.total, rowCount: count, complete: true,
    ...(diff ? { warning: `받은 건수가 API 전체 건수와 ${diff > 0 ? '+' : ''}${diff} 다름 (수집 중 원본 변경 가능)` } : {}),
  };
}

// ---------- 실행 ----------
const metaFile = path.join(RAW, '_collect_meta.json');
let stopped = null;
if (!flag('--merge-only')) {
  for (const t of targets) {
    try { await collect(t); }
    catch (e) {
      if (e instanceof LimitError) { stopped = `${t.id}: ${e.message}. 내일 같은 명령으로 이어서 받으세요.`; break; }
      console.error(`! ${t.id}: ${mask(e.message)}`);
    }
  }
}
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
for (const t of targets) { const m = merge(t); if (m) meta[t.id] = m; }
fs.mkdirSync(RAW, { recursive: true });
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2));

console.log('\n수집 현황');
for (const t of targets) {
  const m = meta[t.id];
  const s = !m ? '받은 것 없음' : m.complete ? `완료 ${m.rowCount.toLocaleString()}건${m.warning ? ' ⚠ ' + m.warning : ''}` : `진행 중 (남은 ${m.missingPages}페이지)`;
  console.log(`  ${t.id.padEnd(15)} ${s}`);
}
if (stopped) { console.log('\n⏸ ' + stopped); process.exitCode = 2; }
