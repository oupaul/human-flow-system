// 手冊示範用的「假庫存系統」：實作 docs/integrations/asset-provider.md 的格式，回傳虛構的借用資料。
// 示範環境（scripts/demo/up.sh）會在本機 5055 埠啟動它，seed 把資產來源指向 http://host.docker.internal:5055。只供截圖，不碰任何真實資料。
import http from 'node:http';

export const DEMO_KEY = 'invk_demo_only_fictional_key_0000000000000000000';
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const HOLDINGS = {
  'e007@example.com': [
    { loanId: 1, partNumber: 'NB-001', partName: '筆記型電腦', specification: '14 吋', unit: '台', quantity: 1, outDate: day(-190), dueDate: day(-13), overdue: true },
    { loanId: 2, partNumber: 'PB-010', partName: '行動電源', specification: '', unit: '個', quantity: 1, outDate: day(-90), dueDate: null, overdue: false },
  ],
  'e012@example.com': [{ loanId: 3, partNumber: 'MN-024', partName: '24 吋螢幕', specification: '', unit: '台', quantity: 1, outDate: day(-85), dueDate: day(198), overdue: false }],
  'e013@example.com': [{ loanId: 4, partNumber: 'NB-001', partName: '筆記型電腦', specification: '14 吋', unit: '台', quantity: 1, outDate: day(-3), dueDate: day(381), overdue: false }],
};

const server = http.createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.headers.authorization !== `Bearer ${DEMO_KEY}`) return send(401, { ok: false, error: 'unauthorized' });
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/integrations/v1/ping') return send(200, { ok: true, service: 'inventory', version: '1.1.0', time: new Date().toISOString() });
  if (url.pathname === '/api/integrations/v1/holdings') {
    const email = String(url.searchParams.get('email') ?? '').toLowerCase();
    const items = HOLDINGS[email] ?? [];
    return send(200, { ok: true, email, count: items.length, items });
  }
  if (url.pathname === '/api/integrations/v1/holdings/summary') {
    return send(200, { ok: true, people: Object.entries(HOLDINGS).map(([email, items]) => ({ email, count: items.length, overdueCount: items.filter((i) => i.overdue).length })) });
  }
  return send(404, { ok: false });
});
server.listen(Number(process.env.STUB_PORT) || 5055, '0.0.0.0', () => console.log('資產來源示範服務已啟動'));
