"use client";

import { Avatar } from "@/app/components/ui/avatar";
import { Sheet } from "@/app/components/ui/sheet";
import { groupWords } from "@/lib/i18n-groups";
import type { FeedPost } from "@/lib/types";

type Person = FeedPost["author"];

/**
 * WhatsApp's "Message info" for one of the viewer's messages: who has read it and when, who has
 * it on their phone, who has not received it yet. Read times only show when the viewer sends read
 * receipts themselves, and only for members who send theirs (read_receipt_at, migration 0017).
 */
export function MessageInfo({ at, people, reads, delivered, receipts, lang, onClose }: {
  at: string;
  people: Person[];
  reads: Record<string, string | null>;
  delivered: Record<string, string | null>;
  receipts: boolean;
  lang: "fr" | "en";
  onClose: () => void;
}) {
  const g = groupWords(lang);
  const reached = (mark: string | null | undefined) => Boolean(mark && mark >= at);
  const when = (iso: string) => {
    const d = new Date(iso);
    const today = new Date().toDateString() === d.toDateString();
    const time = d.toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-GB", { hour: "2-digit", minute: "2-digit" });
    return today ? time : `${d.toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short" })}, ${time}`;
  };
  const read = receipts ? people.filter((p) => reached(reads[p.id])) : [];
  const got = people.filter((p) => !read.includes(p) && (reached(delivered[p.id]) || reached(reads[p.id])));
  const waiting = people.filter((p) => !read.includes(p) && !got.includes(p));
  const row = (p: Person, mark: string | null) => (
    <li key={p.id} className="flex min-h-[52px] items-center gap-3 px-5 py-2">
      <Avatar src={p.avatar_url} name={p.display_name} size={38} />
      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{p.display_name}</span>
      {mark && <span className="flex-none text-[13px] text-muted">{when(mark)}</span>}
    </li>
  );
  const section = (title: string, tone: string, items: Person[], mark: (p: Person) => string | null) =>
    items.length > 0 && (
      <section className="mt-2">
        <h3 className={`px-5 pb-1 pt-2 text-[13px] font-bold uppercase tracking-wide ${tone}`}>{title}</h3>
        <ul>{items.map((p) => row(p, mark(p)))}</ul>
      </section>
    );
  return (
    <Sheet open onClose={onClose} label={g.messageInfo}>
      <div className="pb-3">
        <h2 className="px-5 pb-1 pt-1 text-center font-display text-lg font-bold">{g.messageInfo}</h2>
        {section(g.readBy, "text-green-deep", read, (p) => reads[p.id] ?? null)}
        {section(g.deliveredTo, "text-muted", got, (p) => delivered[p.id] ?? null)}
        {section(g.waiting, "text-muted", waiting, () => null)}
        {!receipts && <p className="mx-5 mt-3 rounded-2xl bg-paper px-4 py-3 text-[13px] leading-snug text-muted">{g.noReceipts}</p>}
      </div>
    </Sheet>
  );
}
