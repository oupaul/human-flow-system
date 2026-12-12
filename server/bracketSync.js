// 投保薪資級距表的官方開放資料：勞保、健保、勞退三張分級表。
//   * 資料來源是政府資料開放平臺（data.gov.tw）上各機關公開的 CSV（政府資料開放授權）
//   * 「預覽」只下載、檢查、與目前資料比對，不寫入；使用者確認後才「匯入」
//   * 匯入時會重新下載並核對預覽時的指紋，資料在這段時間內有變動就拒絕，確保匯入的就是看過的內容
//   * 每天檢查是否有更新的版本，有就通知 HR（不會自動匯入）

import { setPending, markChecked } from './officialUpdates.js';
import crypto from 'crypto';
import { parseCsv } from './csv.js';
import { PayrollError, saveBracketSets } from './payroll.js';
import { sendNotification } from './notifications.js';

const DATASET_API = 'https://data.gov.tw/api/v2/rest/dataset';
const FETCH_TIMEOUT_MS = 30_000;
const MAX_BYTES = 2 * 1024 * 1024;

export const SOURCES = {
  labor: {
    label: '勞保投保薪資分級表', dataset: '6258', provider: '勞動部勞工保險局',
    fallback: 'https://apiservice.mol.gov.tw/OdService/download/A17000000J-020014-Uy8', range: [5, 80],
  },
  health: {
    label: '健保投保金額分級表', dataset: '20251', provider: '衛生福利部中央健康保險署',
    fallback: null, range: [30, 120],
  },
  pension: {
    label: '勞退月提繳分級表', dataset: '6274', provider: '勞動部勞工保險局',
    fallback: 'https://apiservice.mol.gov.tw/OdService/download/A17000000J-020031-PFu', range: [40, 100],
  },
};
export const TYPES = Object.keys(SOURCES);

async function fetchText(url) {
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'User-Agent': 'hrms-bracket-sync' } });
  } catch (error) {
    throw new PayrollError(502, `無法連線到 ${new URL(url).host}（${error.message}）`);
  }
  if (!response.ok) throw new PayrollError(502, `${new URL(url).host} 回應 ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw new PayrollError(502, `官方資料格式與預期不符：${new URL(url).host} 內容過大`);
  return text.replace(/^﻿/, '');
}

// 民國 1150101 → 2026-01-01
export function rocToIso(value) {
  const m = /^(\d{2,3})(\d{2})(\d{2})$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const iso = `${Number(m[1]) + 1911}-${m[2]}-${m[3]}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

const column = (header, prefix) => header.findIndex((h) => h.trim().startsWith(prefix));
const toAmount = (v) => Number(String(v ?? '').replace(/[,\s元]/g, ''));
const bad = (message) => new PayrollError(502, `官方資料格式與預期不符：${message}`);

function records(csv, required) {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw bad('內容是空的');
  const header = rows[0].map((h) => h.trim());
  const index = Object.fromEntries(Object.entries(required).map(([key, prefix]) => [key, column(header, prefix)]));
  const missing = Object.entries(index).filter(([, i]) => i < 0).map(([key]) => required[key]);
  if (missing.length) throw bad(`找不到欄位 ${missing.join('、')}`);
  return rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(Object.entries(index).map(([key, i]) => [key, (r[i] ?? '').trim()])));
}

// ---- 各表的解析：回傳 { effectiveDate, amounts } -------------------------------------
export function parseLabor(csv) {
  const rows = records(csv, { start: '適用起日', group: '身分別', amount: '月投保薪資' }).filter((r) => r.group === '一般勞工');
  if (rows.length === 0) throw bad('勞保資料裡沒有「一般勞工」');
  const effectiveDate = rows.map((r) => rocToIso(r.start)).filter(Boolean).sort().at(-1);
  if (!effectiveDate) throw bad('勞保資料的適用起日無法辨識');
  return { effectiveDate, amounts: rows.filter((r) => rocToIso(r.start) === effectiveDate).map((r) => toAmount(r.amount)) };
}

