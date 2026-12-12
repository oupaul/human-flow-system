// 保險費率與負擔比例的官方開放資料更新（和投保級距相同的「預覽 → 確認 → 匯入」流程，見 bracketSync.js）。
//
// 官方開放資料沒有單獨的「費率表」，但有「保險費負擔金額表」，所以：
//   * 直接寫在資料裡的值直接取用：勞保普通事故費率＋就業保險費率、健保的負擔比率（欄位標題）、眷口計費人數上限
//   * 沒有直接寫的值（勞保勞工／雇主負擔比例、健保費率、平均眷口數）用表裡的金額反推，並且
//     「用表裡每一筆金額驗證，必須全部完全吻合」才採用；驗證不過就不提供，不會給出猜測值
//   * 勞退雇主提繳率、勞保雇主全額負擔費率（職災保險依行業別、工資墊償基金等）不在開放資料裡，維持手動輸入

import crypto from 'crypto';
import { parseCsv } from './csv.js';
import { PayrollError } from './payroll.js';
import { RATE_KEYS } from './insuranceCalc.js';
import { setPending, markChecked } from './officialUpdates.js';
import { sendNotification } from './notifications.js';
import { effectiveFromTitle } from './bracketSync.js';

const DATASET_API = 'https://data.gov.tw/api/v2/rest/dataset';
const FETCH_TIMEOUT_MS = 30_000;
const MAX_BYTES = 2 * 1024 * 1024;

export const GROUPS = {
  labor: { label: '勞保費率與負擔比例', provider: '勞動部勞工保險局', dataset: '6259' },
  health: { label: '健保費率與負擔比例', provider: '衛生福利部中央健康保險署', dataset: '20246' },
};
export const GROUP_IDS = Object.keys(GROUPS);
// 開放資料沒有的項目：預覽時列出目前的值，提醒要手動處理
export const MANUAL_KEYS = ['pensionEmployerRate', 'laborEmployerOnlyRate'];

const bad = (message) => new PayrollError(502, `官方資料格式與預期不符：${message}`);

