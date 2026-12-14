// 使用手冊：Markdown 放在 docs/manual/<employee|hr>/*.md，檔名開頭的數字決定章節順序；每個檔案是一章，第一行 # 是章名。
// 說明頁與 PDF 產生器（scripts/manual/build-pdf.mjs）用同一套標題錨點規則（slugify），手冊裡的 (#章名) 連結兩邊都能用。
export type ManualId = "employee" | "manager" | "hr" | "admin";
export interface ManualHeading { level: 1 | 2; text: string; id: string }
export interface ManualChapter { key: string; title: string; id: string; markdown: string; headings: ManualHeading[]; plain: string }

export const slugify = (text: string) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/g, "-");

const employeeFiles = import.meta.glob("../../docs/manual/employee/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const managerFiles = import.meta.glob("../../docs/manual/manager/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const adminFiles = import.meta.glob("../../docs/manual/admin/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const hrFiles = import.meta.glob("../../docs/manual/hr/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const parse = (files: Record<string, string>): ManualChapter[] =>
  Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, markdown]) => {
      const headings: ManualHeading[] = [];
      for (const line of markdown.split("\n")) {
        const m = /^(#{1,2}) (.+)$/.exec(line);
        if (m) headings.push({ level: m[1].length as 1 | 2, text: m[2].trim(), id: slugify(m[2]) });
      }
      const title = headings.find((h) => h.level === 1)?.text ?? path;
      const plain = markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/[#>*`|]/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
      return { key: path.split("/").pop() ?? path, title, id: slugify(title), markdown, headings, plain };
    });

export const MANUALS: Record<ManualId, { title: string; chapters: ManualChapter[]; pdf: string }> = {
  employee: { title: "員工手冊", chapters: parse(employeeFiles), pdf: "/manual/employee-manual.pdf" },
  manager: { title: "主管手冊", chapters: parse(managerFiles), pdf: "/manual/manager-manual.pdf" },
  hr: { title: "人資手冊", chapters: parse(hrFiles), pdf: "/manual/hr-manual.pdf" },
  admin: { title: "管理員手冊", chapters: parse(adminFiles), pdf: "/manual/admin-manual.pdf" },
};
