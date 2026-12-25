// 深色模式檢查（對示範環境 scripts/demo/up.sh 跑）：用深色主題逐頁開啟，
//   1. 掃描頁面上每一段文字，算文字色與實際背景色的對比度，低於標準（一般字 4.5、大字 3）的列出來
//   2. 找出「亮色大面積背景」（深色模式下不該出現的白塊，.light-surface 與圖片除外）
//   3. 存下每頁截圖到 DARK_OUT（預設 /tmp/dark-audit），供人工檢視
// 用法：node scripts/dark/audit.mjs [頁面關鍵字]
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const BASE = process.env.DEMO_URL || 'http://localhost:18080';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = process.env.DARK_OUT || '/tmp/dark-audit';
const MODE = process.env.THEME || 'dark';
const only = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });

const PAGES = {
  admin: ['/', '/employees', '/departments', '/leave-management', '/leave-management?tab=overtime', '/leave-management?tab=balance', '/schedule', '/documents', '/checklists', '/training', '/attendance-records', '/attendance-review', '/imports', '/payroll', '/bonus', '/seniority-benefits', '/reports', '/accounts', '/accounts?tab=permissions', '/audit-logs', '/online-users', '/system-status', '/settings?tab=notify', '/settings?tab=approval', '/settings?tab=backup', '/settings?tab=integrations', '/settings?tab=branding', '/punch', '/help'],
  employee: ['/my', '/my/attendance', '/my/payslips', '/my/help'],
  guest: ['/login'],
};
const USERS = { admin: 'admin', employee: 'e004@example.com' };

async function login(username) {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Demo-pass-123' }) });
  return (await res.json()).token;
}

// 在頁面裡執行：回傳低對比文字與亮色大面積背景
const analyze = () => {
  const parse = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const bgOf = (el) => {
    const stack = [];
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; } }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    const rootBg = parse(getComputedStyle(document.body).backgroundColor);
    if (rootBg && rootBg.a >= 1) base = rootBg;
    for (let i = stack.length - 1; i >= 0; i--) base = blend(stack[i], base);
    return base;
  };
  const sel = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}`;
  const low = []; const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent.trim(); const el = node.parentElement;
    if (!text || !el || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
    const rect = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (rect.width < 2 || rect.height < 2 || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.3) continue;
    if (el.closest('.light-surface, svg')) continue;
    const fg = parse(cs.color); if (!fg) continue;
    const bg = bgOf(el); const color = blend(fg, bg);
    const l1 = lum(color); const l2 = lum(bg); const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const size = parseFloat(cs.fontSize); const bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    if (ratio < need) { const key = `${sel(el)}|${text.slice(0, 20)}`; if (!seen.has(key)) { seen.add(key); low.push({ ratio: Math.round(ratio * 10) / 10, need, text: text.slice(0, 30), el: sel(el) }); } }
  }
  const blobs = []; const seenBlob = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.light-surface, svg, img, canvas, iframe, [data-sonner-toaster]')) continue;
    const cs = getComputedStyle(el); const c = parse(cs.backgroundColor);
    if (!c || c.a < 0.6) continue;
    const rect = el.getBoundingClientRect(); if (rect.width * rect.height < 3000) continue;
    if (lum(c) > 0.55) { const key = sel(el); if (!seenBlob.has(key)) { seenBlob.add(key); blobs.push({ el: key, size: `${Math.round(rect.width)}x${Math.round(rect.height)}`, bg: cs.backgroundColor }); } }
  }
  return { low: low.sort((a, b) => a.ratio - b.ratio).slice(0, 12), lowCount: low.length, blobs: blobs.slice(0, 8) };
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--lang=zh-TW'] });
let problems = 0;
for (const [role, paths] of Object.entries(PAGES)) {
  const token = role === 'guest' ? null : await login(USERS[role]);
  for (const p of paths) {
    if (only && !p.includes(only)) continue;
    const page = await browser.newPage();
    await page.setViewport({ width: 1360, height: 900, deviceScaleFactor: 1 });
    await page.evaluateOnNewDocument((t, mode) => { if (t) localStorage.setItem('hrms_token', t); localStorage.setItem('i18nextLng', 'zh-TW'); localStorage.setItem('hrms-theme', mode); }, token, MODE);
    try {
      await page.goto(`${BASE}${p}`, { waitUntil: 'networkidle2', timeout: 45000 });
      await new Promise((r) => setTimeout(r, 1200));
      const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      const result = await page.evaluate(analyze);
      const height = await page.evaluate(() => { const m = document.querySelector('main'); return m ? Math.min(m.scrollHeight + 90, 2600) : 900; });
      await page.setViewport({ width: 1360, height: height, deviceScaleFactor: 1 });
      await new Promise((r) => setTimeout(r, 300));
      await page.screenshot({ path: path.join(OUT, `${role}${p.replace(/[/?=&]/g, '_')}.png`) });
      const bad = result.lowCount + result.blobs.length;
      problems += bad;
      console.log(`${bad === 0 ? '✓' : '✗'} ${role}${p}  ${MODE === 'dark' && !dark ? '（沒有進入深色！）' : ''} 低對比 ${result.lowCount}、亮色大面積 ${result.blobs.length}`);
      for (const l of result.low.slice(0, 6)) console.log(`    對比 ${l.ratio}（需要 ${l.need}）「${l.text}」 ${l.el}`);
      for (const b of result.blobs.slice(0, 4)) console.log(`    亮色背景 ${b.size} ${b.el} ${b.bg}`);
    } catch (error) { console.log(`✗ ${role}${p}：${error.message}`); problems += 1; }
    await page.close();
  }
}
await browser.close();
console.log(problems === 0 ? '\n全部通過' : `\n共 ${problems} 個問題；截圖在 ${OUT}`);
