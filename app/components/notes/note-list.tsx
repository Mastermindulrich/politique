"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { NOTE_TEXT, sourceHost } from "@/lib/context-notes";
import { deleteMyNote, rateNote, writeNote } from "@/lib/notes-actions";
import { errorText } from "@/lib/i18n-social";
import { haptic } from "@/lib/haptics";
import type { NoteKind } from "@/lib/types";
import { I } from "../ui/icons";
import { useToast } from "../ui/toast";
import { useServerValue } from "@/lib/server-value";
import { useSafeTransition } from "@/lib/safe-transition";

type Lang = "fr" | "en";
export type NoteRow = {
  id: string;
  post_id?: string;
  classification: NoteKind;
  text: string;
  source_url: string;
  status?: "en_attente" | "utile" | "pas_utile";
  rating_count: number;
  mine?: boolean;
  my_rating?: number | null;
  can_rate?: boolean;
};

const statusTone = { utile: "bg-green-soft text-green-deep", en_attente: "bg-paper text-muted", pas_utile: "bg-paper text-muted" } as const;

/** One note with its rating buttons (Oui / Un peu / Non), as on Community Notes. */
export function NoteItem({ note, lang, postId, showStatus = true }: { note: NoteRow; lang: Lang; postId?: string; showStatus?: boolean }) {
  const n = NOTE_TEXT[lang];
  const toast = useToast();
  const router = useRouter();
  const [mine, setMine] = useServerValue<number | null>(note.my_rating ?? null);
  const [gone, setGone] = useState(false);
  const [, start] = useSafeTransition();
  if (gone) return null;

  const rate = (v: 0 | 0.5 | 1) => {
    const next = mine === v ? null : v;
    const before = mine;
    haptic("selection");
    setMine(next);
    start(async () => {
      const r = await rateNote(note.id, next, postId ?? note.post_id);
      if (!r.ok) {
        setMine(before);
        toast({ text: errorText(r.error, lang, lang === "fr" ? "Action impossible pour le moment." : "Something went wrong.") });
      } else if (next !== null && before === null) toast({ text: n.thanks });
    }, () => setMine(before));
  };

  return (
    <li className="border-t border-line px-4 py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-semibold">
        <span className={`rounded-full px-2 py-0.5 ${note.classification === "pas_trompeur" ? "bg-green-soft text-green-deep" : "bg-orange-soft text-orange"}`}>{n.kind[note.classification]}</span>
        {showStatus && note.status && <span className={`rounded-full px-2 py-0.5 ${statusTone[note.status]}`}>{n.status[note.status]}</span>}
        <span className="font-normal text-muted">{n.ratings(note.rating_count)}</span>
      </div>
      <p className="mt-1.5 whitespace-pre-wrap text-[15px] leading-snug">{note.text}</p>
      <a href={note.source_url} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 inline-block text-[13px] font-semibold text-green-deep underline underline-offset-2">
        {sourceHost(note.source_url)}
      </a>
      {note.can_rate && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[13px] text-muted">{n.helpfulQ}</span>
          {([[1, n.yes], [0.5, n.some], [0, n.no]] as const).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={mine === v} onClick={() => rate(v)} className={`pill ${mine === v ? "pill-on" : ""}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      {note.mine && note.status !== "utile" && (
        <button
          type="button"
          className="mt-2 block text-[13px] font-semibold text-muted underline underline-offset-2"
          onClick={() =>
            start(async () => {
              const r = await deleteMyNote(note.id, postId ?? note.post_id);
              if (r.ok) {
                setGone(true);
                router.refresh();
              }
            })
          }
        >
          {n.withdraw}
        </button>
      )}
    </li>
  );
}

/** "Proposer une note": what the post is, what readers should know, and a source. */
export function NoteForm({ postId, lang, onDone, inSheet = false }: { postId: string; lang: Lang; onDone: () => void; inSheet?: boolean }) {
  const n = NOTE_TEXT[lang];
  const toast = useToast();
  const router = useRouter();
  const [kind, setKind] = useState<NoteKind>("manque_contexte");
  const [text, setText] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  return (
    <form
      className={inSheet ? "flex flex-col gap-3 px-4 pb-3 pt-1" : "flex flex-col gap-3 border-t border-line bg-paper px-4 py-3"}
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await writeNote({ postId, text, source: source.trim(), kind });
          if (!r.ok) {
            setError(errorText(r.error, lang, r.error === "invalid" ? (lang === "fr" ? "Il faut au moins 10 caractères et un lien qui commence par https://." : "At least 10 characters and a link starting with https://.") : lang === "fr" ? "Envoi impossible pour le moment." : "Could not send."));
            return;
          }
          haptic("success");
          toast({ text: n.sent });
          onDone();
          router.refresh();
        });
      }}
    >
      {inSheet && <h2 className="text-[17px] font-bold">{n.propose}</h2>}
      <fieldset>
        <legend className="mb-1.5 text-[13px] font-semibold text-muted">{n.kindQ}</legend>
        <div className="flex flex-wrap gap-2">
          {(["trompeur", "manque_contexte", "pas_trompeur"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`pill ${kind === k ? "pill-on" : ""}`}>
              {n.kind[k]}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1">
        <span className="text-[13px] font-semibold text-muted">{n.textLabel}</span>
        <textarea className="textarea min-h-[88px]" required minLength={10} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
        <span className="text-[12px] text-muted">{n.textHint} {500 - text.length}</span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[13px] font-semibold text-muted">{n.sourceLabel}</span>
        <input className="input h-11" type="url" inputMode="url" required placeholder="https://" value={source} onChange={(e) => setSource(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-[13px] font-semibold text-orange">{error}</p>}
      <p className="text-[12px] text-muted">{n.anonymous}</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={onDone}>{lang === "fr" ? "Annuler" : "Cancel"}</button>
        <button type="submit" className="btn-primary btn-sm" disabled={pending}>{n.send}</button>
      </div>
    </form>
  );
}

/**
 * The "Notes de contexte" part of a post page, only when the post has notes. It stays one quiet,
 * folded row under the replies' box, so the page is about replying; it opens to rate the notes.
 * Proposing a note lives in the post's ⋯ menu, and the queue of notes to rate in Explorer.
 */
export function PostNotes({ postId, lang, notes }: { postId: string; lang: Lang; notes: NoteRow[] }) {
  const n = NOTE_TEXT[lang];
  const [open, setOpen] = useState(false);
  // "Évaluer cette note" under a shown note links here: arrive with the list open.
  useEffect(() => {
    const check = () => window.location.hash === "#notes" && setOpen(true);
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, []);
  if (notes.length === 0) return null;
  const toRate = notes.filter((x) => x.can_rate && x.my_rating == null).length;
  return (
    <section id="notes" className="scroll-mt-16 border-b border-line">
      <button type="button" aria-expanded={open} onClick={() => { haptic("selection"); setOpen((o) => !o); }} className="tap-row flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[13px] text-muted">
        <I.people className="h-4 w-4 flex-none" />
        <span className="min-w-0 flex-1 truncate">
          {n.section} · {notes.length}
          {toRate > 0 && <span className="font-semibold text-green-deep"> · {lang === "fr" ? `${toRate} à évaluer` : `${toRate} to rate`}</span>}
        </span>
        <svg viewBox="0 0 24 24" aria-hidden="true" className={`h-4 w-4 flex-none fill-none stroke-current stroke-2 transition-transform ${open ? "rotate-90" : ""}`}><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <ul className="border-t border-line">
          {notes.map((x) => (
            <NoteItem key={x.id} note={x} lang={lang} postId={postId} />
          ))}
        </ul>
      )}
    </section>
  );
}
