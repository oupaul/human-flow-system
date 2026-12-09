// 外勤筋斗雲匯出檔的解析：加班（員工加班查詢）與考勤明細（一次打卡一列）
import * as XLSX from 'xlsx';

const sheetRows = (buffer) => {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  return XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: false, defval: '' });
};
const columnFinder = (header) => (name) => header.findIndex((c) => String(c || '').trim() === name);
const num = (v) => { const s = String(v ?? '').trim().replace(/,/g, ''); if (!s) return null; const n = Number(s); return Number.isNaN(n) ? null : n; };
const pad = (n) => String(n).padStart(2, '0');

// "2026-11-05 20:00" 或 "2026/11/05 20:00:00" → { date, time }
const dateTime = (raw) => {
  const m = String(raw ?? '').trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  return m ? { date: `${m[1]}-${pad(m[2])}-${pad(m[3])}`, time: m[4] === undefined ? null : `${pad(m[4])}:${m[5]}` } : null;
};

export function parseOvertimeXls(buffer) {
  const rows = sheetRows(buffer);
  if (rows.length < 2) throw new Error('加班檔案格式不正確，找不到資料列');
  const col = columnFinder(rows[0].map((c) => String(c || '').trim()));
  const c = { account: col('員工帳號'), name: col('員工姓名'), type: col('加班類型'), start: col('開始時間'), end: col('結束時間'), hours: col('加班時數'),
    recStart: col('認定開始時間'), recEnd: col('認定結束時間'), recHours: col('認定加班時數'), reason: col('加班原因'), status: col('單據狀態'), comp: col('補償方式'), compHours: col('可補休時數') };
  if ([c.account, c.start, c.end, c.hours].includes(-1)) throw new Error('加班檔案標題列需包含：員工帳號、開始時間、結束時間、加班時數');
  const cell = (row, i) => (i === -1 ? '' : String(row[i] ?? '').trim());
  const records = [];
  for (const row of rows.slice(1)) {
    const account = cell(row, c.account);
    // 優先採用「認定」的時間與時數（主管核定後的實際加班）
    const start = dateTime(cell(row, c.recStart)) ?? dateTime(cell(row, c.start));
    const end = dateTime(cell(row, c.recEnd)) ?? dateTime(cell(row, c.end));
    if (!account || !start?.time || !end?.time) continue;
    const hours = num(cell(row, c.recHours)) ?? num(cell(row, c.hours));
    records.push({
      account, name: cell(row, c.name) || null, date: start.date, startTime: start.time, endTime: end.time, hours,
      reason: cell(row, c.reason) || null, status: cell(row, c.status) || null,
      compensation: /補休/.test(cell(row, c.comp)) ? 'comp' : 'pay', compHours: num(cell(row, c.compHours)),
      onHoliday: !/工作日/.test(cell(row, c.type)),
    });
  }
  return records;
}

// 考勤明細：同一人同一天的多筆打卡合併為一筆（最早的簽到、最晚的簽退）
export function isAttendanceDetail(buffer) {
  const header = (sheetRows(buffer)[0] ?? []).map((c) => String(c || '').trim());
  return header.includes('出勤日期') && header.includes('打卡時間');
}

export function parseAttendanceDetail(buffer) {
  const rows = sheetRows(buffer);
  const col = columnFinder(rows[0].map((c) => String(c || '').trim()));
  const c = { account: col('人員帳號'), name: col('人員姓名'), date: col('出勤日期'), shift: col('出勤時段'), punch: col('打卡時間'), abnormal: col('異常'), place: col('考勤地點名稱') };
  if ([c.account, c.date, c.punch].includes(-1)) throw new Error('考勤明細檔案標題列需包含：人員帳號、出勤日期、打卡時間');
  const days = new Map();
  for (const row of rows.slice(1)) {
    const account = String(row[c.account] ?? '').trim();
    const d = dateTime(row[c.date]);
    const punch = String(row[c.punch] ?? '').trim().match(/(簽到|簽退)\s*[：:]\s*(\d{1,2}):(\d{2})/);
    if (!account || !d || !punch) continue;
    const key = `${account}|${d.date}`;
    const entry = days.get(key) ?? { account, name: c.name === -1 ? null : String(row[c.name] ?? '').trim() || null, date: d.date, shiftStart: null, shiftEnd: null, ins: [], outs: [], inPlaces: new Map(), outPlaces: new Map(), notes: new Set() };
    const shift = String(row[c.shift] ?? '').trim().match(/^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/);
    if (shift) { entry.shiftStart = shift[1].padStart(5, '0'); entry.shiftEnd = shift[2].padStart(5, '0'); }
    const time = `${pad(punch[2])}:${punch[3]}`;
    (punch[1] === '簽到' ? entry.ins : entry.outs).push(time);
    if (c.place !== -1) (punch[1] === '簽到' ? entry.inPlaces : entry.outPlaces).set(time, String(row[c.place] ?? '').trim().slice(0, 255) || null);
    for (const n of String(row[c.abnormal] ?? '').split(/[,，]/).map((x) => x.trim()).filter(Boolean)) entry.notes.add(n);
    days.set(key, entry);
  }
  return [...days.values()].map((e) => {
    const clockIn = e.ins.sort()[0] ?? null;
    const clockOut = e.outs.sort().at(-1) ?? null;
    return {
      account: e.account, name: e.name, date: e.date, shiftStart: e.shiftStart, shiftEnd: e.shiftEnd, clockIn, clockOut,
      clockInLocation: clockIn ? e.inPlaces.get(clockIn) ?? null : null, clockOutLocation: clockOut ? e.outPlaces.get(clockOut) ?? null : null,
      status: clockIn && clockOut ? 'normal' : 'missing', note: [...e.notes].join(',').slice(0, 50) || null,
    };
  });
}
