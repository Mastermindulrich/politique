"use client";

import { shareLink } from "@/lib/native-media";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { hasEffects, NO_EFFECTS, type EffectsState, type EffectsStatus } from "@/lib/call-effects";
import { callText } from "@/lib/call-i18n";
import { haptic } from "@/lib/haptics";
import { liveApi } from "@/lib/live-api";
import { listenRequests, Publisher, Receiver, reopenMicrophone, Signals, streamFx, switchCamera, openCamera, watchingSupported, type Facing, type Jwk, type Reception } from "@/lib/live-client";
import { onAir } from "@/lib/live-busy";
import { liveText } from "@/lib/live-i18n";
import type { LiveComment, LiveError, LivePerson, LiveState } from "@/lib/live-server";
import { Avatar } from "../ui/avatar";
import { NameBadge } from "../ui/badge";
import { I } from "../ui/icons";
import { ActionSheet, Sheet, useConfirm, useOverlayHistory, useScrollLock, type SheetAction } from "../ui/sheet";
import { Spinner } from "../ui/spinner";
import { useToast } from "../ui/toast";
import { LivePill } from "./live-card";
import { addComments, CommentStream, REACTIONS, Tile, useClock, useDoubleTapHearts, useFloaters, useInstance, useWakeLock } from "./room-parts";
import { MoreIcons } from "../call/call-parts";
import { SendToChatSheet } from "../share/send-to-chat";
import { useNativeSlots } from "../call/native-slots";
import { NativeEffects, useEffectsOffered } from "@/lib/native-effects";
import { isNative, NativePublisher, type AnyPublisher } from "@/lib/native-live";

// Only the people on screen open the effects: viewers never download them.
const EffectsPanel = dynamic(() => import("../call/effects-panel").then((m) => m.EffectsPanel), { ssr: false });
const loadFx = () => import("@/lib/live-effects").then((m) => m.liveFx);

type Lang = "fr" | "en";
/** What the streamer's phone brings into the room: its camera, already on its way to Cloudflare. */
export type HostKit = { publisher: AnyPublisher; topic: string; facing: Facing; maxHeight: 720 | 1080; /** Names the connection this phone sends on (see liveBeat). */ key: string };

type Props = {
  liveId: string;
  postId: string;
  lang: Lang;
  /** The signed-in member, or null for a visitor (who can watch, not write). */
  me: { person: LivePerson; staff: boolean } | null;
  initial: LiveState;
  initialComments: LiveComment[];
  /** The key room events are checked against (lib/live.ts). */
  jwk: Jwk | null;
  title: string;
  kit?: HostKit;
  /** The streamer switched their microphone off before starting. */
  startMuted?: boolean;
};

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const failed = { ok: false as const, error: "failed" as LiveError };
/** How long this phone keeps trying to get its camera back on air after the network dropped (the server waits a minute). */
const HEAL_FOR = 55_000;

/**
 * The live room, the same screen for everyone: the streamer, the guests on screen with them and
 * the viewers. Faces on top, comments running below (over the picture when one person is on
 * screen, as in the big apps), reactions floating up the side. On a computer the comments get
 * their own column.
 *
 * Nothing here trusts one request to arrive. Every question to the server may come back empty
 * (`null`: no network just then) and is simply asked again; only a clear "ended" ends the room.
 */
