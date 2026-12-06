"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LiveRoom, type HostKit } from "@/app/components/live/live-room";
import { useWakeLock } from "@/app/components/live/room-parts";
import { I } from "@/app/components/ui/icons";
import { Spinner } from "@/app/components/ui/spinner";
import { useScrollLock } from "@/app/components/ui/sheet";
import { haptic } from "@/lib/haptics";
import { goLive, prepareLive, type LivePerson, type LiveState } from "@/lib/live-actions";
import { livesSupported, openCamera, Publisher, type Facing, type Jwk } from "@/lib/live-client";
import { liveText } from "@/lib/live-i18n";

type Lang = "fr" | "en";
type OnAir = { liveId: string; postId: string; kit: HostKit; initial: LiveState; title: string };

/**
 * Before the live: the streamer sees themselves, writes a title if they want and starts.
 * Once Cloudflare has the camera, the same picture carries on in the live room (LiveRoom).
 */
export function GoLive({ lang, maxHeight, me, jwk }: { lang: Lang; maxHeight: 720 | 1080; me: { person: LivePerson; staff: boolean }; jwk: Jwk | null }) {
  const t = liveText(lang);
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const cam = useRef<MediaStream | null>(null);
  const handed = useRef(false);
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState<Facing>("user");
  const [muted, setMuted] = useState(false);
  const [text, setText] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [air, setAir] = useState<OnAir | null>(null);
  useWakeLock(!air);
  useScrollLock(!air);

  const show = (s: MediaStream) => {
    cam.current = s;
    if (video.current) video.current.srcObject = s;
    setReady(true);
  };

  // Camera on as soon as the screen opens, so the streamer sees themselves before going live.
  useEffect(() => {
    if (!livesSupported()) return setError(t.unsupported);
    let gone = false;
    openCamera("user", maxHeight)
      .then((s) => (gone ? s.getTracks().forEach((x) => x.stop()) : show(s)))
      .catch(() => !gone && setError(t.camera));
    return () => {
      gone = true;
      // Left before going live: the camera light goes off. On air, the room owns the camera.
      if (!handed.current) cam.current?.getTracks().forEach((x) => x.stop());
      cam.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flip = async () => {
    const s = cam.current;
    if (!s || starting) return;
    const next: Facing = facing === "user" ? "environment" : "user";
    haptic("selection");
    try {
      const v = (await openCamera(next, maxHeight, false)).getVideoTracks()[0];
      const old = s.getVideoTracks()[0];
      if (old) {
        s.removeTrack(old);
        old.stop();
      }
      s.addTrack(v);
      setFacing(next);
    } catch {
      setError(t.camera);
    }
  };

  const toggleMute = () => {
    const m = !muted;
    haptic("selection");
    setMuted(m);
    cam.current?.getAudioTracks().forEach((x) => (x.enabled = !m));
  };

  const start = async () => {
    const stream = cam.current;
    if (!stream || starting) return;
    setError(null);
    setStarting(true);
    haptic("medium");
    const title = text.replace(/\s+/g, " ").trim();
    const prep = await prepareLive().catch(() => null);
    if (!prep?.ok) {
      setStarting(false);
      return setError(t.errors[prep?.error ?? "failed"]);
    }
    const publisher = new Publisher(stream, { role: "host", maxHeight: prep.maxHeight, ice: prep.ice });
    const res = await publisher.start((offer, tracks) => goLive({ offer, tracks, text: title, communeId: null }));
    if (!res.ok) {
      // Only the connection is dropped: the camera stays on for another try.
      publisher.pc?.close();
      setStarting(false);
      return setError(t.errors[res.error] ?? t.errors.failed);
    }
    handed.current = true;
    setAir({
      liveId: res.liveId,
      postId: res.postId,
      title,
      kit: { publisher, topic: res.hostTopic, facing, maxHeight: prep.maxHeight },
      initial: { status: "live", viewers: 0, version: 1, stage: [{ uid: me.person.id, role: "host", person: me.person }], me: "host", startedAt: new Date().toISOString() },
    });
  };

  if (air) {
    return <LiveRoom liveId={air.liveId} postId={air.postId} lang={lang} me={me} initial={air.initial} initialComments={[]} jwk={jwk} title={air.title} kit={air.kit} startMuted={muted} />;
  }

  const round = "tap flex h-11 w-11 items-center justify-center rounded-full";
  return (
    <div className="kb-fit fixed inset-0 z-[60] overflow-hidden bg-black text-white" role="region" aria-label={t.go}>
      <video ref={video} autoPlay playsInline muted className={`absolute inset-0 h-full w-full object-cover ${facing === "user" ? "-scale-x-100" : ""}`} />
      {!ready && !error && (
        <p className="absolute inset-0 flex items-center justify-center"><Spinner /></p>
      )}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-gradient-to-b from-black/60 to-transparent px-3 pb-10" style={{ paddingTop: "calc(env(safe-area-inset-top) + 10px)" }}>
        <button type="button" onClick={() => (history.length > 1 ? router.back() : router.push("/direct"))} aria-label={t.close} className={`${round} bg-black/40`}>
          <I.x className="h-6 w-6" />
        </button>
        {ready && (
          <div className="flex flex-col gap-2">
            <button type="button" onClick={() => void flip()} aria-label={t.flip} className={`${round} bg-black/40`}>
              <I.repost className="h-5 w-5" />
            </button>
            <button type="button" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? t.unmute : t.mute} className={`${round} ${muted ? "bg-white text-black" : "bg-black/40"}`}>
              <I.mic className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>

      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-4 pt-16" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 14px)" }}>
        <div className="mx-auto max-w-md">
          {error && <p role="alert" className="mb-3 rounded-2xl bg-black/75 px-4 py-3 text-[14px] leading-snug">{error}</p>}
          <label className="sr-only" htmlFor="live-title">{t.titleLabel}</label>
          <input
            id="live-title"
            value={text}
            maxLength={280}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), void start())}
            enterKeyHint="go"
            autoComplete="off"
            placeholder={t.titlePlaceholder}
            disabled={starting}
            className="h-12 w-full rounded-2xl border border-white/25 bg-black/45 px-4 text-[16px] text-white placeholder:text-white/60 focus:border-white/50 focus:outline-none"
          />
          <button type="button" onClick={() => void start()} disabled={!ready || starting} className="tap mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#e0245e] text-[17px] font-bold disabled:opacity-50">
            {starting ? <><Spinner /> {t.starting}</> : <><span className="h-2.5 w-2.5 rounded-full bg-white" /> {t.go}</>}
          </button>
          <p className="mt-3 text-center text-[13px] leading-snug text-white/80">{t.hint} {t.keepOpen}</p>
        </div>
      </div>
    </div>
  );
}
