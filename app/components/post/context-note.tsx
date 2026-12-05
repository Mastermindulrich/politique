import Link from "next/link";
import type { ContextNote } from "@/lib/types";
import { NOTE_TEXT, sourceHost } from "@/lib/context-notes";
import { I } from "../ui/icons";

/** The Note de contexte shown under a post, once readers with different views rated it helpful. */
export function ContextNoteBox({ note, postId, lang, rateLink = true }: { note: ContextNote; postId: string; lang: "fr" | "en"; rateLink?: boolean }) {
  const n = NOTE_TEXT[lang];
  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-line" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 bg-paper px-3 py-2 text-[13px] font-bold">
        <I.people className="h-4 w-4 text-green-deep" />
        {n.shownTitle}
      </div>
      <div className="px-3 py-2.5 text-[14px] leading-snug">
        <p>{note.text}</p>
        <a href={note.source_url} target="_blank" rel="noopener noreferrer nofollow" className="mt-1.5 inline-block text-[13px] font-semibold text-green-deep underline underline-offset-2">
          {sourceHost(note.source_url)}
        </a>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line px-3 py-2 text-[12px] text-muted">
        <span>{n.shownWhy}</span>
        {rateLink && (
          <Link href={`/p/${postId}#notes`} className="flex-none font-semibold text-green-deep">
            {n.rateLink}
          </Link>
        )}
      </div>
    </div>
  );
}