async function fetchText(url) {
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'User-Agent': 'hrms-rate-sync' } });
  } catch (error) {
    throw new PayrollError(502, `無法連線到 ${new URL(url).host}（${error.message}）`);
  }
  if (!response.ok) throw new PayrollError(502, `${new URL(url).host} 回應 ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw bad(`${new URL(url).host} 內容過大`);
  return text.replace(/^﻿/, '');
}

// 官方以十進位四捨五入；先取到小數 6 位消除浮點誤差，免得剛好 .5 的金額差 1 元
export const roundHalfUp = (x) => Math.round(Number(x.toFixed(6)));

const num = (v) => Number(String(v ?? '').replace(/[,\s%元]/g, ''));
const clean = (v) => Number(Number(v).toFixed(4));
const percentIn = (text) => {
  const m = /(\d+(?:\.\d+)?)\s*%/.exec(text ?? '');
  return m ? Number(m[1]) : null;
};

// ---- 反推：找出能讓表裡每一筆金額都完全吻合的值（誤差合計為 0）----------------------------
// candidates 為候選值陣列；error(candidate) 回傳該值對所有筆數的絕對誤差合計
function exactFit(candidates, error) {
  const scored = candidates.map((value) => ({ value, error: error(value) })).sort((a, b) => a.error - b.error);
  if (scored.length === 0 || scored[0].error !== 0) return null;
  return scored[0].value;
}

// 勞保：金額＝各險種分別四捨五入後相加（普通事故費率、就業保險費率各自乘上負擔比例）
export function fitLaborShare(rows, field) {
  return exactFit(Array.from({ length: 100 }, (_, i) => i + 1), (share) => rows.reduce((sum, r) => {
    const calc = roundHalfUp(r.salary * r.normalRate / 100 * share / 100) + roundHalfUp(r.salary * r.employmentRate / 100 * share / 100);
    return sum + Math.abs(calc - r[field]);
  }, 0));
}

// 健保：本人負擔＝月投保金額 × 費率 × 本人負擔比率，四捨五入
export function fitHealthRate(rows, selfShare) {
  return exactFit(Array.from({ length: 901 }, (_, i) => (100 + i) / 100), (rate) => rows.reduce((sum, r) => (
    sum + Math.abs(roundHalfUp(r.salary * rate / 100 * selfShare / 100) - r.self)
  ), 0));
}

// 健保：投保單位負擔＝月投保金額 × 費率 × 單位負擔比率 ×（1＋平均眷口數），四捨五入
export function fitAverageDependents(rows, rate, employerShare) {
  return exactFit(Array.from({ length: 151 }, (_, i) => i / 100), (avg) => rows.reduce((sum, r) => (
    sum + Math.abs(roundHalfUp(r.salary * rate / 100 * employerShare / 100 * (1 + avg)) - r.employer)
  ), 0));
}

// ---- 解析 -------------------------------------------------------------------------------
export function parseLaborShare(csv, effectiveDate) {
  const rows = parseCsv(csv);
  const header = rows[0]?.map((h) => h.trim()) ?? [];
  const col = (prefix) => header.findIndex((h) => h.startsWith(prefix));
  const idx = { normal: col('勞保普通費率'), employment: col('就保費率'), salary: col('投保薪資'), worker: col('勞工應負擔'), unit: col('單位應負擔') };
  if (Object.values(idx).some((i) => i < 0)) throw bad('勞就保保險費分擔金額表的欄位與預期不同');
  const data = rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => ({
    normalRate: num(r[idx.normal]), employmentRate: num(r[idx.employment]), salary: num(r[idx.salary]), worker: num(r[idx.worker]), employer: num(r[idx.unit]),
  }));
  if (data.length < 5) throw bad('勞就保保險費分擔金額表的筆數太少');
  if (new Set(data.map((r) => `${r.normalRate}/${r.employmentRate}`)).size !== 1) throw bad('勞就保保險費分擔金額表裡有不同的費率');
  const { normalRate, employmentRate } = data[0];
  const workerShare = fitLaborShare(data, 'worker');
  const employerShare = fitLaborShare(data, 'employer');
  if (workerShare === null || employerShare === null) throw bad('無法用金額驗證勞保的負擔比例（金額無法完全吻合）');
  const evidence = `${data.length} 筆金額全部吻合`;
  return {
    effectiveDate,
    items: [
      { key: 'laborRate', value: clean(normalRate + employmentRate), basis: 'direct', evidence: `普通事故 ${normalRate}% ＋ 就業保險 ${employmentRate}%` },
      { key: 'laborEmploymentRate', value: employmentRate, basis: 'direct', evidence: '勞就保保險費分擔金額表的就保費率欄' },
      { key: 'laborEmployeeShare', value: workerShare, basis: 'derived', evidence },
      { key: 'laborEmployerShare', value: employerShare, basis: 'derived', evidence },
    ],
  };
}

export function parseHealthShare(csv, effectiveDate) {
  const rows = parseCsv(csv);
  const header = rows[0]?.map((h) => h.trim()) ?? [];
  const col = (prefix) => header.findIndex((h) => h.startsWith(prefix));
  const idx = { salary: col('月投保金額'), self: col('本人負擔金額'), employer: col('投保單位負擔金額') };
  if (Object.values(idx).some((i) => i < 0)) throw bad('健保負擔金額表的欄位與預期不同');
  const selfShare = percentIn(header[idx.self]);
  const employerShare = percentIn(header[idx.employer]);
  if (selfShare === null || employerShare === null) throw bad('健保負擔金額表的欄位標題找不到負擔比率');
  const dependents = header.map((h) => /^本人\+(\d+)眷口/.exec(h)?.[1]).filter(Boolean).map(Number);
  if (dependents.length === 0) throw bad('健保負擔金額表找不到眷口欄位');
  const data = rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => ({ salary: num(r[idx.salary]), self: num(r[idx.self]), employer: num(r[idx.employer]) }));
  if (data.length < 20) throw bad('健保負擔金額表的筆數太少');
  const rate = fitHealthRate(data, selfShare);
  if (rate === null) throw bad('無法用金額驗證健保費率（金額無法完全吻合）');
  const avg = fitAverageDependents(data, rate, employerShare);
  if (avg === null) throw bad('無法用金額驗證健保平均眷口數（金額無法完全吻合）');
  const evidence = `${data.length} 筆金額全部吻合`;
  return {
    effectiveDate,
    items: [
      { key: 'healthRate', value: rate, basis: 'derived', evidence },
      { key: 'healthEmployeeShare', value: selfShare, basis: 'direct', evidence: '表格欄位標題' },
      { key: 'healthEmployerShare', value: employerShare, basis: 'direct', evidence: '表格欄位標題' },
      { key: 'healthAvgDependents', value: avg, basis: 'derived', evidence },
      { key: 'healthDependentCap', value: Math.max(...dependents), basis: 'direct', evidence: '表格欄位（本人＋眷口）' },
    ],
  };
}

async function datasetResources(dataset) {
  const json = JSON.parse(await fetchText(`${DATASET_API}/${dataset}`));
  return (json.result?.distribution ?? [])
    .filter((d) => d.resourceFormat === 'CSV' && (d.resourceDownloadUrl || d.resourceAccessUrl))
    .map((d) => ({ url: d.resourceDownloadUrl || d.resourceAccessUrl, title: d.resourceDescription ?? '' }));
}

// 「…（自115年1月1日起適用）」→ 2026-01-01
export function effectiveFromNotice(text) {
  const m = /自\s*(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日起/.exec(String(text ?? ''));
  return m ? `${Number(m[1]) + 1911}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
}

