// 薪資單 PDF：用 pdfkit 在記憶體中產生，AES-256 加密（開啟要密碼），不存檔。
// 中文字型：內建思源黑體 Regular（SIL Open Font License，見 fonts/OFL-NotoSansTC.txt）。
// 版面與員工在「我的薪資單」看到的內容一致（應領、扣項、實領、投保金額、折算說明）。
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';

const FONT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts', 'NotoSansTC-Regular.ttf');
const LINE_NAMES = { salary: '本薪', hourlyPay: '時薪薪資', fixed: '固定津貼', overtime: '加班費', allowance: '值班津貼', adjust: '其他', bonus: '績效獎金', leave: '請假扣款', late: '遲到扣款', labor: '勞保費（自付）', health: '健保費（自付）', pensionSelf: '勞退自提' };
const money = (v) => Number(v ?? 0).toLocaleString('en-US');

const noteOf = (l) => {
  if (l.key === 'hourlyPay') return `時薪 ${l.hourlyRate} × ${l.workHours} 小時`;
  if ((l.key === 'overtime' || l.key === 'late') && l.hours) return `${l.hours} 小時`;
  if (l.key === 'allowance' && l.days) return `${l.days} 天`;
  if (l.key === 'bonus') return '隨本月薪資發放';
  return '';
};
const nameOf = (l) => (l.key === 'leave' || l.key === 'fixed' || l.key === 'adjust' || l.key === 'bonus') && l.label ? (l.key === 'leave' ? `${LINE_NAMES.leave}（${l.label}）` : l.label) : LINE_NAMES[l.key] ?? l.key;

// payslip：buildPayslip 的結果；password：開啟密碼（必填）；company：公司名稱（可空）
export function renderPayslipPdf(payslip, { password, company = '' }) {
  if (!password) return Promise.reject(new Error('缺少 PDF 密碼'));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', margin: 48, pdfVersion: '1.7ext3', userPassword: password, ownerPassword: crypto.randomBytes(24).toString('hex'),
      permissions: { printing: 'highResolution', modifying: false, copying: false, annotating: false, fillingForms: false, contentAccessibility: true, documentAssembly: false },
      info: { Title: `${payslip.month} 薪資單`, Producer: 'HR' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      doc.registerFont('zh', FONT);
      doc.font('zh');
      const left = doc.page.margins.left;
      const width = doc.page.width - left - doc.page.margins.right;
      const right = left + width;

      if (company) doc.fontSize(10).fillColor('#64748b').text(company, left, doc.y, { width });
      doc.fontSize(20).fillColor('#0f172a').text(`${payslip.month} 薪資單`, left, doc.y + 2, { width });
      doc.moveDown(0.4).fontSize(10).fillColor('#334155');
      doc.text(`姓名：${payslip.employeeName ?? ''}　員編：${payslip.employeeId ?? ''}　部門：${payslip.department ?? ''}`, left, doc.y, { width });
      if (payslip.payDate) doc.text(`發放日：${payslip.payDate}`, left, doc.y, { width });
      doc.moveDown(0.8);

      const section = (title, lines, totalLabel, total) => {
        const y0 = doc.y;
        doc.rect(left, y0, width, 20).fill('#e2e8f0');
        doc.fillColor('#0f172a').fontSize(11).text(title, left + 8, y0 + 5, { width: width - 16 });
        doc.y = y0 + 26;
        for (const l of lines) {
          const y = doc.y;
          if (l.key === 'bonus') doc.rect(left, y - 3, width, 20).fill('#fef3c7');   // 績效獎金：單獨醒目的一行
          doc.fillColor('#0f172a').fontSize(10).text(nameOf(l), left + 8, y, { width: width * 0.5 });
          const note = noteOf(l);
          if (note) doc.fillColor('#64748b').fontSize(9).text(note, left + width * 0.5, y + 1, { width: width * 0.28 });
          doc.fillColor('#0f172a').fontSize(10).text(money(l.amount), left, y, { width: width - 8, align: 'right' });
          doc.y = y + 18;
        }
        doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
        const yt = doc.y + 6;
        doc.fillColor('#0f172a').fontSize(11).text(totalLabel, left + 8, yt, { width: width * 0.5 });
        doc.text(money(total), left, yt, { width: width - 8, align: 'right' });
        doc.y = yt + 26;
      };
      section('應領', payslip.earnings, '應領合計', payslip.totalEarnings);
      section('扣項', payslip.deductions, '扣項合計', payslip.totalDeductions);

      const yn = doc.y;
      doc.rect(left, yn, width, 34).fill('#0f172a');
      doc.fillColor('#ffffff').fontSize(13).text('實領金額', left + 10, yn + 10, { width: width * 0.5 });
      doc.fontSize(16).text(money(payslip.net), left, yn + 8, { width: width - 10, align: 'right' });
      doc.y = yn + 46;

      doc.fillColor('#64748b').fontSize(9);
      const ins = payslip.insured ?? {};
      if (ins.labor || ins.health || ins.pension) doc.text(`投保金額：勞保 ${ins.labor?.toLocaleString?.() ?? '—'}、健保 ${ins.health?.toLocaleString?.() ?? '—'}、勞退 ${ins.pension?.toLocaleString?.() ?? '—'}`, left, doc.y, { width });
      if (payslip.serviceDays !== null && payslip.serviceDays !== undefined) doc.text(`本月到職或離職，月薪與固定項目已依在職 ${payslip.serviceDays} 天（以 30 天為基準）折算。`, left, doc.y + 2, { width });
      doc.moveDown(1).text('如有疑問請洽人資。這份薪資單屬於個人機密，請勿轉給他人。', left, doc.y, { width });
      doc.end();
    } catch (error) { reject(error); }
  });
}
