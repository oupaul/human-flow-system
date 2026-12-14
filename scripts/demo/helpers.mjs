// 截圖用的小工具
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 點含指定文字的按鈕、連結或分頁
export const clickText = async (page, text, selector = 'button, a, [role="tab"], [role="combobox"]') => {
  const handle = await page.evaluateHandle((t, sel) => [...document.querySelectorAll(sel)].find((el) => el.textContent.trim().includes(t)), text, selector);
  const el = handle.asElement();
  if (!el) throw new Error(`找不到含「${text}」的元素`);
  await el.click();
  await sleep(700);
};