export async function fetchRateGroup(group) {
  const source = GROUPS[group];
  const list = await datasetResources(source.dataset);
  let resource;
  if (group === 'labor') {
    resource = list.map((r) => ({ ...r, date: effectiveFromNotice(r.title) })).filter((r) => r.date).sort((a, b) => b.date.localeCompare(a.date))[0];
  } else {
    resource = list.map((r) => ({ ...r, date: effectiveFromTitle(r.title) })).filter((r) => r.date).sort((a, b) => b.date.localeCompare(a.date))[0];
  }
  if (!resource) throw bad('找不到資料集裡的檔案或適用日期');
  const csv = await fetchText(resource.url);
  const parsed = group === 'labor' ? parseLaborShare(csv, resource.date) : parseHealthShare(csv, resource.date);
  const hash = crypto.createHash('sha256').update(JSON.stringify([group, parsed.effectiveDate, parsed.items.map((i) => [i.key, i.value])])).digest('hex').slice(0, 16);
  return { group, ...parsed, hash, sourceUrl: resource.url, page: `https://data.gov.tw/dataset/${source.dataset}` };
}

// ---- 與資料庫比對 -------------------------------------------------------------------------
async function currentRates(pool) {
  const [rows] = await pool.execute('SELECT effectiveDate, rateKey, value FROM insurance_rates ORDER BY effectiveDate');
  const byKey = new Map();
  for (const r of rows) {
    if (!byKey.has(r.rateKey)) byKey.set(r.rateKey, []);
    byKey.get(r.rateKey).push({ effectiveDate: String(r.effectiveDate).slice(0, 10), value: Number(r.value) });
  }
  return byKey;
}

function compareItem(item, effectiveDate, byKey) {
  const history = byKey.get(item.key) ?? [];
  const same = history.find((h) => h.effectiveDate === effectiveDate);
  const latest = history.at(-1) ?? null;
  const status = same ? (same.value === item.value ? 'imported' : 'differs') : latest && effectiveDate < latest.effectiveDate ? 'older' : 'new';
  return { status, previous: same ?? latest };
}

export async function previewRates(pool) {
  const byKey = await currentRates(pool);
  const groups = await Promise.all(GROUP_IDS.map(async (group) => {
    try {
      const official = await fetchRateGroup(group);
      return {
        ok: true, group, label: GROUPS[group].label, provider: GROUPS[group].provider, effectiveDate: official.effectiveDate,
        hash: official.hash, page: official.page, sourceUrl: official.sourceUrl,
        items: official.items.map((item) => ({ ...item, label: RATE_KEYS[item.key], ...compareItem(item, official.effectiveDate, byKey) })),
      };
    } catch (error) {
      return { ok: false, group, label: GROUPS[group].label, error: error.message };
    }
  }));
  const manual = MANUAL_KEYS.map((key) => ({ key, label: RATE_KEYS[key], current: byKey.get(key)?.at(-1) ?? null }));
  return { groups, manual };
}