export function parsePension(csv) {
  const rows = records(csv, { start: '生效日', amount: '月提繳工資金額' });
  const effectiveDate = rows.map((r) => rocToIso(r.start)).filter(Boolean).sort().at(-1);
  if (!effectiveDate) throw bad('勞退資料的生效日無法辨識');
  return { effectiveDate, amounts: rows.filter((r) => rocToIso(r.start) === effectiveDate).map((r) => toAmount(r.amount)) };
}

// 健保的 CSV 沒有生效日欄位，生效日取自資料集裡該檔的名稱（「115年1月全民健康保險投保金額分級表」）
export function parseHealth(csv, effectiveDate) {
  const rows = records(csv, { amount: '月投保金額' });
  return { effectiveDate, amounts: rows.map((r) => toAmount(r.amount)) };
}

// 資料集檔名的年月 → 生效日；沒寫月份的當作 1 月
export function effectiveFromTitle(title) {
  const m = /(\d{2,3})年(?:(\d{1,2})月)?/.exec(String(title ?? ''));
  return m ? `${Number(m[1]) + 1911}-${String(m[2] ?? 1).padStart(2, '0')}-01` : null;
}

export function validate(type, amounts) {
  const [min, max] = SOURCES[type].range;
  const unique = [...new Set(amounts)].sort((a, b) => a - b);
  if (unique.some((a) => !Number.isInteger(a) || a <= 0)) throw bad(`${SOURCES[type].label}有不是正整數的金額`);
  if (unique.length < min || unique.length > max) throw bad(`${SOURCES[type].label}的級數（${unique.length}）不在合理範圍`);
  if (unique[0] < 1000 || unique.at(-1) > 1_000_000) throw bad(`${SOURCES[type].label}的金額範圍不合理`);
  return unique;
}

async function datasetResources(dataset) {
  const json = JSON.parse(await fetchText(`${DATASET_API}/${dataset}`));
  const csv = (json.result?.distribution ?? []).filter((d) => d.resourceFormat === 'CSV' && (d.resourceDownloadUrl || d.resourceAccessUrl));
  return csv.map((d) => ({ url: d.resourceDownloadUrl || d.resourceAccessUrl, title: d.resourceDescription ?? '' }));
}

// 下載並解析一張表；回傳 { type, effectiveDate, amounts, hash, sourceUrl, page }
export async function fetchOfficial(type) {
  const source = SOURCES[type];
  let resource;
  try {
    const list = await datasetResources(source.dataset);
    if (type === 'health') {
      resource = list.map((r) => ({ ...r, date: effectiveFromTitle(r.title) })).filter((r) => r.date).sort((a, b) => b.date.localeCompare(a.date))[0];
    } else {
      resource = list[0];
    }
  } catch (error) {
    if (!source.fallback) throw error;
  }
  if (!resource) {
    if (!source.fallback) throw new PayrollError(502, '官方資料格式與預期不符：找不到資料集的下載網址');
    resource = { url: source.fallback };
  }
  const csv = await fetchText(resource.url);
  const parsed = type === 'labor' ? parseLabor(csv) : type === 'pension' ? parsePension(csv) : parseHealth(csv, resource.date);
  const amounts = validate(type, parsed.amounts);
  const hash = crypto.createHash('sha256').update(JSON.stringify([type, parsed.effectiveDate, amounts])).digest('hex').slice(0, 16);
  return { type, effectiveDate: parsed.effectiveDate, amounts, hash, sourceUrl: resource.url, page: `https://data.gov.tw/dataset/${source.dataset}` };
}

