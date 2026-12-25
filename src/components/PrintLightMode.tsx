import { useEffect } from "react";
import { useLocation } from "react-router-dom";

// 列印一律用淺色（省墨、也看得清楚）：
//   * 按「列印」或用瀏覽器列印時，列印期間暫時拿掉 dark，列印完恢復
//   * 專門的列印頁面（/print/...，薪資與薪資單）整頁一律淺色
const PrintLightMode = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    const root = document.documentElement;
    let wasDark = false;
    const before = () => { wasDark = root.classList.contains("dark"); root.classList.remove("dark"); };
    const after = () => { if (wasDark) root.classList.add("dark"); };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, []);
  useEffect(() => {
    if (!pathname.startsWith("/print/")) return;
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    // 主題元件會在畫面載入後才把 dark 套上去，所以不只移除一次，而是持續監看到離開這個頁面為止
    const strip = () => { if (root.classList.contains("dark")) root.classList.remove("dark"); };
    strip();
    const observer = new MutationObserver(strip);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => { observer.disconnect(); if (wasDark) root.classList.add("dark"); };
  }, [pathname]);
  return null;
};

export default PrintLightMode;
