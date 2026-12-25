// 深色模式的狀態色對照：掃描 src 裡實際用到的 Tailwind 調色盤 class（bg-red-50、text-amber-800、border-green-300、hover:bg-red-50…），
// 為每一個產生「深色模式下」的對應樣式，輸出到 src/styles/dark-palette.css（由 index.css 匯入）。
//   淡色底（-50～-400）→ 同色系的半透明底；深色字（-500～-900）→ 較亮的同色系；淺色邊框 → 半透明同色系邊框
//   灰、石板色（gray／slate…）→ 跟著主題的背景、邊框與文字色；bg-white／text-black → 卡片色／前景色
//   不在 .light-surface（永遠維持白底的文件，例如薪資單）裡面
// 用法：node scripts/dark/generate-dark-palette.mjs          重新產生
//       node scripts/dark/generate-dark-palette.mjs --check  檢查檔案是不是最新（不是就失敗，npm test 會呼叫）
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const colors = require('tailwindcss/colors');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'src', 'styles', 'dark-palette.css');
const NEUTRAL = new Set(['gray', 'slate', 'zinc', 'stone', 'neutral']);
const HUES = ['red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose', ...NEUTRAL];

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(tsx|ts)$/.test(e.name) ? [path.join(dir, e.name)] : []));
const source = walk(path.join(ROOT, 'src')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');

const re = new RegExp(`(?<![\\w-])(hover:)?(bg|text|border|ring|divide)-(${HUES.join('|')})-(\\d{2,3})(?:/(\\d{1,3}))?(?![\\w-])`, 'g');
const used = new Map();
for (const m of source.matchAll(re)) used.set(m[0], { hover: !!m[1], prop: m[2], hue: m[3], step: Number(m[4]), opacity: m[5] ? Number(m[5]) / 100 : 1 });
const white = new Set();
for (const m of source.matchAll(/(?<![\w-])(bg-white(?:\/\d{1,3})?|text-black|hover:bg-white)(?![\w-])/g)) white.add(m[1]);

const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgba = (hex, a) => { const [r, g, b] = rgb(hex); return `rgb(${r} ${g} ${b} / ${Math.round(a * 1000) / 1000})`; };
const esc = (cls) => cls.replace(/([:/.\[\]%])/g, '\\$1');
// 排除：永遠白底的文件（.light-surface）與永遠深色的底（.bg-hrms-primary：側邊選單、員工入口標題列、部門卡片標題）
const sel = (cls, hover) => `.dark ${hover ? `.${esc(cls)}:hover` : `.${esc(cls)}`}:not(.light-surface):not(.light-surface *):not(.bg-hrms-primary *)`;

const TEXT_STEP = { 500: 400, 600: 400, 700: 300, 800: 200, 900: 100 };
const NEUTRAL_TEXT = { 300: '#475569', 400: '#64748b', 500: '#94a3b8', 600: '#cbd5e1', 700: '#e2e8f0', 800: '#f1f5f9', 900: '#f8fafc' };
const TINT_BG = { 50: 0.10, 100: 0.16, 200: 0.24 };   // 300 以上多半是實心的小色點／徽章，維持原色
const TINT_BORDER = { 100: 0.18, 200: 0.26, 300: 0.4, 400: 0.55 };
const alphaWith = (base, opacity) => base * (0.4 + 0.6 * opacity);

const rules = [];
for (const [cls, u] of [...used].sort((a, b) => a[0].localeCompare(b[0]))) {
  const { hover, prop, hue, step, opacity } = u;
  let decl = null;
  if (NEUTRAL.has(hue)) {
    if (prop === 'bg') {
      if (step === 50) decl = `background-color: hsl(var(--muted) / ${0.5 * opacity})`;
      else if (step === 100) decl = `background-color: hsl(var(--background) / ${opacity})`;
      else if (step === 200) decl = `background-color: hsl(var(--muted) / ${opacity})`;
      else if (step === 300) decl = `background-color: rgb(255 255 255 / ${0.16 * opacity})`;
      else if (step === 400) decl = `background-color: rgb(255 255 255 / ${0.28 * opacity})`;
    } else if (prop === 'text') {
      if (NEUTRAL_TEXT[step]) decl = `color: ${NEUTRAL_TEXT[step]}`;
    } else {
      const color = step <= 200 ? 'hsl(var(--border))' : step === 300 ? 'rgb(255 255 255 / 0.18)' : step === 400 ? 'rgb(255 255 255 / 0.28)' : null;
      if (color) decl = prop === 'ring' ? `--tw-ring-color: ${color}` : prop === 'divide' ? null : `border-color: ${color}`;
    }
  } else {
    const base = colors[hue];
    if (prop === 'bg' && TINT_BG[step]) decl = `background-color: ${rgba(base[500], alphaWith(TINT_BG[step], opacity))}`;
    else if (prop === 'text' && TEXT_STEP[step]) decl = `color: ${base[TEXT_STEP[step]]}`;
    else if ((prop === 'border' || prop === 'ring') && TINT_BORDER[step]) decl = prop === 'ring' ? `--tw-ring-color: ${rgba(base[500], TINT_BORDER[step])}` : `border-color: ${rgba(base[500], TINT_BORDER[step])}`;
  }
  if (decl) rules.push(`${sel(cls, hover)} { ${decl}; }`);
}
for (const cls of [...white].sort()) {
  const hover = cls.startsWith('hover:');
  const name = hover ? cls.slice(6) : cls;
  const op = /\/(\d+)$/.exec(name);
  if (name.startsWith('text-black')) rules.push(`${sel(name, false)} { color: hsl(var(--foreground)); }`);
  else rules.push(`${sel(cls, hover)} { background-color: hsl(var(--card)${op ? ` / ${Number(op[1]) / 100}` : ''}); }`);
}

const header = `/* 由 scripts/dark/generate-dark-palette.mjs 產生，請勿手動修改。新增了調色盤顏色的 class 後，執行 npm run dark:palette 重新產生。 */\n`;
const css = `${header}${rules.join('\n')}\n`;
if (process.argv.includes('--check')) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (current !== css) { console.error('深色模式的狀態色對照已過期：請執行 npm run dark:palette 後一起 commit'); process.exit(1); }
  console.log(`深色模式狀態色對照是最新的（${rules.length} 條）`);
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, css);
  console.log(`已產生 ${path.relative(ROOT, OUT)}：${rules.length} 條（掃描到 ${used.size} 種調色盤寫法、${white.size} 種白／黑）`);
}
