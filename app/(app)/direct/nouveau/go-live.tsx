"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MoreIcons } from "@/app/components/call/call-parts";
import { EffectsPanel } from "@/app/components/call/effects-panel";
import { isWebKit, PAINT_SOURCE_STYLE, usePaintedVideo } from "@/app/components/call/fit-video";
import { LiveRoom, type HostKit } from "@/app/components/live/live-room";
import { useWakeLock } from "@/app/components/live/room-parts";
import { I } from "@/app/components/ui/icons";
import { Spinner } from "@/app/components/ui/spinner";
import { useScrollLock } from "@/app/components/ui/sheet";
import { hasEffects, NO_EFFECTS, type EffectsState, type EffectsStatus } from "@/lib/call-effects";
import { callText } from "@/lib/call-i18n";
import { haptic } from "@/lib/haptics";
import { liveApi } from "@/lib/live-api";
import { livesSupported, openCamera, Publisher, streamFx, switchCamera, type Facing, type Jwk } from "@/lib/live-client";
import { liveFx } from "@/lib/live-effects";
import { liveText } from "@/lib/live-i18n";
import { NativeEffects, useEffectsOffered } from "@/lib/native-effects";
import { isNative, NativePublisher } from "@/lib/native-live";
import { useNativeSlots } from "@/app/components/call/native-slots";
import type { LiveError, LivePerson, LiveState } from "@/lib/live-server";

const HINT_KEY = "pq-live-hint-v1";

type Lang = "fr" | "en";
type OnAir = { liveId: string; postId: string; kit: HostKit; initial: LiveState; title: string };
/** The member's own live still on air (their app closed or the page reloaded a moment ago). */
export type Resumable = { liveId: string; postId: string; title: string; state: LiveState };

const failed = { ok: false as const, error: "failed" as LiveError };

/**
 * Before the live: the streamer sees themselves, writes a title if they want and starts.
 * Once Cloudflare has the camera, the same picture carries on in the live room (LiveRoom).
 *
 * `resume`: the streamer was on air seconds ago and landed here again (the app was closed by the
 * phone, the page reloaded). They carry on with the same live, same viewers, or end it.
 */