// 匯入：重新下載，指紋和預覽時不同就拒絕。selections: [{ group, hash, keys }]
// manual：官方資料沒有的項目，由使用者直接輸入，格式 { effectiveDate, values: { 項目: 數值 } }
export async function importRates(pool, selections, manual = null) {
  const picked = Array.isArray(selections) ? selections : [];
  const records = [];
  const manualValues = Object.entries(manual?.values ?? {}).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  if (manualValues.length > 0) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(manual.effectiveDate ?? '')) || Number.isNaN(Date.parse(manual.effectiveDate))) throw new PayrollError(400, '請填寫生效日（YYYY-MM-DD）');
    for (const [key, raw] of manualValues) {
      const value = Number(raw);
      if (!MANUAL_KEYS.includes(key)) throw new PayrollError(400, '請選擇要匯入的項目');
      if (!Number.isFinite(value) || value < 0 || value > 100) throw new PayrollError(400, '費率必須是 0 到 100 之間的數字');
      records.push([manual.effectiveDate, key, value, '手動輸入（官方開放資料沒有）']);
    }
  }
  if (picked.length === 0 && records.length === 0) throw new PayrollError(400, '請選擇要匯入的項目');
  for (const { group, hash, keys } of picked) {
    if (!GROUP_IDS.includes(group) || !Array.isArray(keys) || keys.length === 0) throw new PayrollError(400, '請選擇要匯入的項目');
    const official = await fetchRateGroup(group);
    if (official.hash !== hash) throw new PayrollError(409, '官方資料已變動，請重新檢視後再匯入');
    for (const item of official.items.filter((i) => keys.includes(i.key))) {
      records.push([official.effectiveDate, item.key, item.value, `官方開放資料（${item.basis === 'direct' ? '直接取用' : '金額反推，已驗證'}）`]);
    }
  }
  if (records.length === 0) throw new PayrollError(400, '請選擇要匯入的項目');
  await pool.query(
    `INSERT INTO insurance_rates (effectiveDate, rateKey, value, note) VALUES ?
     ON DUPLICATE KEY UPDATE value = VALUES(value), note = VALUES(note)`, [records]
  );
  return { imported: records.length };
}

// 每日檢查：有新版本或數值不同就通知 HR（同一版本只通知一次）。需先有 official_sync_state（見 bracketSync.js）
export async function checkOfficialRates(pool) {
  try {
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM insurance_rates');
    if (n === 0) return [];
    const byKey = await currentRates(pool);
    const found = [];
    const pending = []; // 所有尚未匯入的新版本（不管通知過沒有），給畫面提示與月結檢查用
    let allOk = true;
    for (const group of GROUP_IDS) {
      try {
        const official = await fetchRateGroup(group);
        const changed = official.items.filter((i) => ['new', 'differs'].includes(compareItem(i, official.effectiveDate, byKey).status));
        if (changed.length === 0) continue;
        pending.push({ id: group, effectiveDate: official.effectiveDate });
        const key = `rate:${group}`;
        const stamp = `${official.effectiveDate}:${official.hash}`;
        const [[state]] = await pool.query('SELECT value FROM official_sync_state WHERE syncKey = ?', [key]);
        if (state?.value === stamp) continue;
        found.push({ group, effectiveDate: official.effectiveDate });
        await pool.execute('INSERT INTO official_sync_state (syncKey, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [key, stamp]);
      } catch (error) {
        allOk = false;
        console.error(`[rateSync] 檢查 ${group} 失敗：`, error.message);
      }
    }
    if (allOk) { await setPending(pool, 'rates', pending); await markChecked(pool, 'rates'); }
    if (found.length > 0) {
      await sendNotification(pool, '保險費率有新版本',
        `官方開放資料有新的版本：\n${found.map((f) => `${GROUPS[f.group].label}（生效日 ${f.effectiveDate}）`).join('\n')}\n請至「人事成本 → 費率與級距」按「從官方開放資料更新」檢視並匯入。`);
    }
    return found;
  } catch (error) {
    console.error('[rateSync] 檢查保險費率更新失敗：', error.message);
    return [];
  }
}
