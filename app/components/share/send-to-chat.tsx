"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet } from "@/app/components/ui/sheet";
import { Avatar } from "@/app/components/ui/avatar";
import { GroupAvatar } from "@/app/components/ui/group-avatar";
import { I } from "@/app/components/ui/icons";
import { useToast } from "@/app/components/ui/toast";
import { haptic } from "@/lib/haptics";
import { newSendKey } from "@/lib/send-key";
import { chatTargets, sendToChats } from "@/lib/share-actions";
import type { ShareTarget } from "@/lib/app-messages";

const MAX = 5;

/** Lower case without accents, as the server searches (lib/app-messages.ts fold). */
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export type Shared = {
  /** What goes into the message: a link (a post, a page) or a text. */
  text: string;
  /** A title shown above it in the sheet, when there is one (a post's first words, a page's name). */
  title?: string;
};

/**
 * "Envoyer dans une discussion", as on WhatsApp: the member's conversations and groups, latest
 * first, a search (archived ones too), up to five ticked at once, a few words of their own, and
 * one message in each. Posts, jobs, lives and anything shared into the site from another app
 * (/partager) open it. The phones' own share sheets have the native twin of this list.
 */
export function SendToChatSheet({ shared, lang, onClose, onSent }: { shared: Shared; lang: "fr" | "en"; onClose: () => void; onSent?: (ids: string[]) => void }) {
  const fr = lang === "fr";
  const toast = useToast();
  const [items, setItems] = useState<ShareTarget[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const noteRef = useRef<HTMLInputElement>(null);
  /** Trying again with the same words is the same message; other words make another one. */
  const sending = useRef({ words: "", key: "" });

  useEffect(() => {
    let live = true;
    void chatTargets()
      .then((r) => {
        if (!live) return;
        if (r.ok) setItems(r.items);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const shown = useMemo(() => {
    if (!items) return [];
    const k = fold(q).replace(/^@/, "");
    if (!k) return items.filter((t) => !t.archived);
    return items.filter((t) => fold(t.name).includes(k) || (t.handle ? fold(t.handle).includes(k) : false));
  }, [items, q]);
  const byId = useMemo(() => new Map((items ?? []).map((t) => [t.id, t])), [items]);

  const toggle = (id: string) => {
    if (busy) return;
    if (picked.includes(id)) {
      setPicked((p) => p.filter((x) => x !== id));
      haptic("light");
      return;
    }
    if (picked.length >= MAX) {
      haptic("error");
      toast({ text: fr ? `${MAX} discussions au maximum à la fois` : `${MAX} chats at most at once`, error: true });
      return;
    }
    setPicked((p) => [...p, id]);
    haptic("light");
  };

  const send = async () => {
    if (busy || !picked.length) return;
    setBusy(true);
    const words = JSON.stringify([note, shared.text]);
    if (sending.current.words !== words) sending.current = { words, key: newSendKey() };
    const r = await sendToChats(picked, note, shared.text, sending.current.key).catch(() => ({ ok: false as const, error: "network" }));
    setBusy(false);
    if (!r.ok) {
      haptic("error");
      toast({
        text:
          r.error === "dm_closed" ? (fr ? "Cette personne ne reçoit que les messages de certains comptes." : "This person only takes messages from some accounts.") :
          r.error === "blocked" ? (fr ? "Vous ne pouvez pas écrire à cette personne." : "You can't message this person.")
          : r.error === "rate" ? (fr ? "Trop d'envois d'un coup. Réessayez dans une minute." : "Too many at once. Try again in a minute.")
          : r.error === "network" ? (fr ? "Pas de connexion. Réessayez." : "No connection. Try again.")
          : fr ? "L'envoi a échoué. Réessayez." : "Couldn't send. Try again.",
        error: true,
      });
      return;
    }
    haptic("success");
    const one = r.sent.length === 1 ? byId.get(r.sent[0]) : null;
    const text = one
      ? fr ? `Envoyé à ${one.name}` : `Sent to ${one.name}`
      : fr ? `Envoyé dans ${r.sent.length} discussions` : `Sent to ${r.sent.length} chats`;
    const missed = r.failed.length ? (fr ? ` · ${r.failed.length} refusé${r.failed.length > 1 ? "s" : ""}` : ` · ${r.failed.length} refused`) : "";
    toast({ text: text + missed, ...(one ? { action: { label: fr ? "Ouvrir" : "Open", href: `/messages/${one.id}` } } : {}) });
    onClose();
    // The sheet takes its own step out of the history as it closes (useOverlayHistory), a moment
    // later. A page change started before that step back lands was undone by it: /partager stayed
    // on screen after "Envoyé". So what follows (onSent) waits for it, as ActionSheet's actions do.
    if (onSent) {
      const sent = r.sent;
      let ran = false;
      const run = () => {
        if (ran) return;
        ran = true;
        window.removeEventListener("popstate", run);
        window.setTimeout(() => onSent(sent), 0);
      };
      window.addEventListener("popstate", run);
      window.setTimeout(run, 250);
    }
  };

  const names = picked.map((id) => byId.get(id)?.name.split(" ")[0]).filter(Boolean).join(", ");

  return (
    <Sheet open onClose={onClose} label={fr ? "Envoyer dans une discussion" : "Send to a chat"}>
      <div className="flex max-h-[82dvh] flex-col">
        <div className="px-5 pb-2 pt-1">
          <p className="text-[17px] font-bold">{fr ? "Envoyer dans une discussion" : "Send to a chat"}</p>
          <div className="mt-2 flex items-center gap-2.5 rounded-2xl border border-line bg-paper px-3 py-2">
            <I.share className="h-4 w-4 flex-none text-muted" />
            <span className="min-w-0 flex-1">
              {shared.title && <span className="block truncate text-[14px] font-semibold">{shared.title}</span>}
              <span className="block truncate text-[13px] text-muted">{shared.text}</span>
            </span>
          </div>
          <div className="relative mt-3">
            <I.search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={fr ? "Rechercher" : "Search"}
              aria-label={fr ? "Rechercher une personne ou un groupe" : "Search a person or a group"}
              autoCapitalize="none"
              autoCorrect="off"
              enterKeyHint="search"
              className="search-field w-full"
            />
          </div>
        </div>

        <div className="min-h-[120px] flex-1 overflow-y-auto px-2 pb-2" role="listbox" aria-multiselectable="true" aria-label={fr ? "Discussions" : "Chats"}>
          {items === null && !failed ? (
            <p className="px-3 py-4 text-[15px] text-muted">{fr ? "Chargement…" : "Loading…"}</p>
          ) : failed ? (
            <p className="px-3 py-4 text-[15px] text-muted">{fr ? "Les discussions n'ont pas pu être chargées." : "Chats couldn't be loaded."}</p>
          ) : shown.length === 0 ? (
            <p className="px-3 py-4 text-[15px] text-muted">
              {q ? (fr ? "Aucune discussion trouvée" : "No chat found") : fr ? "Aucune discussion pour le moment. Écrivez d'abord à quelqu'un depuis son profil." : "No chats yet. Message someone from their profile first."}
            </p>
          ) : (
            <>
              {!q && <p className="px-3 pb-1 pt-1 text-[13px] font-semibold uppercase tracking-wide text-muted">{fr ? "Récentes" : "Recent"}</p>}
              {shown.map((c) => {
                const on = picked.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="option"
                    aria-selected={on}
                    onClick={() => toggle(c.id)}
                    className="tap-row flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-3 text-left active:scale-100"
                  >
                    {c.group ? <GroupAvatar people={[]} group size={44} /> : <Avatar src={c.avatar} name={c.name} size={44} />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold">{c.name}</span>
                      <span className="block truncate text-[13px] text-muted">
                        {c.group ? (fr ? `Groupe · ${c.members ?? 2} membres` : `Group · ${c.members ?? 2} members`) : c.handle ? `@${c.handle}` : ""}
                        {c.archived ? (fr ? " · Archivée" : " · Archived") : ""}
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={`flex h-6 w-6 flex-none items-center justify-center rounded-full border-2 transition ${on ? "border-green bg-green text-white" : "border-muted/45"}`}
                    >
                      {on && <I.check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>

        {picked.length > 0 && (
          <div className="border-t border-line px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
            <p className="truncate px-1 pb-2 text-[13px] font-semibold text-muted">{fr ? `À : ${names}` : `To: ${names}`}</p>
            <div className="flex items-center gap-2">
              <input
                ref={noteRef}
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 1000))}
                onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
                placeholder={fr ? "Ajouter un message (facultatif)" : "Add a message (optional)"}
                aria-label={fr ? "Votre message" : "Your message"}
                enterKeyHint="send"
                className="chat-field min-h-[46px] min-w-0 flex-1 rounded-[24px] border border-line bg-paper px-4 text-[16px] outline-none focus:ring-2 focus:ring-green/35"
              />
              <button
                type="button"
                onClick={() => void send()}
                disabled={busy}
                aria-label={fr ? "Envoyer" : "Send"}
                className="flex h-[46px] w-[46px] flex-none items-center justify-center rounded-full bg-green text-white active:scale-95 disabled:opacity-60"
              >
                {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <I.send className="h-5 w-5" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
