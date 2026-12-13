// 考勤匯入的範例檔。這裡只負責「產生範例檔」，不參與解析；解析仍由 externalParsers.js 與 index.js 的 parseAttendanceXls 負責。
import * as XLSX from 'xlsx';

// 「考勤紀錄明細」格式範例：一次打卡一列，含出勤日期、出勤時段、打卡時間（簽到：HH:MM／簽退：HH:MM）。
// 欄位與外勤筋斗雲匯出的考勤紀錄明細一致，全部是虛構的範例資料。日期一律存成文字（YYYY-MM-DD），匯入時才不會被當成 Excel 日期序號
export function buildAttendanceDetailTemplate() {
  const header = ['部門', '人員帳號', '人員姓名', '出勤日期', '出勤時段', '打卡時間', '考勤地點名稱', '打卡地址', '打卡照片', '打卡說明', '異常', '備註'];
  const line = (account, name, date, punch, place = '範例辦公室', abnormal = '') => ['範例部門', account, name, date, '09:00-18:00', punch, place, '', '', '', abnormal, 'APP打卡'];
  const rows = [
    line('employee01', '範例員工一', '2026-01-05', '簽到：08:55'),
    line('employee01', '範例員工一', '2026-01-05', '簽退：18:03'),
    line('employee01', '範例員工一', '2026-01-06', '簽到：09:12', '範例辦公室', '遲到'),
    line('employee01', '範例員工一', '2026-01-06', '簽退：18:00'),
    line('employee02', '範例員工二', '2026-01-05', '簽到：09:00', '範例客戶公司'),
    line('employee02', '範例員工二', '2026-01-05', '簽退：17:40', '範例客戶公司', '早退'),
  ];
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  // 日期欄強制為文字，避免 Excel 開啟後轉成日期序號
  for (let r = 1; r <= rows.length; r += 1) ws[XLSX.utils.encode_cell({ r, c: 3 })] = { t: 's', v: rows[r - 1][3] };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '考勤紀錄明細範例');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
