"use client";

import Link from "next/link";
import { useReaderZone } from "@/app/components/ui/rel-time";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useCalls } from "@/app/components/call/call-context";
import { CallIcons } from "@/app/components/call/call-parts";
import { Avatar } from "@/app/components/ui/avatar";
import { NameBadge } from "@/app/components/ui/badge";
import { GroupAvatar } from "@/app/components/ui/group-avatar";
import { ImageCropper } from "@/app/components/ui/image-cropper";
import { PhotoViewer } from "@/app/components/ui/photo-viewer";
import { ActionSheet, Sheet, useConfirm, type SheetAction } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { startConversation } from "@/lib/actions";
import { prepare, upload } from "@/lib/dm-upload";
import { groupWords } from "@/lib/i18n-groups";
import { errorText } from "@/lib/i18n-social";
import { useSafeTransition } from "@/lib/safe-transition";
import { forgetConversation, leaveConversation, muteConversation, removeGroupMember, setGroupAdmin, setGroupSettings, updateGroupInfo } from "@/lib/social-actions";
import type { FeedPost } from "@/lib/types";

type Member = FeedPost["author"] & { role: "admin" | "member"; joined_at: string | null };
type Group = {
  id: string;
  title: string;
  named: boolean;
  description: string | null;
  photo: string | null;
  createdBy: string | null;
  createdAt: string | null;
  infoAdminsOnly: boolean;
  sendAdminsOnly: boolean;
  addAdminsOnly: boolean;
};
type Media = { id: string; url: string | null; kind: "image" | "file"; name: string };

