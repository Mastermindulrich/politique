import Link from "next/link";
import { Fragment } from "react";

/** A link in a message: the same pattern as link previews (lib/link-preview.ts firstUrl). */
const URL_SPLIT = /(https?:\/\/[^\s<]+[^\s<.,;:!?)"'])/gi;
const OWN_HOST = /^https?:\/\/(www\.)?politique-ci\.com(\/[^\s]*)?$/i;

/** A POLITIQUE address opens inside the app; any other in a new tab, without telling it where from. */
export function MessageLink({ href, mine }: { href: string; mine: boolean }) {
  const own = OWN_HOST.exec(href);
  const cls = `underline underline-offset-2 ${mine ? "text-white decoration-white/60" : "text-green-deep decoration-green/40"}`;
  if (own) return <Link href={own[2] || "/"} className={cls}>{href}</Link>;
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc" className={cls}>{href}</a>;
}

function Mentions({ text, handles, mine }: { text: string; handles: Set<string>; mine: boolean }) {
  if (!handles.size || !text.includes("@")) return <>{text}</>;
  const parts = text.split(/(@[A-Za-z0-9_]{2,30})/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("@") && handles.has(p.slice(1).toLowerCase()) ? (
          <Link key={i} href={`/u/${p.slice(1)}`} className={`font-semibold ${mine ? "text-white underline decoration-white/50 underline-offset-2" : "text-green-deep"}`}>
            {p}
          </Link>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * A message's text with the @handles of the conversation's members picked out, as on WhatsApp:
 * bold, in the group's green (white on the viewer's own green bubbles), and a tap opens the profile.
 * Anything else that looks like a mention stays plain text. Links can be tapped: a shared post or
 * page of POLITIQUE opens in the app (and gets its card under the bubble, link-card.tsx).
 */
export function MentionText({ text, handles, mine }: { text: string; handles: Set<string>; mine: boolean }) {
  if (!/https?:\/\//i.test(text)) return <Mentions text={text} handles={handles} mine={mine} />;
  const parts = text.split(URL_SPLIT);
  return (
    <>
      {parts.map((p, i) => (i % 2 === 1 ? <MessageLink key={i} href={p} mine={mine} /> : <Mentions key={i} text={p} handles={handles} mine={mine} />))}
    </>
  );
}
