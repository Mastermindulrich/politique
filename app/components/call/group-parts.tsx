"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/app/components/ui/avatar";
import { SmartImg } from "@/app/components/ui/smart-img";
import { callableContacts, type Peer } from "@/lib/call-actions";
import type { CallDict } from "@/lib/call-i18n";
import type { Member } from "@/lib/group-call";
import { CallIcons, MoreIcons } from "./call-parts";
import { useMediaEl } from "./use-media-el";
import { FitVideo } from "./fit-video";

function Media({ stream, kind, className, mirrored }: { stream: MediaStream | null; kind: "video" | "audio"; className?: string; mirrored?: boolean }) {
  const tick = stream?.getTracks().map((x) => x.id).join();
  const ref = useMediaEl<HTMLVideoElement & HTMLAudioElement>(stream, tick);
  return kind === "audio" ? (
    <audio ref={ref} autoPlay playsInline className="hidden" />
  ) : (
    <FitVideo stream={stream} tick={tick} mirrored={mirrored} className={className} />
  );
}

type Tile = { key: string; peer: Peer; stream: MediaStream | null; cam: boolean; mic: boolean; speaking: boolean; me?: boolean; waiting?: boolean; connecting?: boolean; device?: string };

/**
 * The group call grid: everyone in tiles of equal size (2 stacked, then 2 by 2, 2 by 3, 3 by 3),
 * my own tile included. A green ring shows who is talking; people still being rung appear dimmed.
 * Each member's sound plays through its own hidden <audio>.
 * In the apps (`nat`) the app draws the pictures and plays the sound: each tile with a camera on
 * is an empty, see-through slot (data-native-video) the app puts its video view under.
 */