export function LiveRoom({ liveId, postId, lang, me, initial, initialComments, jwk, title, kit, startMuted = false }: Props) {
  const t = liveText(lang);
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const myId = me?.person.id ?? null;

  const [toChat, setToChat] = useState(false);
  const [state, setState] = useState<LiveState>(initial);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [streams, setStreams] = useState<Map<string, MediaStream>>(new Map());
  const [reception, setReception] = useState<Reception>(kit ? "playing" : "connecting");
  const receptionRef = useRef(reception);
  receptionRef.current = reception;
  const [comments, setComments] = useState<LiveComment[]>(initialComments);
  const lastComment = useRef(0);
  lastComment.current = comments.length ? comments[comments.length - 1].id : lastComment.current;

  // This phone's own camera, when it is on screen.
  const pub = useRef<AnyPublisher | null>(kit?.publisher ?? null);
  // The camera is sent by the app (lib/native-live.ts): the app draws it under the page.
  const [nat, setNat] = useState(isNative(kit?.publisher));
  const [local, setLocal] = useState<MediaStream | null>(kit?.publisher.stream ?? null);
  const [facing, setFacing] = useState<Facing>(kit?.facing ?? "user");
  const facingRef = useRef(facing);
  facingRef.current = facing;
  const [muted, setMuted] = useState(startMuted);
  const [joining, setJoining] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [weak, setWeak] = useState(false);
  const [endNote, setEndNote] = useState<string | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(initial.status === "ended" ? Date.now() : null);
  const [peak, setPeak] = useState(initial.viewers);

  const [silent, setSilent] = useState(false);
  const [say, setSay] = useState("");
  const sayRef = useRef(say);
  sayRef.current = say;
  const [sending, setSending] = useState(false);
  // While writing, the comment field takes the whole row (the round buttons come back after).
  const [typing, setTyping] = useState(false);
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
  const [picked, setPicked] = useState<LiveComment | null>(null);
  const [requests, setRequests] = useState<{ person: LivePerson; status: "requested" | "invited" }[]>([]);
  const [reqOpen, setReqOpen] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const floaters = useFloaters();
  const pushFloat = useRef(floaters.push);
  pushFloat.current = floaters.push;

  const ended = state.status === "ended" || reception === "ended";
  const endedRef = useRef(ended);
  endedRef.current = ended;
  const onScreen = Boolean(local);
  const isHost = Boolean(kit);
  const natOn = nat && onScreen && !ended;
  useNativeSlots(natOn, false, natOn);

  // ----- Effects for the people on screen (the same as in calls and on the go-live screen) -----
  const tc = callText(lang);
  const [fxOpen, setFxOpen] = useState(false);
  const [fx, setFx] = useState<EffectsState>(NO_EFFECTS);
  const [fxStatus, setFxStatus] = useState<EffectsStatus>("idle");
  const [viewTick, setViewTick] = useState(0);
  const shownTrack = useRef<MediaStreamTrack | null>(null);
  const fxBusy = useRef(false);
  // The streamer's look from the go-live screen carries on here.
  useEffect(() => {
    if (!local) return;
    const f = streamFx.get(local) as { current?: () => EffectsState | null; status?: EffectsStatus; subscribe?: (fn: () => void) => () => void } | undefined;
    fxBusy.current = Boolean(f?.subscribe);
    if (!f?.subscribe) return;
    setFx(f.current?.() ?? NO_EFFECTS);
    const on = () => {
      setFxStatus(f.status ?? "idle");
      const v = local.getVideoTracks()[0] ?? null;
      if (v !== shownTrack.current) {
        shownTrack.current = v;
        setViewTick((n) => n + 1);
      }
    };
    on();
    return f.subscribe(on);
  }, [local]);
  // A track swapped inside the stream is not always picked up by the player: show a fresh stream of it.
  const localView = useMemo(() => (local && viewTick ? new MediaStream(local.getVideoTracks()) : local), [local, viewTick]);
  // Lives sent by the app: it draws the effects, the page keeps the panel and the choice.
  const natFx = useRef<NativeEffects | null>(null);
  const fxOffered = useEffectsOffered(natOn);
  useEffect(() => {
    if (!natOn) return;
    const f = new NativeEffects((s, status) => {
      setFx(s);
      setFxStatus(status);
    });
    natFx.current = f;
    // The look of the go-live screen carries on here.
    void f.restore();
    return () => {
      f.forget();
      natFx.current = null;
      setFx(NO_EFFECTS);
    };
  }, [natOn]);
  const applyFx = async (next: EffectsState) => {
    if (natFx.current) return void (await natFx.current.apply(next));
    const p = pub.current;
    if (!p || !local) return;
    setFx(next);
    const liveFx = await loadFx();
    const f = liveFx(local);
    if (!fxBusy.current) {
      // First use in this room: follow the picture and the status from now on.
      fxBusy.current = true;
      const on = () => {
        setFxStatus(f.status);
        const v = local.getVideoTracks()[0] ?? null;
        if (v !== shownTrack.current) {
          shownTrack.current = v;
          setViewTick((n) => n + 1);
        }
      };
      f.subscribe(on);
    }
    if (!(await f.apply(next, p.putVideo))) setFx(NO_EFFECTS);
  };
  const openFx = () => {
    haptic("selection");
    setFxOpen(true);
  };
  useEffect(() => {
    if (!onScreen || ended) setFxOpen(false);
  }, [onScreen, ended]);

  const clock = useClock(Date.parse(state.startedAt) || null, endedAt);
  useWakeLock(!ended);
  useScrollLock(true);

  const finish = (note?: string | null) => {
    if (note && !endedRef.current) setEndNote(note);
    setState((s) => (s.status === "ended" ? s : { ...s, status: "ended", viewers: 0 }));
  };

  // ----- Connections: one receiver, one room channel, for the life of the screen -----
  const receiver = useInstance(
    () =>
      new Receiver(liveId, {
        onStreams: setStreams,
        onState: (s) => {
          stateRef.current = s;
          setState(s);
        },
        onReception: setReception,
        onScreen: () => Boolean(pub.current),
      }),
    (r) => r.stop(),
  );

  /** What was missed while the room's channel was away (or said nothing): one trip to the server. */
  const catching = useRef(false);
  const catchUp = async () => {
    if (catching.current || endedRef.current) return;
    catching.current = true;
    const r = await liveApi.catchUp(liveId, lastComment.current);
    catching.current = false;
    if (!r) return;
    if (r.comments.length) setComments((x) => addComments(x, r.comments));
    const s = r.state;
    if (!s) return;
    if (s.status === "ended") return finish();
    if (s.version !== stateRef.current.version || s.me !== stateRef.current.me) void receiver.current?.sync();
    else setState((x) => (x.viewers === s.viewers ? x : { ...x, viewers: s.viewers }));
  };
  const catchUpRef = useRef(catchUp);
  catchUpRef.current = catchUp;

  const signals = useInstance(
    () =>
      new Signals(liveId, jwk, {
        onComment: (c) => setComments((x) => addComments(x, [c])),
        onUncomment: (id) => setComments((x) => x.filter((c) => c.id !== id)),
        onReact: (e) => pushFloat.current(e),
        onBack: () => void catchUpRef.current(),
        onNews: (n) => {
          if (n.s === "ended") return finish(n.by === "owner" ? liveText(lang).endedOwner : null);
          setState((s) => (s.viewers === n.n ? s : { ...s, viewers: n.n }));
          // This is about me (an invitation, being taken off), or I am on screen: at once.
          if (myId && (n.i === myId || n.x === myId)) void receiver.current?.sync();
          // Someone came on or left the screen: every phone asks, each at its own moment.
          else if (n.v !== stateRef.current.version) pub.current ? void receiver.current?.sync() : receiver.current?.nudge(1500);
        },
      }),
    (s) => s.leave(),
  );

  useEffect(() => {
    if (!watchingSupported()) return setReception("failed");
    if (initial.status === "live") void receiver.current?.sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setPeak((p) => Math.max(p, state.viewers));
  }, [state.viewers]);

  // The server speaks in the room at least every 15 s while the live is on. If the channel is
  // away (a weak network, or too many people connected at once) or has said nothing for a while
  // (the live may have ended without us hearing it), ask the server instead; and once each time
  // the phone comes back to this screen or to the network.
  useEffect(() => {
    if (ended) return;
    const timer = window.setInterval(() => {
      const sig = signals.current;
      if (!sig || !sig.joined || Date.now() - sig.heardAt > 40_000) void catchUpRef.current();
    }, 10_000);
    const back = () => {
      if (document.visibilityState !== "visible") return;
      void catchUpRef.current();
      if (receptionRef.current === "failed") receiver.current?.restart();
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, liveId]);

  // ----- The streamer: "still here" every 15 s, and the requests to come on screen -----
  const loadRequests = () => void liveApi.stageRequests(liveId).then((r) => r && setRequests(r));
  const sendKey = useRef(kit?.key ?? "");
  useEffect(() => {
    if (!kit || ended) return;
    let busy = false;
    let missed = 0;
    const beat = async () => {
      if (busy) return;
      busy = true;
      const sent = sendKey.current;
      const r = await liveApi.liveBeat(liveId, sent);
      busy = false;
      if (endedRef.current) return;
      if (!r || r.status === "unsure") {
        // No answer this time. The live goes on; say so only if it lasts.
        if (++missed >= 2) setWeak(true);
        return;
      }
      missed = 0;
      setWeak(false);
      if (r.status === "ended") return finish(r.by === "timeout" ? t.endedNetwork : t.endedOwner);
      // The member carried the live on from another phone: this camera is no longer the one on air.
      // (Unless this phone itself just reconnected and the question was asked with its old name.)
      if (r.status === "moved") return healing.current || sent !== sendKey.current ? undefined : finish(t.moved);
      setState((s) => (s.viewers === r.viewers ? s : { ...s, viewers: r.viewers }));
      if (r.version !== stateRef.current.version) void receiver.current?.sync();
      loadRequests();
    };
    const timer = window.setInterval(() => void beat(), 15_000);
    // Back on this screen or on the network: say "still here" at once rather than up to 15 s later.
    const now = () => document.visibilityState === "visible" && void beat();
    document.addEventListener("visibilitychange", now);
    window.addEventListener("online", now);
    const stop = listenRequests(kit.topic, loadRequests);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("online", now);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit, ended, liveId]);

  /** This phone leaves the screen (a guest), and says so unless the server already knows. */
  const offStage = (tell: boolean) => {
    pub.current?.stop();
    pub.current = null;
    setLocal(null);
    setMuted(false);
    if (tell) void liveApi.leaveStage(liveId).then(() => receiver.current?.sync());
    // Our own picture was left out while we were on screen: nothing to change for the others.
  };

  // ----- A guest on screen: "still on screen" every 15 s; the answer says if the server agrees -----
  useEffect(() => {
    if (kit || !onScreen || ended) return;
    const timer = window.setInterval(async () => {
      const r = await liveApi.stageBeat(liveId);
      if (r && !r.on && pub.current && !endedRef.current) {
        offStage(false);
        void receiver.current?.sync();
      }
    }, 15_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit, onScreen, ended, liveId]);

  // ----- This phone's camera lost its way to Cloudflare (Wi-Fi to mobile data): publish again -----
  const healing = useRef(false);
  const heal = async () => {
    const p = pub.current;
    if (!p || healing.current || endedRef.current) return;
    healing.current = true;
    setNotice(t.lostNetwork);
    const since = Date.now();
    let ok = false;
    let over = false;
    for (let i = 0; pub.current === p && !endedRef.current && Date.now() - since < HEAL_FOR; i++) {
      const r = await p.restart(async (offer, tracks) => {
        if (!kit) return (await liveApi.joinStage(liveId, offer, tracks)) ?? failed;
        const again = (await liveApi.republishLive(liveId, offer, tracks)) ?? failed;
        if (again.ok) sendKey.current = again.key;
        return again;
      });
      if (r.ok) {
        ok = true;
        break;
      }
      if (r.error === "ended" || r.error === "forbidden") {
        over = true;
        break;
      }
      await sleep(Math.min(1500 * (i + 1), 5000));
    }
    healing.current = false;
    setNotice(null);
    if (ok) return void receiver.current?.sync();
    if (endedRef.current || pub.current !== p) return;
    if (kit) {
      // A minute without a way out: the server has closed the live by now.
      void liveApi.endLive(liveId);
      finish(t.endedNetwork);
    } else {
      offStage(!over);
      toast({ text: t.errors.failed, error: true });
    }
  };
  useEffect(() => {
    const p = pub.current;
    if (!p) return;
    p.onLost = () => void heal();
    // Android's "End live" in the notification: the app already stopped the camera.
    if (isNative(p)) {
      p.onStopped = () => {
        if (pub.current !== p || endedRef.current) return;
        pub.current = null;
        if (kit) {
          finish();
          void tellEnd();
        } else offStage(true);
      };
    }
  });

  const rewatch = useRef<() => void>(() => {});
  // The phone took the camera or the microphone away (a phone call, another app, a cable pulled
  // out): open it again. A track we stop ourselves does not come through here.
  useEffect(() => {
    if (!local || ended) return;
    const height = kit?.maxHeight ?? 720;
    let busy = false;
    // With an effect on, the camera sits behind the effects picture (lib/live-effects.ts): watched too.
    const ours = (track: MediaStreamTrack) => local.getTracks().includes(track) || streamFx.get(local)?.raw() === track;
    const again = async (e: Event) => {
      const track = e.target as MediaStreamTrack;
      if (busy || !pub.current || pub.current.stream !== local || !ours(track)) return;
      busy = true;
      await sleep(600);
      const p = pub.current;
      if (p && p.stream === local && ours(track)) {
        if (track.kind === "video") {
          const got = await switchCamera(local, facingRef.current, height, p.putVideo);
          if (got) setFacing(got);
          else toast({ text: t.camera, error: true });
        } else if (!(await reopenMicrophone(local, p.putAudio))) toast({ text: t.camera, error: true });
        watchTracks();
      }
      busy = false;
    };
    const watched = new Set<MediaStreamTrack>();
    const watchTracks = () => {
      const raw = streamFx.get(local)?.raw();
      [...local.getTracks(), ...(raw ? [raw] : [])].forEach((x) => {
        if (watched.has(x)) return;
        watched.add(x);
        x.addEventListener("ended", again);
      });
    };
    rewatch.current = watchTracks;
    watchTracks();
    local.addEventListener("addtrack", watchTracks);
    return () => {
      local.removeEventListener("addtrack", watchTracks);
      watched.forEach((x) => x.removeEventListener("ended", again));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, ended]);

  // Taken off the screen by the streamer, or the live ended: the camera stops.
  useEffect(() => {
    if (!pub.current) return;
    if (ended) {
      pub.current.stop();
      pub.current = null;
      setLocal(null);
    } else if (!kit && state.me !== "guest" && !joining) offStage(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, state.me, joining]);

  useEffect(() => {
    if (ended && !endedAt) {
      setEndedAt(Date.now());
      receiver.current?.stop();
      haptic("medium");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  // While this phone is on screen, someone who calls hears "busy" (call-provider reads this).
  useEffect(() => {
    onAir.value = onScreen && !ended;
    return () => {
      onAir.value = false;
    };
  }, [onScreen, ended]);

  // Leaving the screen for good: the streamer's live ends, a guest leaves the screen. The request
  // is sent so that it outlives the page.
  const leaveTimer = useRef(0);
  useEffect(() => {
    window.clearTimeout(leaveTimer.current);
    const bye = () => {
      if (!pub.current) return;
      if (!endedRef.current) void (kit ? liveApi.endLive(liveId) : liveApi.leaveStage(liveId));
      pub.current.stop();
      pub.current = null;
    };
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      leaveTimer.current = window.setTimeout(bye, 150);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ----- Actions -----
  const fail = (error?: keyof typeof t.errors | null) => toast({ text: (error && t.errors[error]) || t.errors.failed, error: true });

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = say.trim();
    if (!body || sending) return;
    setSending(true);
    setSay("");
    const r = await liveApi.sendLiveComment(liveId, body);
    setSending(false);
    if (r?.ok) setComments((x) => addComments(x, [r.comment]));
    else {
      // Give the words back, unless something new was typed meanwhile.
      if (!sayRef.current.trim()) setSay(body);
      fail(r?.error);
    }
  };

  const reactWith = (emoji: string) => {
    haptic("light");
    floaters.push(emoji);
    signals.current?.react(emoji);
  };
  const taps = useDoubleTapHearts(() => reactWith("❤️"));

  const unmuteAll = () => {
    // Inside the tap itself, so the browser accepts to play sound.
    stage.current?.querySelectorAll<HTMLVideoElement>("video[data-live-remote]").forEach((v) => {
      v.muted = false;
      void v.play().catch(() => undefined);
    });
    setSilent(false);
  };

  const toggleMute = () => {
    const m = !muted;
    haptic("selection");
    setMuted(m);
    pub.current?.mute(m);
  };

  const flipping = useRef(false);
  const flip = async () => {
    const p = pub.current;
    if (!p || flipping.current) return;
    flipping.current = true;
    haptic("selection");
    const want: Facing = facing === "user" ? "environment" : "user";
    const got = isNative(p) ? await p.flip(want) : await switchCamera(p.stream, want, kit?.maxHeight ?? 720, p.putVideo);
    flipping.current = false;
    rewatch.current();
    if (got) setFacing(got);
    if (got !== want) toast({ text: t.camera, error: true });
  };

  /** Tells the server the live is over, again a little later if the first try did not get through. */
  const tellEnd = async () => {
    for (let i = 0; i < 3; i++) {
      if ((await liveApi.endLive(liveId))?.ok) return;
      await sleep(2000 * (i + 1));
    }
  };

  // The streamer on air: the back button (or the back gesture) asks before ending, it does not
  // just leave; and closing the tab on a computer asks too.
  const [guard, setGuard] = useState(true);
  const end = async () => {
    const yes = await confirm({ title: t.endAsk, body: t.endHint, confirm: t.end, cancel: t.keep, danger: true });
    if (!yes) return setGuard(true);
    finish();
    void tellEnd();
  };
  useOverlayHistory(isHost && !ended && guard, () => {
    setGuard(false);
    void end();
  });
  useEffect(() => {
    if (!isHost || ended) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [isHost, ended]);

  // "I asked to come on screen", remembered for this live in this tab (a reload keeps it). Not taken
  // from the previous state: a late answer from the server can show "viewer" in between.
  const askKey = `pq-live-asked-${liveId}`;
  const asked = useRef(false);
  useEffect(() => {
    try {
      asked.current = sessionStorage.getItem(askKey) === "1";
    } catch {}
  }, [askKey]);
  const setAsked = (v: boolean) => {
    asked.current = v;
    try {
      if (v) sessionStorage.setItem(askKey, "1");
      else sessionStorage.removeItem(askKey);
    } catch {}
  };

  const ask = async () => {
    if (!me) return router.push("/connexion");
    haptic("light");
    if (state.me === "requested") {
      setAsked(false);
      setState((s) => ({ ...s, me: "viewer" }));
      return void liveApi.leaveStage(liveId);
    }
    setAsked(true);
    const r = await liveApi.requestStage(liveId);
    if (!r?.ok) {
      setAsked(false);
      return fail(r?.error);
    }
    setState((s) => ({ ...s, me: "requested" }));
    toast({ text: t.askSent });
  };

  const joiningRef = useRef(false);
  const acceptInvite = async () => {
    if (joiningRef.current) return;
    joiningRef.current = true;
    setJoining(true);
    let cam: MediaStream | null = null;
    try {
      const prep = await liveApi.prepareLive();
      if (!prep?.ok) throw new Error(prep?.error ?? "failed");
      // The app sends the camera itself when it can (survives a reload of the page); else the page does.
      const app = await NativePublisher.open({ role: "guest", maxHeight: 720, ice: prep.ice, facing: "user", mic: true, title: title || "POLITIQUE" });
      if (!app) cam = await openCamera("user", 720).catch(() => null);
      if (!app && !cam) throw new Error("camera");
      const p: AnyPublisher = app ?? new Publisher(cam!, { role: "guest", maxHeight: 720, ice: prep.ice });
      pub.current = p;
      const r = await p.start(async (offer, tracks) => (await liveApi.joinStage(liveId, offer, tracks)) ?? failed);
      if (!r.ok) throw new Error(r.error);
      setFacing("user");
      setNat(Boolean(app));
      setLocal(app ? app.stream : cam);
      await receiver.current?.sync();
      // On screen for the server. If the room's answer was late or lost, do not take that for
      // "taken off": the "still on screen" signal says so within 15 s if it is the case.
      setState((s) => (s.me === "guest" ? s : { ...s, me: "guest", stage: s.stage.some((x) => x.uid === me!.person.id) ? s.stage : [...s.stage, { uid: me!.person.id, role: "guest", person: me!.person }] }));
    } catch (e) {
      const code = (e as Error).message;
      pub.current?.stop();
      pub.current = null;
      setLocal(null);
      cam?.getTracks().forEach((x) => x.stop());
      if (code === "camera") toast({ text: t.camera, error: true });
      else fail(code in t.errors ? (code as keyof typeof t.errors) : "failed");
      setState((s) => (s.me === "guest" || s.me === "invited" ? { ...s, me: "viewer" } : s));
      void liveApi.leaveStage(liveId).then(() => receiver.current?.sync());
    }
    joiningRef.current = false;
    setJoining(false);
  };

  // A viewer who asked to come on screen and is accepted goes on at once: the host's yes is the
  // answer to their own request, so asking them to confirm again was one tap too many. An
  // invitation the viewer did not ask for still asks first (the sheet below).
  const [autoJoin, setAutoJoin] = useState(false);
  const acceptRef = useRef(acceptInvite);
  acceptRef.current = acceptInvite;
  useEffect(() => {
    if (state.me !== "invited" || ended || !asked.current) return;
    asked.current = false;
    try {
      sessionStorage.removeItem(askKey);
    } catch {}
    setAutoJoin(true);
    toast({ text: t.accepted });
    void acceptRef.current().finally(() => setAutoJoin(false));
  }, [state.me, ended, toast, t.accepted, askKey]);

  // Swipe up for the next live, down for the previous one (the Live tab's order), like the short
  // video apps. Only for someone watching: the streamer and the guests on screen stay put.
  const [queue, setQueue] = useState<string[] | null>(null);
  const [leaving, setLeaving] = useState(false);
  const slide = useRef<HTMLDivElement>(null);
  const canSwipe = !isHost && !ended && (state.me === "viewer" || state.me === "requested");
  useEffect(() => {
    if (!canSwipe) return;
    let gone = false;
    const load = () => void liveApi.liveQueue().then((q) => !gone && q && setQueue(q));
    load();
    const id = window.setInterval(load, 30_000);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
  }, [canSwipe]);
  const neighbour = (dir: 1 | -1): string | null => {
    if (!queue) return null;
    const list = queue.includes(postId) ? queue : [postId, ...queue];
    return list[list.indexOf(postId) + dir] ?? null;
  };
  const drag = useRef<{ x: number; y: number; t: number; dy: number; on: boolean } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    if (!canSwipe || leaving || e.touches.length !== 1) return;
    // The room locks page scroll itself (so "overlay-open" is always on here). Sheets are portalled:
    // React still bubbles their touches to us, so keep only touches on the room's own DOM.
    const el = e.target as HTMLElement;
    if (!slide.current?.contains(el) || document.querySelector('[role="dialog"]')) return;
    if (el.closest("button, a, input, textarea, form, [data-no-swipe]")) return;
    drag.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), dy: 0, on: false };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.touches[0].clientX - d.x;
    const dy = e.touches[0].clientY - d.y;
    if (!d.on) {
      // A clear vertical move decides; a sideways one belongs to the edge swipe back.
      if (Math.abs(dy) < 12 || Math.abs(dy) < Math.abs(dx) * 1.3) {
        if (Math.abs(dx) > 12) drag.current = null;
        return;
      }
      d.on = true;
    }
    // Up = next (finger goes up, dy < 0). With nowhere to go, the room only gives a little.
    d.dy = neighbour(dy < 0 ? 1 : -1) ? dy : dy * 0.25;
    if (slide.current) {
      slide.current.style.transition = "none";
      slide.current.style.transform = `translate3d(0, ${d.dy}px, 0)`;
    }
  };
  const onTouchEnd = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.on || !slide.current) return;
    const el = slide.current;
    const fast = Math.abs(d.dy) / Math.max(1, Date.now() - d.t) > 0.5;
    const dir: 1 | -1 = d.dy < 0 ? 1 : -1;
    const to = neighbour(dir);
    el.style.transition = "transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1)";
    if (to && (Math.abs(d.dy) > window.innerHeight * 0.18 || (fast && Math.abs(d.dy) > 40))) {
      haptic("light");
      setLeaving(true);
      el.style.transform = `translate3d(0, ${dir === 1 ? "-100%" : "100%"}, 0)`;
      router.replace(`/direct/${to}`);
    } else {
      el.style.transform = "translate3d(0, 0, 0)";
    }
  };

  const declineInvite = () => {
    setAsked(false);
    setState((s) => ({ ...s, me: "viewer" }));
    void liveApi.leaveStage(liveId).then(() => receiver.current?.sync());
  };

  const invite = async (p: LivePerson) => {
    const r = await liveApi.inviteToStage(liveId, p.id);
    if (!r?.ok) return fail(r?.error);
    toast({ text: t.invited });
    loadRequests();
  };

  const takeOff = async (uid: string) => {
    const r = await liveApi.leaveStage(liveId, uid);
    if (!r?.ok) fail();
    loadRequests();
    void receiver.current?.sync();
  };

  const share = async () => {
    const url = `${location.origin}/direct/${postId}`;
    try {
      if ((await shareLink({ url, title: title || "POLITIQUE" })) === "none") {
        await navigator.clipboard.writeText(url);
        toast({ text: t.copied });
      }
    } catch {
      /* the share sheet was closed */
    }
  };

  const staffStop = async () => {
    if (!(await confirm({ title: t.stopAsk, confirm: t.stopYes, danger: true }))) return;
    const r = await liveApi.staffEndLive(liveId);
    if (!r?.ok) return fail();
    finish(t.endedOwner);
  };

  // ----- What is on screen -----
  const host = state.stage[0]?.person ?? null;
  const faces = state.stage;
  const many = faces.length > 1;
  const grid = faces.length === 2 ? "grid-cols-2" : faces.length === 3 ? "grid-cols-2 grid-rows-2" : faces.length >= 4 ? "grid-cols-2 grid-rows-2" : "";
  const waiting = requests.filter((r) => r.status === "requested").length;
  const canModerate = isHost || Boolean(me?.staff);

  const menuActions: SheetAction[] = [
    ...(myId ? [{ label: lang === "fr" ? "Envoyer dans une discussion" : "Send to a chat", onSelect: () => setToChat(true), icon: <I.send className="h-5 w-5" /> }] : []),
    { label: t.share, onSelect: () => void share(), icon: <I.share className="h-5 w-5" /> },
    ...(!isHost ? [{ label: t.report, onSelect: () => router.push(`/p/${postId}`), icon: <I.flag className="h-5 w-5" /> }] : []),
    ...(onScreen && !isHost ? [{ label: t.leaveStage, onSelect: () => offStage(true), danger: true }] : []),
    ...(me?.staff && !isHost ? [{ label: t.stop, onSelect: () => void staffStop(), danger: true }] : []),
  ];
  const pickedActions: SheetAction[] = picked
    ? [
        ...(isHost && picked.user.id !== myId && !faces.some((f) => f.uid === picked.user.id) ? [{ label: t.invite, onSelect: () => void invite(picked.user), icon: <I.video className="h-5 w-5" /> }] : []),
        { label: t.removeComment, danger: true, onSelect: () => { setComments((x) => x.filter((c) => c.id !== picked.id)); void liveApi.removeLiveComment(liveId, picked.id).then((r) => !r?.ok && fail()); } },
      ]
    : [];

  const composer = (wide: boolean) =>
    me ? (
      <form onSubmit={send} className={`flex min-w-0 flex-1 items-center gap-2 ${wide ? "" : "lg:hidden"}`}>
        <input
          value={say}
          onChange={(e) => setSay(e.target.value)}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          maxLength={200}
          enterKeyHint="send"
          autoComplete="off"
          placeholder={t.say}
          aria-label={t.say}
          className="h-11 min-w-0 flex-1 rounded-full border border-white/20 bg-black/45 px-4 text-[16px] text-white placeholder:text-white/60 focus:border-white/50 focus:outline-none"
        />
        {say.trim() && (
          <button type="submit" disabled={sending} aria-label={t.send} className="tap flex h-11 w-11 flex-none items-center justify-center rounded-full bg-green text-white disabled:opacity-60">
            <I.send className="h-5 w-5" />
          </button>
        )}
      </form>
    ) : (
      <Link href="/connexion" className={`flex h-11 min-w-0 flex-1 items-center rounded-full border border-white/20 bg-black/45 px-4 text-[15px] text-white/80 ${wide ? "" : "lg:hidden"}`}>
        <span className="truncate">{t.loginToComment}</span>
      </Link>
    );

  const round = "tap flex h-11 w-11 flex-none items-center justify-center rounded-full";

  return (
    <div data-covers-bar data-call-root={natOn ? "" : undefined} className={`kb-fit fixed inset-0 z-[60] flex text-white ${natOn ? "bg-transparent" : "bg-black"}`} role="region" aria-label={t.live}>
      {leaving && (
        <p className="absolute inset-0 flex items-center justify-center" aria-live="polite"><Spinner /></p>
      )}
      <div ref={slide} className="relative min-w-0 flex-1 will-change-transform" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
        {/* Faces */}
        <div ref={stage} onClick={ended ? undefined : taps.onClick} className={`absolute inset-x-0 top-0 touch-manipulation ${many ? "bottom-[40%] lg:bottom-0" : "bottom-0"}`}>
          <div className={`grid h-full w-full gap-0.5 ${grid}`}>
            {faces.map((f, i) => {
              const mine = f.uid === myId && onScreen;
              return (
                <div key={f.uid} className={`relative min-h-0 min-w-0 ${faces.length === 3 && i === 0 ? "row-span-2" : ""}`}>
                  <Tile
                    stream={mine ? localView : streams.get(f.uid) ?? null}
                    person={f.person}
                    local={mine}
                    native={mine && nat}
                    mirrored={mine && facing === "user"}
                    lang={lang}
                    label={many ? (mine ? t.you : f.person.display_name) : null}
                    badge={mine && muted ? <span aria-label={t.micOff} className="text-[#ff6b6b]">●</span> : undefined}
                    onBlocked={() => setSilent(true)}
                  >
                    {isHost && f.role === "guest" && !ended && (
                      <button type="button" onClick={() => void takeOff(f.uid)} aria-label={`${t.removeFromStage} : ${f.person.display_name}`} className="tap absolute bottom-1.5 right-1.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/60">
                        <I.x className="h-5 w-5" />
                      </button>
                    )}
                  </Tile>
                </div>
              );
            })}
          </div>
          {!ended && taps.layer}
        </div>

        {/* Top bar */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 bg-gradient-to-b from-black/65 to-transparent px-3 pb-10" style={{ paddingTop: "calc(env(safe-area-inset-top) + 10px)" }}>
          <div className="pointer-events-auto flex min-w-0 items-center gap-2">
            {!isHost && (
              <button type="button" onClick={() => (history.length > 1 ? router.back() : router.push("/direct"))} aria-label={t.close} className={`${round} bg-black/40`}>
                <I.x className="h-6 w-6" />
              </button>
            )}
            {host && (
              <Link href={isHost ? "#" : `/u/${host.handle}`} onClick={(e) => isHost && e.preventDefault()} className="flex min-w-0 items-center gap-2 rounded-full bg-black/40 py-1 pl-1 pr-3">
                <Avatar src={host.avatar_url} name={host.display_name} size={36} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1 text-[14px] font-bold leading-tight">
                    <span className="truncate">{host.display_name}</span>
                    <NameBadge p={host} size={14} lang={lang} />
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[12px] leading-tight text-white/90">
                    {!ended && <LivePill lang={lang} className="!px-1.5 !py-0 !text-[10px]" />}
                    <span className="flex items-center gap-1" aria-label={t.viewers(state.viewers)}>
                      <I.eye className="h-3.5 w-3.5" /> <span className="tabular-nums">{state.viewers.toLocaleString(lang === "fr" ? "fr-FR" : "en-US")}</span>
                    </span>
                    {isHost && <span className="tabular-nums">· {clock}</span>}
                  </span>
                </span>
              </Link>
            )}
          </div>
          <div className="pointer-events-auto flex flex-none items-center gap-2">
            {!ended && (
              <button type="button" onClick={() => setMenu(true)} aria-label={t.more} aria-haspopup="dialog" className={`${round} bg-black/40`}>
                <I.more className="h-6 w-6" />
              </button>
            )}
            {isHost && !ended && (
              <button type="button" onClick={() => void end()} className="tap h-11 rounded-full bg-white px-4 text-[15px] font-bold text-black">{t.end}</button>
            )}
          </div>
        </div>

        {title && !ended && (
          <p className="pointer-events-none absolute inset-x-3 z-10 line-clamp-1 text-[14px] font-semibold [text-shadow:0_1px_2px_rgba(0,0,0,0.7)]" style={{ top: "calc(env(safe-area-inset-top) + 64px)" }}>{title}</p>
        )}

        {/* Notices over the picture */}
        {!ended && (
          <div className="pointer-events-none absolute inset-x-0 top-[38%] z-10 flex flex-col items-center gap-3 px-6 text-center">
            {reception === "connecting" && !isHost && <p className="flex items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-[14px]"><Spinner /> {t.connecting}</p>}
            {(notice || weak) && <p role="status" className="flex items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-[14px]"><Spinner /> {notice ?? t.weak}</p>}
            {silent && reception === "playing" && (
              <button type="button" onClick={unmuteAll} className="tap pointer-events-auto flex h-12 items-center gap-2 rounded-full bg-white px-5 text-[15px] font-bold text-black">
                <I.mic className="h-5 w-5" /> {t.soundOn}
              </button>
            )}
            {(reception === "failed" || reception === "blocked") && (
              <div className="pointer-events-auto rounded-3xl bg-black/75 p-5">
                <p className="text-[15px]">{reception === "blocked" ? t.blocked : watchingSupported() ? t.failed : t.watchUnsupported}</p>
                {reception === "failed" && watchingSupported() && (
                  <button type="button" onClick={() => receiver.current?.restart()} className="tap mt-3 h-11 rounded-full bg-white px-5 text-[15px] font-bold text-black">{t.retry}</button>
                )}
              </div>
            )}
          </div>
        )}

        {!ended && floaters.layer}

        {/* Comments and controls */}
        {!ended && (
          <div
            data-no-swipe
            className={`absolute inset-x-0 bottom-0 z-10 flex flex-col justify-end px-3 ${many ? "top-[60%] bg-black pt-2 lg:top-auto lg:bg-transparent lg:bg-gradient-to-t lg:from-black/70 lg:to-transparent lg:pt-16" : "bg-gradient-to-t from-black/75 via-black/35 to-transparent pt-16"}`}
            style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)" }}
          >
            <div className="min-h-0 lg:hidden">
              <CommentStream comments={comments} variant="overlay" lang={lang} onPick={canModerate ? setPicked : undefined} />
            </div>
            {picker && (
              <div className="mt-2 flex justify-end gap-1.5" role="group" aria-label={t.react}>
                {REACTIONS.map((e) => (
                  <button key={e} type="button" onClick={() => reactWith(e)} className="tap flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-[22px]">{e}</button>
                ))}
              </div>
            )}
            <div className="mt-2.5 flex items-center gap-2">
              {composer(false)}
              <div className="hidden flex-1 lg:block" />
              <div className={`flex-none items-center gap-2 ${typing || say.trim() ? "hidden lg:flex" : "flex"}`}>
              {onScreen ? (
                <>
                  <button type="button" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? t.unmute : t.mute} className={`${round} ${muted ? "bg-white text-black" : "bg-black/50"}`}>
                    <I.mic className="h-5 w-5" />
                  </button>
                  <button type="button" onClick={() => void flip()} aria-label={t.flip} className={`${round} bg-black/50`}>
                    <I.repost className="h-5 w-5" />
                  </button>
                  {isHost && (
                    <button type="button" onClick={() => { loadRequests(); setReqOpen(true); }} aria-label={`${t.requests}${waiting ? ` (${waiting})` : ""}`} aria-haspopup="dialog" className={`${round} relative bg-black/50`}>
                      <I.people className="h-5 w-5" />
                      {waiting > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#e0245e] px-1 text-[11px] font-bold">{waiting}</span>}
                    </button>
                  )}
                </>
              ) : (
                me && (state.me === "viewer" || state.me === "requested") && (
                  <button type="button" onClick={() => void ask()} aria-pressed={state.me === "requested"} aria-label={state.me === "requested" ? t.cancelAsk : t.ask} title={state.me === "requested" ? t.asked : t.ask} className={`${round} ${state.me === "requested" ? "bg-white text-black" : "bg-black/50"}`}>
                    <I.video className="h-5 w-5" />
                  </button>
                )
              )}
              {onScreen && fxOffered ? (
                // On screen, the effects take the place of the reactions picker (the heart stays).
                <button type="button" onClick={openFx} aria-label={tc.effects} title={tc.effects} className={`${round} ${hasEffects(fx) ? "bg-white text-black" : "bg-black/50"}`}>
                  <MoreIcons.sparkles className="h-5 w-5" />
                </button>
              ) : (
                <button type="button" onClick={() => setPicker((p) => !p)} aria-pressed={picker} aria-label={t.react} className={`${round} bg-black/50`}>
                  <I.smile className="h-5 w-5" />
                </button>
              )}
              <button type="button" onClick={() => reactWith("❤️")} aria-label="❤️" className={`${round} bg-[#e0245e]`}>
                <I.heart className="h-5 w-5" />
              </button>
              </div>
            </div>
          </div>
        )}

        {/* The end */}
        {ended && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 px-6 backdrop-blur-md">
            <div className="w-full max-w-sm text-center">
              {host && <Avatar src={host.avatar_url} name={host.display_name} size={72} className="mx-auto" />}
              <p className="mt-4 font-display text-[26px] font-bold">{t.ended}</p>
              {endNote && <p className="mt-2 text-[14px] text-white/80">{endNote}</p>}
              {isHost && (
                <dl className="mt-5 grid grid-cols-2 gap-3 text-left">
                  <div className="rounded-2xl bg-white/10 p-3"><dt className="text-[12px] text-white/70">{t.lasted}</dt><dd className="text-[20px] font-bold tabular-nums">{clock}</dd></div>
                  <div className="rounded-2xl bg-white/10 p-3"><dt className="text-[12px] text-white/70">{t.peak}</dt><dd className="text-[20px] font-bold tabular-nums">{peak}</dd></div>
                </dl>
              )}
              <Link href={`/p/${postId}`} className="tap mt-5 flex h-12 items-center justify-center rounded-full bg-white text-[16px] font-bold text-black">{t.seePost}</Link>
              <Link href="/direct" className="tap mt-2 flex h-12 items-center justify-center rounded-full border border-white/30 text-[16px] font-bold">{t.seeLives}</Link>
            </div>
          </div>
        )}
      </div>

      {/* A computer: the comments in their own column */}
      <aside className="hidden w-[360px] flex-none flex-col border-l border-white/10 bg-[#0d1110] lg:flex">
        <h2 className="border-b border-white/10 px-4 py-3 text-[15px] font-bold">{t.comments}</h2>
        <CommentStream comments={comments} variant="panel" lang={lang} empty={t.noComments} onPick={canModerate ? setPicked : undefined} />
        {!ended && <div className="flex gap-2 border-t border-white/10 p-3">{composer(true)}</div>}
      </aside>

      {fxOpen && local && (
        <div className="absolute inset-0 z-[70]">
          <EffectsPanel
            t={tc}
            stream={localView}
            mirrored={facing === "user"}
            native={natOn}
            state={fx}
            status={fxStatus}
            onChange={(n) => void applyFx(n)}
            onPhoto={(file) => {
              if (natFx.current) return void natFx.current.setPhoto(file);
              const p = pub.current;
              if (!p || !local) return;
              setFx((x) => ({ ...x, bg: "photo" }));
              void loadFx().then((liveFx) => liveFx(local).photo(file, p.putVideo));
            }}
            onFlip={() => void flip()}
            canFlip
            onClose={() => setFxOpen(false)}
          />
        </div>
      )}

      <ActionSheet open={menu} onClose={() => setMenu(false)} actions={menuActions} cancel={t.close} />
      {toChat && <SendToChatSheet lang={lang} shared={{ text: `${location.origin}/direct/${postId}`, title: title || "POLITIQUE" }} onClose={() => setToChat(false)} />}
      <ActionSheet open={Boolean(picked)} onClose={() => setPicked(null)} actions={pickedActions} title={picked ? `${picked.user.display_name} : ${picked.text}` : undefined} cancel={t.close} />

      {/* The streamer's list of people who want to come on screen */}
      <Sheet open={reqOpen} onClose={() => setReqOpen(false)} label={t.requests}>
        <div className="px-4 pb-6 pt-1 text-ink">
          <h2 className="text-[18px] font-bold">{t.requests}</h2>
          {requests.length === 0 ? (
            <p className="mt-3 text-[15px] text-muted">{t.noRequests}</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {requests.map((r) => (
                <li key={r.person.id} className="flex items-center gap-3">
                  <Avatar src={r.person.avatar_url} name={r.person.display_name} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 text-[15px] font-bold"><span className="truncate">{r.person.display_name}</span><NameBadge p={r.person} size={15} lang={lang} /></span>
                    <span className="block truncate text-[13px] text-muted">{r.status === "invited" ? t.invited : `@${r.person.handle}`}</span>
                  </span>
                  {r.status === "requested" && (
                    <button type="button" onClick={() => void invite(r.person)} disabled={faces.length > 3} className="btn-primary btn-sm flex-none">{t.accept}</button>
                  )}
                  <button type="button" onClick={() => void takeOff(r.person.id)} aria-label={`${t.refuse} : ${r.person.display_name}`} className="icon-btn flex-none border border-line">
                    <I.x className="h-5 w-5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {faces.length > 3 && <p className="mt-3 text-[13px] text-muted">{t.full}</p>}
        </div>
      </Sheet>

      {/* Invited on screen */}
      <Sheet open={(state.me === "invited" || state.me === "guest") && !ended && !onScreen && !autoJoin} onClose={() => !joining && declineInvite()} label={host ? t.inviteTitle(host.display_name) : t.join}>
        <div className="px-5 pb-6 pt-2 text-center text-ink">
          {host && <Avatar src={host.avatar_url} name={host.display_name} size={64} className="mx-auto" />}
          <p className="mt-3 text-[18px] font-bold">{host ? t.inviteTitle(host.display_name) : t.join}</p>
          <p className="mt-1.5 text-[14px] text-muted">{t.inviteHint}</p>
          <button type="button" onClick={() => void acceptInvite()} disabled={joining} className="btn-primary mt-4 h-12 w-full gap-2">
            {joining ? <><Spinner /> {t.joining}</> : <><I.video className="h-5 w-5" /> {t.join}</>}
          </button>
          <button type="button" onClick={declineInvite} disabled={joining} className="btn-ghost mt-2 h-12 w-full">{t.decline}</button>
        </div>
      </Sheet>
    </div>
  );
}