export function GoLive({ lang, maxHeight, me, jwk, resume }: { lang: Lang; maxHeight: 720 | 1080; me: { person: LivePerson; staff: boolean }; jwk: Jwk | null; resume?: Resumable | null }) {
  const t = liveText(lang);
  // The "followers are notified / keep the app open" note: only the first 3 times this screen opens,
  // and never again after "Ne plus afficher". Counted once per opening of the screen.
  const [showHint, setShowHint] = useState(false);
  useEffect(() => {
    try {
      const seen = JSON.parse(localStorage.getItem(HINT_KEY) ?? "null") as { n?: number; off?: boolean } | null;
      const n = seen?.n ?? 0;
      if (seen?.off || n >= 3) return;
      localStorage.setItem(HINT_KEY, JSON.stringify({ n: n + 1 }));
      setShowHint(true);
    } catch {}
  }, []);
  const hideHint = () => {
    setShowHint(false);
    try {
      localStorage.setItem(HINT_KEY, JSON.stringify({ n: 3, off: true }));
    } catch {}
  };
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const cam = useRef<MediaStream | null>(null);
  // The app sends the camera itself when it can (lib/native-live.ts): the preview is drawn by the
  // app under the see-through page, and the live survives a reload of the page.
  const app = useRef<NativePublisher | null>(null);
  const [nat, setNat] = useState(false);
  const handed = useRef(false);
  const busy = useRef(false);
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState<Facing>("user");
  // iPhone: the preview is painted on a canvas (WebKit's own video layer can stretch it, see FitVideo).
  const stage = useRef<HTMLDivElement>(null);
  const stageCanvas = useRef<HTMLCanvasElement>(null);
  const [paint, setPaint] = useState(false);
  useEffect(() => setPaint(isWebKit()), []);
  usePaintedVideo(paint, video, stage, stageCanvas, { fit: "cover", mirrored: facing === "user", onFail: () => setPaint(false) });
  const [muted, setMuted] = useState(false);
  const [text, setText] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noCamera, setNoCamera] = useState(false);
  const [again, setAgain] = useState<Resumable | null>(resume ?? null);
  const [air, setAir] = useState<OnAir | null>(null);
  useWakeLock(!air);
  useScrollLock(!air);
  useNativeSlots(nat && !air, false, nat && !air);

  // Effects (filters, styles, face effects, backgrounds), the same as in calls: the look picked last
  // time comes back on its own, and viewers see exactly what the preview shows.
  const tc = callText(lang);
  const [fxOpen, setFxOpen] = useState(false);
  const [fx, setFx] = useState<EffectsState>(NO_EFFECTS);
  const [, setFxTick] = useState(0);
  const fxOn = hasEffects(fx);
  const shownTrack = useRef<MediaStreamTrack | null>(null);
  const refresh = () => {
    const s = cam.current;
    // A track swapped inside the stream is not always picked up by the player: give it the stream again.
    const v = s?.getVideoTracks()[0] ?? null;
    if (s && video.current && v !== shownTrack.current) {
      shownTrack.current = v;
      video.current.srcObject = null;
      video.current.srcObject = s;
      void video.current.play().catch(() => undefined);
    }
    setFxTick((n) => n + 1);
  };
  // The app sends the camera: it draws the effects too, and the room finds the look again there.
  const natFx = useRef<NativeEffects | null>(null);
  const [natFxStatus, setNatFxStatus] = useState<EffectsStatus>("idle");
  const fxOffered = useEffectsOffered(nat);
  useEffect(() => {
    if (!nat || air) return;
    const f = new NativeEffects((s, status) => {
      setFx(s);
      setNatFxStatus(status);
    });
    natFx.current = f;
    void f.restore();
    return () => {
      f.forget();
      natFx.current = null;
    };
  }, [nat, air]);
  const applyFx = async (next: EffectsState) => {
    if (natFx.current) return void (await natFx.current.apply(next));
    const s = cam.current;
    if (!s) return;
    setFx(next);
    const f = liveFx(s);
    // Not possible on this phone: the plain camera goes on, and the panel says so.
    if (!(await f.apply(next))) setFx(NO_EFFECTS);
  };

  const show = (s: MediaStream) => {
    cam.current = s;
    if (video.current) video.current.srcObject = s;
    setNoCamera(false);
    setError(null);
    setReady(true);
    const f = liveFx(s);
    f.subscribe(refresh);
    // Every live starts with the plain camera: the look of an earlier call or live is not brought back.
  };

  // Camera on as soon as the screen opens, so the streamer sees themselves before going live.
  const gone = useRef(false);
  const openCam = () => {
    openCamera("user", maxHeight)
      .then((s) => (gone.current ? s.getTracks().forEach((x) => x.stop()) : show(s)))
      .catch(() => {
        if (gone.current) return;
        setNoCamera(true);
        setError(t.camera);
      });
  };
  /** The app's own camera, if it has one. False: the page opens the camera itself. */
  const openApp = async (): Promise<boolean> => {
    // Still on air from before the page reloaded: the app never stopped sending. Back to the room
    // at once (or, if its connection dropped meanwhile, publish again with the same camera).
    const was = await NativePublisher.resume();
    if (gone.current) return true;
    if (was) {
      const mine = was.tag && resume && was.tag.liveId === resume.liveId ? was.tag : null;
      if (!mine) was.publisher.stop();
      else {
        app.current = was.publisher;
        setNat(true);
        setFacing(was.publisher.facing);
        setReady(true);
        if (was.snapshot.mic === false) setMuted(true);
        const prep = await liveApi.prepareLive();
        if (prep?.ok) was.publisher.setIce(prep.ice);
        if (was.snapshot.connected && resume) {
          handed.current = true;
          setAir({
            liveId: mine.liveId,
            postId: mine.postId,
            title: mine.title,
            kit: { publisher: was.publisher, topic: mine.topic, facing: was.publisher.facing, maxHeight: mine.maxHeight, key: mine.key },
            initial: resume.state,
          });
        } else if (resume) void start(resume);
        return true;
      }
    }
    const p = await NativePublisher.open({ role: "host", maxHeight, ice: [], facing: "user", mic: true, title: me.person.display_name });
    if (!p) return false;
    if (gone.current) {
      p.stop();
      return true;
    }
    app.current = p;
    setNat(true);
    setNoCamera(false);
    setError(null);
    setReady(true);
    return true;
  };

  useEffect(() => {
    gone.current = false;
    if (!livesSupported()) return setError(t.unsupported);
    void openApp().then((ok) => !ok && !gone.current && openCam());
    return () => {
      gone.current = true;
      // Left before going live: the camera light goes off. On air, the room owns the camera.
      if (!handed.current && cam.current) {
        streamFx.get(cam.current)?.stop();
        cam.current.getTracks().forEach((x) => x.stop());
      }
      if (!handed.current) app.current?.stop();
      cam.current = null;
      app.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flip = async () => {
    const s = cam.current;
    const a = app.current;
    if ((!s && !a) || busy.current) return;
    busy.current = true;
    haptic("selection");
    const want: Facing = facing === "user" ? "environment" : "user";
    const got = a ? await a.flip(want) : await switchCamera(s!, want, maxHeight);
    busy.current = false;
    if (got) setFacing(got);
    if (got !== want) setError(t.camera);
  };

  const toggleMute = () => {
    const m = !muted;
    haptic("selection");
    setMuted(m);
    cam.current?.getAudioTracks().forEach((x) => (x.enabled = !m));
    app.current?.mute(m);
  };

  /** Starts a new live, or carries on with `again`. The camera stays on if it does not work, for another try. */
  const start = async (carryOn: Resumable | null) => {
    const stream = cam.current;
    const native = app.current;
    if ((!stream && !native) || busy.current) return;
    busy.current = true;
    setError(null);
    setStarting(true);
    haptic("medium");
    const stop = (why?: LiveError | null) => {
      busy.current = false;
      setStarting(false);
      setError(t.errors[why ?? "failed"] ?? t.errors.failed);
    };
    const title = carryOn ? carryOn.title : text.replace(/\s+/g, " ").trim();
    const prep = await liveApi.prepareLive();
    if (!prep?.ok) return stop(prep?.error);
    native?.setIce(prep.ice);
    const publisher = native ?? new Publisher(stream!, { role: "host", maxHeight: prep.maxHeight, ice: prep.ice });
    // The app keeps which live it sends, to find it again after a reload of the page.
    const tag = (m: { liveId: string; postId: string; hostTopic: string; key: string }) =>
      isNative(publisher) && publisher.setTag({ liveId: m.liveId, postId: m.postId, topic: m.hostTopic, key: m.key, title, maxHeight: prep.maxHeight });
    // The live exists on the server from the moment it answers, even if this phone then fails to
    // finish the connection: remember it, to close it rather than leave an empty live behind.
    let made: { liveId: string; postId: string; hostTopic: string; key: string } | null = null;
    const res = await publisher.start(async (offer, tracks) => {
      if (carryOn) {
        const r = (await liveApi.republishLive(carryOn.liveId, offer, tracks)) ?? failed;
        if (r.ok) tag((made = { liveId: carryOn.liveId, postId: carryOn.postId, hostTopic: r.hostTopic, key: r.key }));
        return r;
      }
      const r = (await liveApi.goLive({ offer, tracks, text: title, communeId: null })) ?? failed;
      if (r.ok) tag((made = { liveId: r.liveId, postId: r.postId, hostTopic: r.hostTopic, key: r.key }));
      return r;
    });
    const live = made as { liveId: string; postId: string; hostTopic: string; key: string } | null;
    if (!res.ok || !live) {
      if (live && !carryOn) void liveApi.endLive(live.liveId);
      if (carryOn && !res.ok && res.error === "ended") setAgain(null);
      return stop(res.ok ? null : res.error);
    }
    handed.current = true;
    busy.current = false;
    setAir({
      liveId: live.liveId,
      postId: live.postId,
      title,
      kit: { publisher, topic: live.hostTopic, facing, maxHeight: prep.maxHeight, key: live.key },
      initial: carryOn?.state ?? { status: "live", viewers: 0, version: 1, stage: [{ uid: me.person.id, role: "host", person: me.person }], me: "host", startedAt: new Date().toISOString() },
    });
  };

  const endOld = async () => {
    if (!again || busy.current) return;
    busy.current = true;
    await liveApi.endLive(again.liveId);
    busy.current = false;
    setAgain(null);
  };

  if (air) {
    return <LiveRoom liveId={air.liveId} postId={air.postId} lang={lang} me={me} initial={air.initial} initialComments={[]} jwk={jwk} title={air.title} kit={air.kit} startMuted={muted} />;
  }

  const round = "tap flex h-11 w-11 items-center justify-center rounded-full";
  return (
    <div data-covers-bar data-call-root={nat ? "" : undefined} className={`kb-fit fixed inset-0 z-[60] overflow-hidden text-white ${nat ? "bg-transparent" : "bg-black"}`} role="region" aria-label={t.go}>
      <div ref={stage} className="absolute inset-0">
        {nat && <div data-native-video="local" data-fit="cover" aria-hidden="true" className="absolute inset-0" />}
        {!nat && <video ref={video} autoPlay playsInline muted style={paint ? PAINT_SOURCE_STYLE : undefined} className={paint ? "" : `absolute inset-0 h-full w-full object-cover ${facing === "user" ? "-scale-x-100" : ""}`} />}
        {paint && !nat && <canvas ref={stageCanvas} aria-hidden="true" className="absolute inset-0 block h-full w-full" />}
      </div>
      {!ready && !error && (
        <p className="absolute inset-0 flex items-center justify-center"><Spinner /></p>
      )}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-gradient-to-b from-black/60 to-transparent px-3 pb-10" style={{ paddingTop: "calc(env(safe-area-inset-top) + 10px)" }}>
        <button type="button" onClick={() => (history.length > 1 ? router.back() : router.push("/direct"))} aria-label={t.close} className={`${round} bg-black/40`}>
          <I.x className="h-6 w-6" />
        </button>
        {ready && (
          <div className="flex flex-col gap-2">
            <button type="button" onClick={() => void flip()} disabled={starting} aria-label={t.flip} className={`${round} bg-black/40`}>
              <I.repost className="h-5 w-5" />
            </button>
            <button type="button" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? t.unmute : t.mute} className={`${round} ${muted ? "bg-white text-black" : "bg-black/40"}`}>
              <I.mic className="h-5 w-5" />
            </button>
            {fxOffered && <button type="button" onClick={() => (haptic("selection"), setFxOpen(true))} disabled={starting} aria-label={tc.effects} title={tc.effects} className={`${round} ${fxOn ? "bg-white text-black" : "bg-black/40"}`}>
              <MoreIcons.sparkles className="h-5 w-5" />
            </button>}
          </div>
        )}
      </div>

      {fxOpen && (nat || cam.current) && (
        <div className="absolute inset-0 z-50">
          <EffectsPanel
            t={tc}
            stream={cam.current}
            mirrored={facing === "user"}
            native={nat}
            state={fx}
            status={nat || !cam.current ? natFxStatus : liveFx(cam.current).status}
            onChange={(n) => void applyFx(n)}
            onPhoto={(file) => {
              if (natFx.current) return void natFx.current.setPhoto(file);
              const s = cam.current;
              if (!s) return;
              setFx((x) => ({ ...x, bg: "photo" }));
              void liveFx(s).photo(file);
            }}
            onFlip={() => void flip()}
            canFlip
            onClose={() => setFxOpen(false)}
          />
        </div>
      )}

      {/* Pinned to the top of the keyboard while one is open (--kb-inset, set by KeyboardAware): an
          absolute block ignores the .kb-fit padding, so the title field stayed under the keyboard. */}
      <div className="absolute inset-x-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-4 pt-16" style={{ bottom: "var(--kb-inset, 0px)", paddingBottom: "calc(env(safe-area-inset-bottom) + 14px)" }}>
        <div className="mx-auto max-w-md">
          {error && (
            <div role="alert" className="mb-3 rounded-2xl bg-black/75 px-4 py-3 text-[14px] leading-snug">
              <p>{error}</p>
              {noCamera && (
                <button type="button" onClick={() => { setError(null); setNoCamera(false); openCam(); }} className="tap mt-2 h-10 rounded-full bg-white px-4 text-[14px] font-bold text-black">{t.retry}</button>
              )}
            </div>
          )}
          {again ? (
            <>
              <p className="text-[18px] font-bold">{t.resumeTitle}</p>
              <p className="mt-1 text-[14px] leading-snug text-white/85">{t.resumeHint}</p>
              <button type="button" onClick={() => void start(again)} disabled={!ready || starting} className="tap mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#e0245e] text-[17px] font-bold disabled:opacity-50">
                {starting ? <><Spinner /> {t.starting}</> : <><span className="h-2.5 w-2.5 rounded-full bg-white" /> {t.resume}</>}
              </button>
              <button type="button" onClick={() => void endOld()} disabled={starting} className="tap mt-2 flex h-12 w-full items-center justify-center rounded-full border border-white/30 text-[16px] font-bold disabled:opacity-50">{t.resumeEnd}</button>
            </>
          ) : (
            <>
              <label className="sr-only" htmlFor="live-title">{t.titleLabel}</label>
              <input
                id="live-title"
                value={text}
                maxLength={280}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), void start(null))}
                enterKeyHint="go"
                autoComplete="off"
                placeholder={t.titlePlaceholder}
                disabled={starting}
                className="h-12 w-full rounded-2xl border border-white/25 bg-black/45 px-4 text-[16px] text-white placeholder:text-white/60 focus:border-white/50 focus:outline-none"
              />
              <button type="button" onClick={() => void start(null)} disabled={!ready || starting} className="tap mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#e0245e] text-[17px] font-bold disabled:opacity-50">
                {starting ? <><Spinner /> {t.starting}</> : <><span className="h-2.5 w-2.5 rounded-full bg-white" /> {t.go}</>}
              </button>
              {showHint && (
                <p className="mt-3 text-center text-[13px] leading-snug text-white/80">
                  {t.hint} {t.keepOpen}{" "}
                  <button type="button" onClick={hideHint} className="tap font-semibold text-white underline underline-offset-2">{t.hideHint}</button>
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
