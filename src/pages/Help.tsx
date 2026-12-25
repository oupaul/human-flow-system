import { ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Download, Printer, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { MANUALS, ManualId, slugify } from "@/lib/manuals";

// 把標題的子節點攤平成純文字，產生和 PDF 一樣的錨點 id
const textOf = (node: ReactNode): string => (Array.isArray(node) ? node.map(textOf).join("") : typeof node === "string" ? node : typeof node === "number" ? String(node) : "");

// 使用說明：依角色顯示手冊（員工／主管只看員工手冊；人資與管理員另有人資手冊）。內容來自 docs/manual/，與 PDF 同源。
const Help = () => {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const available: ManualId[] = user?.role === "admin" ? ["admin", "hr", "manager", "employee"] : user?.role === "hr" ? ["hr", "manager", "employee"] : user?.role === "manager" ? ["manager", "employee"] : ["employee"];
  const [manualId, setManualId] = useState<ManualId>(available[0]);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [query, setQuery] = useState("");
  const [pendingAnchor, setPendingAnchor] = useState<string | null>(null);
  const manual = MANUALS[manualId];
  const chapter = manual.chapters[Math.min(chapterIndex, manual.chapters.length - 1)];

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return manual.chapters.flatMap((c, index) => {
      const at = c.plain.toLowerCase().indexOf(q);
      if (at < 0 && !c.title.toLowerCase().includes(q)) return [];
      const from = Math.max(0, at - 24);
      return [{ index, title: c.title, snippet: at < 0 ? "" : `${from > 0 ? "…" : ""}${c.plain.slice(from, at + 60).replace(/\s+/g, " ")}…` }];
    });
  }, [query, manual]);

  // 點到其他章的連結：先換章，等畫面更新後再捲到錨點
  useEffect(() => {
    if (!pendingAnchor) return;
    document.getElementById(pendingAnchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setPendingAnchor(null);
  }, [pendingAnchor, chapter]);
  const goAnchor = (id: string) => {
    const index = manual.chapters.findIndex((c) => c.id === id || c.headings.some((h) => h.id === id));
    if (index >= 0) setChapterIndex(index);
    setPendingAnchor(id);
  };
  const openChapter = (index: number) => { setChapterIndex(index); setQuery(""); window.scrollTo({ top: 0 }); };

  const heading = (Tag: "h1" | "h2" | "h3") => ({ children }: { children?: ReactNode }) => <Tag id={slugify(textOf(children))}>{children}</Tag>;

  return (
    <div className="space-y-4 print:space-y-0">
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div>
          <h2 className="text-2xl font-bold">{t("help.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("help.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {available.length > 1 && available.map((id) => (
            <Button key={id} size="sm" variant={id === manualId ? "default" : "outline"} onClick={() => { setManualId(id); setChapterIndex(0); setQuery(""); }}>{MANUALS[id].title}</Button>
          ))}
          <Button size="sm" variant="outline" asChild><a href={manual.pdf} target="_blank" rel="noreferrer"><Download className="mr-1 h-4 w-4" />{t("help.pdf")}</a></Button>
          <Button size="sm" variant="outline" onClick={() => window.print()}><Printer className="mr-1 h-4 w-4" />{t("help.print")}</Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <aside className="space-y-3 print:hidden lg:sticky lg:top-4 lg:self-start">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-8" placeholder={t("help.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {query.trim() ? (
            <ul className="space-y-1 text-sm">
              {results.length === 0 && <li className="text-muted-foreground">{t("help.noResults")}</li>}
              {results.map((r) => (
                <li key={r.index}><button type="button" className="w-full rounded-md p-2 text-left hover:bg-muted" onClick={() => openChapter(r.index)}><span className="font-medium">{r.title}</span>{r.snippet && <span className="block text-xs text-muted-foreground">{r.snippet}</span>}</button></li>
              ))}
            </ul>
          ) : (
            <nav className="space-y-0.5 text-sm">
              {manual.chapters.map((c, index) => (
                <div key={c.key}>
                  <button type="button" className={`w-full rounded-md px-2 py-1.5 text-left ${index === chapterIndex ? "bg-primary/10 font-semibold text-primary" : "hover:bg-muted"}`} onClick={() => openChapter(index)}>{index + 1}. {c.title}</button>
                  {index === chapterIndex && (
                    <ul className="ml-4 border-l pl-2">
                      {c.headings.filter((h) => h.level === 2).map((h) => <li key={h.id}><button type="button" className="w-full py-0.5 text-left text-xs text-muted-foreground hover:text-foreground" onClick={() => goAnchor(h.id)}>{h.text}</button></li>)}
                    </ul>
                  )}
                </div>
              ))}
            </nav>
          )}
        </aside>

        <Card className="print:border-0 print:shadow-none">
          <CardContent className="p-6">
            <article className="prose prose-slate dark:prose-invert max-w-none prose-img:rounded-md prose-img:border prose-table:text-sm prose-blockquote:font-normal prose-blockquote:not-italic [&_blockquote_p]:before:content-none [&_blockquote_p]:after:content-none">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  h1: heading("h1"), h2: heading("h2"), h3: heading("h3"),
                  a: ({ href, children }) => href?.startsWith("#")
                    ? <a href={href} onClick={(e) => { e.preventDefault(); goAnchor(decodeURIComponent(href.slice(1))); }}>{children}</a>
                    : <a href={href} target="_blank" rel="noreferrer">{children}</a>,
                  img: ({ src, alt }) => <img src={src} alt={alt ?? ""} loading="lazy" />,
                }}
              >{chapter.markdown}</ReactMarkdown>
            </article>
            <div className="mt-8 flex justify-between border-t pt-4 print:hidden">
              <Button variant="outline" disabled={chapterIndex === 0} onClick={() => openChapter(chapterIndex - 1)}>{t("help.prev")}</Button>
              <Button variant="outline" disabled={chapterIndex >= manual.chapters.length - 1} onClick={() => openChapter(chapterIndex + 1)}>{t("help.next")}</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default Help;
