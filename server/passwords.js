// 臨時密碼：新增帳號與重設密碼一律用隨機值（不再用員工編號），只在當次回應顯示給操作者，
// 帳號標記為「首次登入須修改密碼」。
import crypto from 'crypto';

// 排除容易看錯的字元（0/O、1/l/I）
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export const randomPassword = (length = 12) => Array.from({ length }, () => CHARS[crypto.randomInt(CHARS.length)]).join('');
