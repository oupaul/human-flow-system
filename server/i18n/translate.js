// 把 API 回應裡的中文訊息換成畫面語言。中文是原文，所以 zh-TW 完全不處理。
// 對照表見 messages.js；查不到的訊息維持中文原文（不會變成空白或代號）。

import { MESSAGES } from './messages.js';

export const LANGUAGES = ['zh-TW', 'en', 'ja'];
const HAN_RE = /[㐀-鿿（）：、]/;
const PLACEHOLDER_RE = /\{(\d)\}/g;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const exact = new Map();
const templates = [];
for (const [zh, en, ja] of MESSAGES) {
  const entry = { en, ja };
  if (!/\{\d\}/.test(zh)) {
    if (!exact.has(zh)) exact.set(zh, entry);
    continue;
  }
  const order = [];
  const pattern = zh.split(PLACEHOLDER_RE).map((part, i) => {
    if (i % 2 === 0) return escapeRe(part);
    order.push(Number(part));
    return '([\\s\\S]*?)';
  }).join('');
  templates.push({ re: new RegExp(`^${pattern}$`), order, entry, weight: zh.replace(PLACEHOLDER_RE, '').length });
}
templates.sort((a, b) => b.weight - a.weight); // 固定文字多的樣式優先比對

export const languageOf = (req) => {
  const raw = String(req.headers?.['x-lang'] ?? '');
  return LANGUAGES.find((l) => l.toLowerCase() === raw.toLowerCase()) ?? 'zh-TW';
};

export function translate(text, lang, depth = 0) {
  if (lang === 'zh-TW' || typeof text !== 'string' || !HAN_RE.test(text) || depth > 3) return text;
  const hit = exact.get(text);
  if (hit) return hit[lang];
  for (const t of templates) {
    if (t.weight <= 3 && text.includes('、')) continue; // 太籠統的樣式不套在清單上，留給下面逐項翻譯
    const match = t.re.exec(text);
    if (!match) continue;
    const values = {};
    t.order.forEach((n, i) => { values[n] = translate(match[i + 1], lang, depth + 1); });
    return t.entry[lang].replace(PLACEHOLDER_RE, (_, n) => values[n] ?? '');
  }
  // 「甲、乙」清單或「說明：內容」：逐段翻譯
  for (const [separator, joined] of [['、', lang === 'ja' ? '、' : ', '], ['：', ': ']]) {
    if (text.includes(separator)) {
      const parts = text.split(separator);
      const translated = parts.map((p) => translate(p, lang, depth + 1));
      if (translated.some((p, i) => p !== parts[i])) return translated.join(joined);
    }
  }
  return text;
}

// 只翻譯系統產生訊息的欄位，使用者輸入的資料（原因、備註…）不碰
const MESSAGE_KEYS = new Set(['error', 'message', 'detail', 'warnings', 'errors', 'lastBackupMessage', 'lastUploadMessage', 'lastTestMessage']);

export function translateBody(value, lang, inMessage = false) {
  if (typeof value === 'string') return inMessage ? translate(value, lang) : value;
  if (Array.isArray(value)) return value.map((v) => translateBody(v, lang, inMessage));
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, translateBody(v, lang, MESSAGE_KEYS.has(k))]));
  }
  return value;
}

export function i18nMiddleware(req, res, next) {
  const lang = languageOf(req);
  if (lang === 'zh-TW') return next();
  const originalJson = res.json.bind(res);
  res.json = (body) => originalJson(translateBody(body, lang));
  next();
}
