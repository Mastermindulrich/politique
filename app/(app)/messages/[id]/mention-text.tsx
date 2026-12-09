import Link from "next/link";
import { Fragment } from "react";

/**
 * A message's text with the @handles of the conversation's members picked out, as on WhatsApp:
 * bold, in the group's green (white on the viewer's own green bubbles), and a tap opens the profile.
 * Anything else that looks like a mention stays plain text.
 */
export function MentionText({ text, handles, mine }: { text: string; handles: Set<string>; mine: boolean }) {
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
