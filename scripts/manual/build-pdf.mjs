// 把 docs/manual 的 Markdown 產生成 PDF：public/manual/employee-manual.pdf、hr-manual.pdf
// 用法：node scripts/manual/build-pdf.mjs [employee|manager|hr|admin]    需要 Google Chrome（路徑可用環境變數 CHROME 覆寫）
// 圖片來自 public/manual/images（用 scripts/demo/screenshots.mjs 重拍）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { marked } from 'marked';
import puppeteer from 'puppeteer-core';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MANUALS = { employee: '員工手冊', manager: '主管手冊', hr: '人資手冊', admin: '管理員手冊' };
const only = process.argv[2];

// 與 src/lib/manuals.ts 的 slugify 相同，連結 (#章名) 才會對得上
const slugify = (text) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-');
const plainText = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

const css = `
@page { size: A4; margin: 18mm 16mm 20mm; }
* { box-sizing: border-box; }
body { font-family: -apple-system, 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif; color: #1f2937; font-size: 10.5pt; line-height: 1.7; }
h1 { font-size: 20pt; border-bottom: 2px solid #1e3a8a; padding-bottom: 6px; margin: 0 0 14px; color: #1e3a8a; page-break-before: always; }
h2 { font-size: 14pt; margin: 22px 0 8px; color: #1e3a8a; }
h3 { font-size: 11.5pt; margin: 16px 0 6px; }
p, li { orphans: 3; widows: 3; }
table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 9.5pt; page-break-inside: avoid; }
th, td { border: 1px solid #cbd5e1; padding: 5px 8px; text-align: left; vertical-align: top; }
th { background: #eff3fb; }
blockquote { margin: 10px 0; padding: 6px 12px; border-left: 4px solid #f59e0b; background: #fffbeb; color: #78350f; }
code { background: #f1f5f9; padding: 1px 4px; border-radius: 3px; font-size: 9.5pt; }
img { max-width: 100%; max-height: 190mm; border: 1px solid #d1d5db; border-radius: 4px; margin: 8px 0; display: block; }
a { color: #1d4ed8; text-decoration: none; }
.cover { height: 235mm; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; }
.cover h1 { all: unset; font-size: 36pt; font-weight: 700; color: #1e3a8a; line-height: 1.3; }
.cover p { font-size: 13pt; color: #64748b; margin-top: 12px; }
.toc { page-break-before: always; }
.toc h2 { font-size: 18pt; margin-top: 0; }
.toc ol { list-style: none; padding: 0; }
.toc li { padding: 3px 0; border-bottom: 1px dotted #cbd5e1; }
.toc li.sub { padding-left: 22px; font-size: 9.5pt; color: #475569; border: 0; padding-top: 0; padding-bottom: 0; }
`;

async function build(id, browser) {
  const dir = path.join(ROOT, 'docs', 'manual', id);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  const toc = [];
  const body = files.map((f, index) => {
    const md = fs.readFileSync(path.join(dir, f), 'utf8');
    const renderer = new marked.Renderer();
    renderer.heading = function ({ tokens, depth }) {
      const html = this.parser.parseInline(tokens);
      const text = plainText(html);
      if (depth === 1) toc.push({ level: 1, text: `${index + 1}. ${text}` });
      if (depth === 2) toc.push({ level: 2, text });
      return `<h${depth} id="${slugify(text)}">${depth === 1 ? `${index + 1}. ` : ''}${html}</h${depth}>`;
    };
    return `<section>${marked.parse(md, { renderer, gfm: true })}</section>`;
  }).join('\n');
  const today = new Date().toISOString().slice(0, 10);
  const html = `<!doctype html><html lang="zh-TW"><head><meta charset="utf-8"><base href="${pathToFileURL(path.join(ROOT, 'public') + '/').href}"><style>${css}</style></head><body>
<div class="cover"><h1>人事管理系統<br>${MANUALS[id]}</h1><p>版本日期 ${today}</p></div>
<div class="toc"><h2>目錄</h2><ol>${toc.filter((t) => t.level === 1 || true).map((t) => `<li class="${t.level === 2 ? 'sub' : ''}">${t.text}</li>`).join('')}</ol></div>
${body.replace(/src="\/manual\//g, `src="${pathToFileURL(path.join(ROOT, 'public', 'manual')).href}/`)}
</body></html>`;
  const tmp = path.join(process.env.CLAUDE_JOB_DIR ?? ROOT, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const htmlFile = path.join(tmp, `manual-${id}.html`);
  fs.writeFileSync(htmlFile, html);
  const page = await browser.newPage();
  await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'networkidle0', timeout: 60000 });
  const out = path.join(ROOT, 'public', 'manual', `${id}-manual.pdf`);
  await page.pdf({
    path: out, format: 'A4', printBackground: true, displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate: `<div style="width:100%;font-size:8px;color:#94a3b8;text-align:center">人事管理系統 ${MANUALS[id]} ・ <span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
    margin: { top: '18mm', bottom: '20mm', left: '16mm', right: '16mm' },
  });
  await page.close();
  console.log(`✓ ${id} → ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--allow-file-access-from-files'] });
for (const id of Object.keys(MANUALS)) if (!only || only === id) await build(id, browser);
await browser.close();