// 與資料庫現有的級距比對
async function compare(pool, official) {
  const [sets] = await pool.execute('SELECT effectiveDate, amount FROM insurance_brackets WHERE bracketType = ? ORDER BY effectiveDate, amount', [official.type]);
  const byDate = new Map();
  for (const row of sets) {
    const date = String(row.effectiveDate).slice(0, 10);
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(Number(row.amount));
  }
  const same = byDate.get(official.effectiveDate);
  const latestDate = [...byDate.keys()].sort().at(-1) ?? null;
  const baseline = same ?? (latestDate ? byDate.get(latestDate) : []);
  const has = new Set(baseline);
  const want = new Set(official.amounts);
  const status = same
    ? (same.length === official.amounts.length && same.every((a) => want.has(a)) ? 'imported' : 'differs')
    : (latestDate && official.effectiveDate < latestDate ? 'older' : 'new');
  return {
    status,
    current: { effectiveDate: same ? official.effectiveDate : latestDate, count: baseline.length },
    added: official.amounts.filter((a) => !has.has(a)),
    removed: baseline.filter((a) => !want.has(a)),
  };
}

const summarize = (official) => ({
  type: official.type, label: SOURCES[official.type].label, provider: SOURCES[official.type].provider,
  effectiveDate: official.effectiveDate, count: official.amounts.length, min: official.amounts[0], max: official.amounts.at(-1),
  hash: official.hash, sourceUrl: official.sourceUrl, page: official.page,
});

// 預覽：三張表各自成功或失敗，互不影響
export async function previewOfficial(pool) {
  return Promise.all(TYPES.map(async (type) => {
    try {
      const official = await fetchOfficial(type);
      return { ok: true, ...summarize(official), ...(await compare(pool, official)) };
    } catch (error) {
      return { ok: false, type, label: SOURCES[type].label, error: error.message };
    }
  }));
}

// 匯入：重新下載，指紋和預覽時不同就拒絕
export async function importOfficial(pool, selections) {
  if (!Array.isArray(selections) || selections.length === 0) throw new PayrollError(400, '請選擇要匯入的項目');
  const groups = new Map();
  for (const { type, hash } of selections) {
    if (!TYPES.includes(type)) throw new PayrollError(400, '請選擇要匯入的項目');
    const official = await fetchOfficial(type);
    if (official.hash !== hash) throw new PayrollError(409, '官方資料已變動，請重新檢視後再匯入');
    groups.set(`${official.effectiveDate}|${type}`, new Set(official.amounts));
  }
  return saveBracketSets(pool, groups);
}

// ---- 每日檢查：有更新的版本就通知 HR（同一版本只通知一次） --------------------------------
export async function ensureSyncStateTable(pool) {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS official_sync_state (
      syncKey VARCHAR(60) PRIMARY KEY,
      value VARCHAR(100) NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
}

export async function checkOfficialBrackets(pool) {
  try {
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM insurance_brackets');
    if (n === 0) return []; // 還沒使用人事成本的系統不提醒
    const found = [];
    const pending = [];
    let allOk = true;
    for (const type of TYPES) {
      try {
        const official = await fetchOfficial(type);
        const result = await compare(pool, official);
        if (result.status === 'imported' || result.status === 'older') continue;
        pending.push({ id: type, effectiveDate: official.effectiveDate });
        const key = `bracket:${type}`;
        const stamp = `${official.effectiveDate}:${official.hash}`;
        const [[state]] = await pool.query('SELECT value FROM official_sync_state WHERE syncKey = ?', [key]);
        if (state?.value === stamp) continue;
        found.push({ type, effectiveDate: official.effectiveDate });
        await pool.execute('INSERT INTO official_sync_state (syncKey, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [key, stamp]);
      } catch (error) {
        allOk = false;
        console.error(`[bracketSync] 檢查 ${type} 失敗：`, error.message);
      }
    }
    if (allOk) { await setPending(pool, 'brackets', pending); await markChecked(pool, 'brackets'); }
    if (found.length > 0) {
      await sendNotification(pool, '投保級距有新版本',
        `官方開放資料有新的版本：\n${found.map((f) => `${SOURCES[f.type].label}（生效日 ${f.effectiveDate}）`).join('\n')}\n請至「人事成本 → 費率與級距」按「從官方開放資料更新」檢視並匯入。`);
    }
    return found;
  } catch (error) {
    console.error('[bracketSync] 檢查投保級距更新失敗：', error.message);
    return [];
  }
}
