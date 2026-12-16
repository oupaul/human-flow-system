// 使用手冊的畫面截圖：登入示範環境（scripts/demo/up.sh，全部是虛構資料），依 shots.mjs 的清單逐一截圖，存到 public/manual/images/。
// 用法：node scripts/demo/screenshots.mjs [名稱關鍵字]   只重拍名稱含關鍵字的；不給就全部重拍
// 需要 Google Chrome（預設路徑可用環境變數 CHROME 覆寫）與 puppeteer-core（devDependency）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { SHOTS, ACCOUNTS, setup } from './shots.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'public', 'manual', 'images');
const BASE = process.env.DEMO_URL || 'http://localhost:18080';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const only = process.argv[2];

async function api(token, method, p, body) {
  const res = await fetch(`${BASE}/api${p}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${JSON.stringify(data)?.slice(0, 160)}`);
  return data;
}
const tokenOf = async (who) => (await api(null, 'POST', '/auth/login', { username: ACCOUNTS[who].username, password: 'Demo-pass-123' })).token;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--lang=zh-TW'] });
const tokens = {};
await setup({ api, tokenOf, tokens });

let done = 0;
for (const shot of SHOTS) {
  if (only && !`${shot.role}/${shot.name}`.includes(only)) continue;
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: shot.width ?? 1360, height: shot.height ?? 860, deviceScaleFactor: 1.5 });
    if (shot.role !== 'guest') {
      tokens[shot.role] ??= await tokenOf(shot.role);
      await page.evaluateOnNewDocument((t) => { localStorage.setItem('hrms_token', t); localStorage.setItem('i18nextLng', 'zh-TW'); }, tokens[shot.role]);
    } else await page.evaluateOnNewDocument(() => localStorage.setItem('i18nextLng', 'zh-TW'));
    await page.goto(`${BASE}${shot.path}`, { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise((r) => setTimeout(r, shot.wait ?? 700));
    if (shot.run) await shot.run(page, { api, tokens });
    // 整頁截圖：側邊欄版面的內容在 <main> 裡捲動，所以直接把視窗拉高到內容的高度
    if (shot.fullPage && !shot.selector) {
      const height = await page.evaluate(() => { const m = document.querySelector('main'); return m ? m.scrollHeight + m.getBoundingClientRect().top : document.documentElement.scrollHeight; });
      await page.setViewport({ width: shot.width ?? 1360, height: Math.min(Math.ceil(height) + 24, 4200), deviceScaleFactor: 1.5 });
      await new Promise((r) => setTimeout(r, 500));
    }
    const file = path.join(OUT, shot.role.replace(/\d+$/, ''), `${shot.name}.jpg`);   // employee2 也放在 employee/
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await (shot.selector ? (await page.$(shot.selector)) : page).screenshot({ path: file, type: 'jpeg', quality: 82, fullPage: false });
    if (shot.cleanup) await shot.cleanup({ api, tokens });
    done += 1;
    console.log(`✓ ${shot.role}/${shot.name}`);
  } catch (error) {
    console.log(`✗ ${shot.role}/${shot.name}：${error.message}`);
  } finally { await page.close(); }
}
await browser.close();
console.log(`完成 ${done} 張 → ${OUT}`);