export function GroupInfo({ lang, viewerId, conversation: c, members, mute, media, left = false }: {
  lang: "fr" | "en";
  viewerId: string;
  conversation: Group;
  members: Member[];
  mute: { muted: boolean; until: string | null };
  media: Media[];
  /** The viewer left this group or was removed: they read it, and only that (0033). */
  left?: boolean;
}) {
  const g = groupWords(lang);
  const router = useRouter();
  const toast = useToast();
  const ask = useConfirm();
  const calls = useCalls();
  const [pending, start] = useSafeTransition();
  const me = members.find((m) => m.id === viewerId);
  const admin = !left && me?.role === "admin";
  const canEdit = !left && (admin || !c.infoAdminsOnly);
  const canAdd = !left && (admin || !c.addAdminsOnly);
  const [editing, setEditing] = useState<null | "title" | "description">(null);
  const [draft, setDraft] = useState("");
  const [sheet, setSheet] = useState<null | "photo" | "mute" | "info" | "send" | "add">(null);
  const [member, setMember] = useState<Member | null>(null);
  const timeZone = useReaderZone();
  const [cropping, setCropping] = useState<File | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fail = (e?: string) => toast({ text: errorText(e, lang, lang === "fr" ? "Ça n'a pas marché. Réessayez." : "That didn't work. Try again."), error: true });
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) =>
    start(async () => {
      const r = await fn().catch(() => ({ ok: false, error: "network" }));
      if (!r.ok) return fail(r.error);
      after?.();
      router.refresh();
    });

  // You first, then the admins, then everyone else by name: WhatsApp's order.
  const sorted = [...members].sort((a, b) => {
    if (a.id === viewerId) return -1;
    if (b.id === viewerId) return 1;
    if (a.role !== b.role) return a.role === "admin" ? -1 : 1;
    return a.display_name.localeCompare(b.display_name, lang);
  });
  const photos = media.filter((m) => m.kind === "image" && m.url);
  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone });
  const fmtUntil = (iso: string) => new Date(iso).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone });
  const creator = members.find((m) => m.id === c.createdBy);

  function save() {
    const field = editing;
    if (!field) return;
    run(() => updateGroupInfo(c.id, field, draft), () => setEditing(null));
  }

  async function sendPhoto(file: File) {
    setCropping(null);
    start(async () => {
      try {
        const att = await upload(c.id, viewerId, await prepare(file));
        const r = await updateGroupInfo(c.id, "photo", att.path);
        if (!r.ok) return fail(r.error);
        router.refresh();
      } catch {
        fail();
      }
    });
  }

  async function leave() {
    const last = members.length <= 1;
    const ok = await ask({ title: g.leaveConfirm, body: last ? g.leaveLast : g.leaveHint, confirm: g.leave, cancel: g.cancel, danger: true });
    if (!ok) return;
    start(async () => {
      const r = await leaveConversation(c.id);
      if (!r.ok) return fail(r.error);
      router.replace("/messages");
    });
  }

  async function forget() {
    const ok = await ask({ title: g.forgetConfirm, body: g.forgetHint, confirm: g.forget, cancel: g.cancel, danger: true });
    if (!ok) return;
    start(async () => {
      const r = await forgetConversation(c.id);
      if (!r.ok) return fail(r.error);
      router.replace("/messages");
    });
  }

  const memberActions = (m: Member): SheetAction[] => {
    const first = m.display_name.split(" ")[0];
    const list: SheetAction[] = [
      {
        label: g.message(first),
        onSelect: () => start(async () => {
          const r = await startConversation(m.id);
          if (!r.ok) return fail(r.error);
          router.push(`/messages/${r.data!.id}`);
        }),
      },
      { label: g.viewProfile, onSelect: () => router.push(`/u/${m.handle}`) },
    ];
    if (admin) {
      list.push(m.role === "admin"
        ? { label: g.dismissAdmin, onSelect: () => run(() => setGroupAdmin(c.id, m.id, false)) }
        : { label: g.makeAdmin, onSelect: () => run(() => setGroupAdmin(c.id, m.id, true)) });
      if (m.id !== c.createdBy) {
        list.push({
          label: g.remove(first),
          danger: true,
          onSelect: () => void (async () => {
            const ok = await ask({ title: g.removeConfirm(m.display_name), body: g.removeHint, confirm: g.remove(first), cancel: g.cancel, danger: true });
            if (ok) run(() => removeGroupMember(c.id, m.id));
          })(),
        });
      }
    }
    return list;
  };

  const settingSheet = (key: "info" | "send" | "add"): SheetAction[] => {
    const now = key === "info" ? c.infoAdminsOnly : key === "send" ? c.sendAdminsOnly : c.addAdminsOnly;
    const set = (v: boolean) => () => { if (v !== now) run(() => setGroupSettings(c.id, { [key]: v })); };
    return [
      { label: `${!now ? "✓ " : ""}${g.everyone}`, onSelect: set(false) },
      { label: `${now ? "✓ " : ""}${g.adminsOnly}`, onSelect: set(true) },
    ];
  };

  const row = "tap-row flex min-h-[56px] w-full items-center gap-3 px-4 py-2.5 text-left active:scale-100";
  const card = "mx-3 mt-3 overflow-hidden rounded-3xl bg-paper/70 ring-1 ring-line/60 sm:mx-4";
  const chevron = <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 flex-none text-muted" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>;

  return (
    <div className="pb-[calc(6rem+env(safe-area-inset-bottom))]">
      {/* Photo, name, how many */}
      <section className="flex flex-col items-center px-5 pb-2 pt-5 text-center">
        <button type="button" onClick={() => (canEdit ? setSheet("photo") : c.photo && setViewing(-1))} aria-label={g.photo} className="relative rounded-full active:scale-[0.98]">
          <GroupAvatar photo={c.photo} group people={members.filter((m) => m.id !== viewerId)} size={112} />
          {canEdit && (
            <span aria-hidden="true" className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full bg-green text-white ring-4 ring-bg">
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
            </span>
          )}
        </button>
        <button type="button" disabled={!canEdit} onClick={() => { setDraft(c.named ? c.title : ""); setEditing("title"); }} className="mt-4 max-w-full text-center disabled:cursor-default">
          <h1 className="font-display text-[22px] font-bold leading-tight [overflow-wrap:anywhere]">{c.title}</h1>
        </button>
        <p className="mt-1 text-[14px] text-muted">{left ? g.notMemberShort : `${g.group} · ${g.members(members.length)}`}</p>
      </section>

      {/* Call everyone, find people to add */}
      <div className="mx-3 mt-2 grid grid-cols-3 gap-2 sm:mx-4">
        {[
          { label: g.audio, icon: <CallIcons.phoneOutline className="h-[22px] w-[22px]" />, on: () => calls.callGroup(c.id, false, c.named ? c.title : null), show: calls.enabled && !left },
          { label: g.video, icon: <CallIcons.video className="h-6 w-6" />, on: () => calls.callGroup(c.id, true, c.named ? c.title : null), show: calls.enabled && !left },
          { label: g.addMember, icon: <PlusPerson />, on: () => router.push(`/messages/${c.id}/ajouter`), show: canAdd },
        ].filter((x) => x.show).map((x) => (
          <button key={x.label} type="button" onClick={x.on} disabled={calls.busy && x.label !== g.addMember} className="flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-2xl bg-paper/70 text-[13px] font-semibold text-green-deep ring-1 ring-line/60 transition active:scale-95 disabled:opacity-40">
            {x.icon}
            {x.label}
          </button>
        ))}
      </div>

      {/* Description */}
      <div className={card}>
        <button type="button" disabled={!canEdit} onClick={() => { setDraft(c.description ?? ""); setEditing("description"); }} className={`${row} disabled:cursor-default`}>
          <span className="min-w-0 flex-1">
            {c.description ? (
              <>
                <span className="block text-[13px] font-semibold text-muted">{g.description}</span>
                <span className="mt-0.5 block whitespace-pre-wrap text-[15px] [overflow-wrap:anywhere]">{c.description}</span>
              </>
            ) : (
              <span className="block text-[15px] font-semibold text-green-deep">{canEdit ? g.addDescription : g.description}</span>
            )}
          </span>
          {canEdit && chevron}
        </button>
        {(creator || c.createdAt) && (
          <p className="border-t border-line/70 px-4 py-2.5 text-[12.5px] text-muted">{g.created(creator ? (creator.id === viewerId ? g.you.toLowerCase() : creator.display_name) : "—", c.createdAt ? fmtDate(c.createdAt) : "")}</p>
        )}
      </div>

      {/* Notifications */}
      {!left && <div className={card}>
        <button type="button" onClick={() => setSheet("mute")} className={row}>
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep"><BellIcon off={mute.muted} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">{g.notifications}</span>
            <span className="block text-[13px] text-muted">{mute.muted ? (mute.until ? g.mutedUntil(fmtUntil(mute.until)) : g.mutedAlways) : g.on}</span>
          </span>
          {chevron}
        </button>
      </div>}

      {/* Photos and files */}
      <div className={card}>
        <p className="px-4 pb-1 pt-3 text-[13px] font-bold uppercase tracking-wide text-muted">{g.media}{media.length ? ` · ${media.length}` : ""}</p>
        {photos.length === 0 ? (
          <p className="px-4 pb-3 text-[14px] text-muted">{g.noMedia}</p>
        ) : (
          <div className="flex gap-1.5 overflow-x-auto px-4 pb-3 pt-1">
            {photos.slice(0, 12).map((m, i) => (
              <button key={m.id} type="button" onClick={() => setViewing(i)} className="h-20 w-20 flex-none overflow-hidden rounded-xl bg-line/40 active:scale-95">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.url!} alt={m.name} loading="lazy" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Settings: admins choose, everyone can see */}
      {admin && (
        <div className={card}>
          <p className="px-4 pb-1 pt-3 text-[13px] font-bold uppercase tracking-wide text-muted">{g.settings}</p>
          {([
            ["info", g.editInfo, c.infoAdminsOnly],
            ["send", g.sendMessages, c.sendAdminsOnly],
            ["add", g.addMembers, c.addAdminsOnly],
          ] as const).map(([key, label, only]) => (
            <button key={key} type="button" onClick={() => setSheet(key)} className={`${row} border-t border-line/70 first-of-type:border-t-0`}>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">{label}</span>
                <span className="block text-[13px] text-muted">{only ? g.adminsOnly : g.everyone}</span>
              </span>
              {chevron}
            </button>
          ))}
        </div>
      )}

      {/* Members */}
      <div className={card}>
        <p className="px-4 pb-1 pt-3 text-[13px] font-bold uppercase tracking-wide text-muted">{g.members(members.length)}</p>
        {canAdd && (
          <Link href={`/messages/${c.id}/ajouter`} className={row}>
            <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-green text-white"><PlusPerson /></span>
            <span className="text-[15px] font-semibold text-green-deep">{g.addMember}</span>
          </Link>
        )}
        <ul>
          {sorted.map((m) => (
            <li key={m.id}>
              <button type="button" disabled={m.id === viewerId} onClick={() => setMember(m)} className={`${row} disabled:cursor-default`}>
                <Avatar src={m.avatar_url} name={m.display_name} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 text-[15px] font-semibold"><span className="truncate">{m.id === viewerId ? g.you : m.display_name}</span>{m.id !== viewerId && <NameBadge p={m} size={14} lang={lang} />}</span>
                  <span className="block truncate text-[13px] text-muted">@{m.handle}</span>
                </span>
                {m.role === "admin" && <span className="flex-none rounded-full bg-green-soft px-2 py-0.5 text-[12px] font-bold text-green-deep">{g.admin}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>

      {/* Leave, or, once out of it, delete it from the list */}
      <div className={card}>
        {left ? (
          <button type="button" onClick={() => void forget()} disabled={pending} className={`${row} text-[#E5484D]`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /></svg>
            <span className="text-[15px] font-semibold">{g.forget}</span>
          </button>
        ) : (
          <button type="button" onClick={() => void leave()} disabled={pending} className={`${row} text-[#E5484D]`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="m10 16-4-4 4-4" /><path d="M6 12h10" /></svg>
            <span className="text-[15px] font-semibold">{g.leave}</span>
          </button>
        )}
      </div>

      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setCropping(f); }} />
      {cropping && <ImageCropper file={cropping} kind="avatar" lang={lang} onCancel={() => setCropping(null)} onDone={(out) => void sendPhoto(out)} />}

      <ActionSheet
        open={sheet === "photo"}
        onClose={() => setSheet(null)}
        title={g.photo}
        cancel={g.cancel}
        actions={[
          ...(c.photo ? [{ label: lang === "fr" ? "Voir la photo" : "View photo", onSelect: () => setViewing(-1) }] : []),
          { label: c.photo ? g.changePhoto : g.addPhoto, onSelect: () => window.setTimeout(() => fileRef.current?.click(), 10) },
          ...(c.photo ? [{ label: g.removePhoto, danger: true, onSelect: () => run(() => updateGroupInfo(c.id, "photo", "")) }] : []),
        ]}
      />
      <ActionSheet
        open={sheet === "mute"}
        onClose={() => setSheet(null)}
        title={`${g.muteFor}. ${g.muteHint}`}
        cancel={g.cancel}
        actions={[
          { label: g.mute8h, onSelect: () => run(() => muteConversation(c.id, 8)) },
          { label: g.muteWeek, onSelect: () => run(() => muteConversation(c.id, 24 * 7)) },
          { label: g.muteAlways, onSelect: () => run(() => muteConversation(c.id, null)) },
          ...(mute.muted ? [{ label: g.unmute, onSelect: () => run(() => muteConversation(c.id, 0)) }] : []),
        ]}
      />
      {(["info", "send", "add"] as const).map((k) => (
        <ActionSheet key={k} open={sheet === k} onClose={() => setSheet(null)} title={k === "info" ? g.editInfo : k === "send" ? g.sendMessages : g.addMembers} cancel={g.cancel} actions={settingSheet(k)} />
      ))}
      <ActionSheet open={Boolean(member)} onClose={() => setMember(null)} title={member?.display_name} cancel={g.cancel} actions={member ? memberActions(member) : []} />

      <Sheet open={Boolean(editing)} onClose={() => setEditing(null)} label={editing === "title" ? g.name : g.description}>
        <form className="px-5 pb-3 pt-1" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <h2 className="text-center font-display text-lg font-bold">{editing === "title" ? g.name : g.description}</h2>
          {editing === "title" ? (
            <input autoFocus className="input mt-4" value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)} placeholder={g.namePlaceholder} />
          ) : (
            <textarea autoFocus className="input mt-4 min-h-[120px] resize-none" value={draft} maxLength={500} onChange={(e) => setDraft(e.target.value)} placeholder={g.descriptionPlaceholder} />
          )}
          <p className="mt-1 text-right text-[12px] text-muted">{draft.length}/{editing === "title" ? 60 : 500}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>{g.cancel}</button>
            <button type="submit" className="btn-primary" disabled={pending}>{g.save}</button>
          </div>
        </form>
      </Sheet>

      {viewing !== null && (viewing === -1 ? c.photo : photos.length) && (
        <PhotoViewer
          images={viewing === -1 ? [{ url: c.photo!, alt: g.photo }] : photos.map((p) => ({ url: p.url!, alt: p.name }))}
          index={viewing === -1 ? 0 : viewing}
          lang={lang}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

function PlusPerson() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10" cy="8" r="3.6" /><path d="M3.5 20c.7-3.6 3.3-5.6 6.5-5.6 1.3 0 2.5.3 3.5.9" /><path d="M18 14v6M15 17h6" />
    </svg>
  );
}

function BellIcon({ off }: { off: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}
