import Link from "next/link";
import type { TextEntity } from "@/lib/types";

const TOKEN = /(https?:\/\/[^\s<]+[^\s<.,;:!?)"'])|((?:^|[^\w])#[\p{L}\p{N}_]{2,50})|((?:^|[^\w])@[a-z0-9_]{3,20})/giu;

const linkCls = "text-green-deep hover:underline";

function urlLink(key: number, raw: string) {
  const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let label = raw.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  if (label.length > 40) label = label.slice(0, 37) + "…";
  return (
    <a key={key} href={href} target="_blank" rel="noopener noreferrer nofollow" className={linkCls}>
      {label}
    </a>
  );
}

/**
 * Renders post text with clickable links, #hashtags and @mentions. Server-safe.
 *
 * With `entities` (found on the server by twitter-text, X's open-source parser) the ranges are
 * drawn as given, which also catches bare domains like "gouv.ci". Without them (a post just
 * written or edited on this screen) a simpler pattern is used.
 */
export function PostText({ text, className = "", entities }: { text: string; className?: string; entities?: TextEntity[] }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  let k = 0;
  if (entities && entities.length) {
    for (const e of [...entities].sort((a, b) => a.start - b.start)) {
      if (e.start < last || e.end > text.length) continue;
      if (e.start > last) out.push(text.slice(last, e.start));
      const raw = text.slice(e.start, e.end);
      if (e.kind === "url") out.push(urlLink(k++, raw));
      else if (e.kind === "hashtag")
        out.push(<Link key={k++} href={`/t/${encodeURIComponent(e.value.toLowerCase())}`} className={linkCls}>{raw}</Link>);
      else out.push(<Link key={k++} href={`/u/${e.value.toLowerCase()}`} className={linkCls}>{raw}</Link>);
      last = e.end;
    }
  } else {
    for (const m of text.matchAll(TOKEN)) {
      const start = m.index ?? 0;
      let token = m[0];
      let lead = "";
      if (!m[1] && /^[^\w#@]/.test(token)) {
        lead = token[0];
        token = token.slice(1);
      }
      if (start + lead.length > last) out.push(text.slice(last, start + lead.length));
      if (m[1]) out.push(urlLink(k++, token));
      else if (token.startsWith("#"))
        out.push(<Link key={k++} href={`/t/${encodeURIComponent(token.slice(1).toLowerCase())}`} className={linkCls}>{token}</Link>);
      else out.push(<Link key={k++} href={`/u/${token.slice(1).toLowerCase()}`} className={linkCls}>{token}</Link>);
      last = start + m[0].length;
    }
  }
  if (last < text.length) out.push(text.slice(last));
  return <p className={`post-text whitespace-pre-wrap break-words text-[15px] leading-snug ${className}`}>{out}</p>;
}