export function GroupGrid({ members, invited, me, local, camOn, micOn, mirrored, t, nat = false }: {
  members: Member[]; invited: Peer[]; me: Peer; local: MediaStream | null; camOn: boolean; micOn: boolean; mirrored: boolean; t: CallDict; nat?: boolean;
}) {
  const inCall = new Set(members.map((m) => m.peer.id));
  const tiles: Tile[] = [
    { key: "me", peer: me, stream: local, cam: camOn && (nat || Boolean(local?.getVideoTracks().length)), mic: micOn, speaking: false, me: true },
    ...members.map((m) => ({
      key: m.device, peer: m.peer, stream: m.stream, cam: m.media.cam && (nat ? Boolean(m.video) : m.stream.getVideoTracks().length > 0), mic: m.media.mic, speaking: m.level > 0.04 && m.media.mic,
      connecting: m.state !== "connected", device: m.device,
    })),
    ...invited.filter((p) => !inCall.has(p.id)).map((p) => ({ key: `inv-${p.id}`, peer: p, stream: null, cam: false, mic: true, speaking: false, waiting: true })),
  ].slice(0, 9);
  const n = tiles.length;
  const cols = n <= 2 ? 1 : n <= 6 ? 2 : 3;
  return (
    <div className={`absolute inset-0 grid gap-1 ${nat ? "" : "bg-[#0E1012]"} px-1 pb-[calc(max(env(safe-area-inset-bottom),20px)+82px)] pt-[calc(max(env(safe-area-inset-top),14px)+62px)]`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: "1fr" }}>
      {!nat && members.map((m) => <Media key={`a-${m.device}`} stream={m.stream} kind="audio" />)}
      {tiles.map((tile, i) => (
        <div
          key={tile.key}
          className={`relative min-h-0 overflow-hidden rounded-[18px] ${nat && tile.cam ? "" : "bg-[#1b1e23]"} ${n === 3 && i === 0 ? "col-span-2" : ""} ${n === 5 && i === 0 ? "col-span-2" : ""} ${n === 7 && i === 0 ? "col-span-3" : ""}`}
        >
          {nat && tile.cam ? (
            <div data-native-video={tile.me ? "local" : `g:${tile.device}`} data-fit="cover" aria-hidden="true" className="absolute inset-0 rounded-[18px]" />
          ) : tile.cam && tile.stream ? (
            <Media stream={tile.stream} kind="video" mirrored={tile.me && mirrored} className="absolute inset-0 h-full w-full" />
          ) : (
            <>
              {tile.peer.avatar_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <SmartImg src={tile.peer.avatar_url} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-2xl" />
              )}
              <span className="absolute inset-0 flex items-center justify-center">
                <span className={`rounded-full ${tile.speaking ? "ring-4 ring-[#3DD68C]" : ""} ${tile.waiting ? "opacity-60" : ""}`}>
                  <Avatar src={tile.peer.avatar_url} name={tile.peer.display_name} size={n <= 2 ? 96 : n <= 4 ? 72 : 56} />
                </span>
              </span>
            </>
          )}
          {/* Who is talking: a green frame drawn over the video. */}
          <span aria-hidden="true" className={`pointer-events-none absolute inset-0 rounded-[18px] ring-[3px] ring-inset ring-[#3DD68C] transition-opacity duration-200 ${tile.speaking ? "opacity-100" : "opacity-0"}`} />
          {(tile.waiting || tile.connecting) && (
            <span className="absolute left-1/2 top-3 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/50 px-2.5 py-0.5 text-[12px] text-white/90">{tile.waiting ? t.ringingShort : t.connecting}</span>
          )}
          <span className="absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[12.5px] font-semibold text-white backdrop-blur-md">
            {!tile.mic && <CallIcons.micOff className="h-3.5 w-3.5 shrink-0" />}
            <span className="truncate">{tile.me ? t.you : tile.peer.display_name}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

const ERRORS: Record<string, keyof CallDict> = { full: "addFull", notFollowed: "addNotFollowed" };

/** "Add someone": search among the people who follow me, tap to ring them into the call. */
export function AddPersonSheet({ t, exclude, onAdd, onClose }: { t: CallDict; exclude: string[]; onAdd: (p: Peer) => Promise<string | null>; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Peer[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const id = window.setTimeout(() => {
      void callableContacts(q).then((r) => alive && setList(r)).catch(() => alive && setList([]));
    }, q ? 250 : 0);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [q]);
  const shown = (list ?? []).filter((p) => !exclude.includes(p.id));
  return (
    <div data-keep className="call-glass absolute inset-x-3 bottom-[calc(max(env(safe-area-inset-bottom),16px)+86px)] top-[calc(max(env(safe-area-inset-top),14px)+60px)] z-30 mx-auto flex max-w-[440px] flex-col overflow-hidden rounded-[26px] text-white">
      <div className="flex items-center gap-2 p-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t.searchPeople}
          aria-label={t.searchPeople}
          className="h-11 min-w-0 flex-1 rounded-full bg-white/15 px-4 text-[16px] text-white placeholder:text-white/60 focus:outline-none focus:ring-2 focus:ring-white/40"
        />
        <button type="button" onClick={onClose} aria-label={t.close} title={t.close} className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15">
          <MoreIcons.back className="h-5 w-5 rotate-[-90deg]" />
        </button>
      </div>
      {error && <p className="mx-3 mb-2 rounded-2xl bg-[#E5484D]/80 px-3 py-2 text-[14px]">{error}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {list === null ? (
          <p className="flex justify-center py-8"><span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" /></p>
        ) : !shown.length ? (
          <p className="px-5 py-8 text-center text-[14px] text-white/75">{t.noContacts}</p>
        ) : (
          shown.map((p) => {
            const added = done.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                disabled={Boolean(busy) || added}
                onClick={async () => {
                  setBusy(p.id);
                  setError(null);
                  const err = await onAdd(p);
                  setBusy(null);
                  if (err) setError(t[ERRORS[err] ?? "addFailed"] as string);
                  else setDone((d) => [...d, p.id]);
                }}
                className="tap-row flex w-full items-center gap-3 px-4 py-2 text-left disabled:opacity-100"
              >
                <Avatar src={p.avatar_url} name={p.display_name} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold leading-tight">{p.display_name}</span>
                  <span className="block truncate text-[13px] text-white/60">@{p.handle}</span>
                </span>
                <span className={`flex h-9 shrink-0 items-center justify-center rounded-full px-3 text-[13px] font-semibold ${added ? "bg-white/15 text-white/80" : "bg-[#22C55E] text-white"}`}>
                  {busy === p.id ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : added ? t.ringingShort : <CallIcons.phone className="h-4 w-4" />}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
