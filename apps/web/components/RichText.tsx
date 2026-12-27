import { Fragment, type ReactNode } from "react";

function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((t, i) => {
    if (t.startsWith("**") && t.endsWith("**") && t.length > 4) return <strong key={i} className="font-semibold">{t.slice(2, -2)}</strong>;
    if (t.startsWith("`") && t.endsWith("`") && t.length > 2) return <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{t.slice(1, -1)}</code>;
    return <Fragment key={i}>{t}</Fragment>;
  });
}

/** Tiny markdown-ish renderer: paragraphs, line breaks, bullet/numbered lists, **bold**, `code`. */
export function RichText({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const bullet = /^\s*[-*•]\s+(.*)/, num = /^\s*\d+[.)]\s+(.*)/;
    if (bullet.test(line) || num.test(line)) {
      const ordered = num.test(line); const re = ordered ? num : bullet; const items: string[] = [];
      while (i < lines.length && re.test(lines[i])) { items.push(lines[i].match(re)![1]); i++; }
      const L = ordered ? "ol" : "ul";
      out.push(<L key={out.length} className={`my-1.5 space-y-1 pl-5 ${ordered ? "list-decimal" : "list-disc"} marker:text-muted-foreground`}>{items.map((t, k) => <li key={k}>{inline(t)}</li>)}</L>);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !bullet.test(lines[i]) && !num.test(lines[i])) para.push(lines[i++]);
    out.push(<p key={out.length} className="my-1.5 first:mt-0 last:mb-0">{para.map((t, k) => <Fragment key={k}>{k > 0 && <br />}{inline(t)}</Fragment>)}</p>);
  }
  return <div className="break-words">{out}</div>;
}
