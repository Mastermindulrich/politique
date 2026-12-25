"use client";

import { Fragment, useCallback, useEffect, useRef, useState, useContext } from "react";
import { CallFx } from "./call-fx";
import { useBack } from "@/lib/back";
import { haptic } from "@/lib/haptics";
import { useScrollLock } from "../ui/sheet";
import { guidePhoto } from "@/lib/guide-photos";
import { AppIcon, Skyline, Snap } from "./sim";
import { CallScene, EffectsScene, EndScene, GroupScene, HeroScene, LiveScene, NotifScene, PipScene, ShareScene, ShortcutScene, SigninScene, SwipeScene, WidgetScene, type SceneProps } from "./scenes";

/**
 * "Quoi de neuf": the release's new features as full-screen stories (Instagram/WhatsApp style).
 * Each story plays a little film of the feature being used, a finger tapping through it. Tap the
 * right side for the next one, the left side to go back, hold to pause, swipe down to close.
 * A sideways swipe turns the story like the face of a cube, under the finger.
 */

/** The title, one word after the other. */
function Words({ text, at = 0.12 }: { text: string; at?: number }) {
  return (
    <>
      {text.split(" ").map((w, k) => (
        <Fragment key={k}>
          <span className="gx-word" style={{ ["--at" as string]: `${at + k * 0.055}s` } as React.CSSProperties}>{w}</span>{" "}
        </Fragment>
      ))}
    </>
  );
}

type Close = "done" | "skip" | "never";
type Slide = {
  scene: (p: SceneProps) => React.ReactNode;
  kicker: string;
  title: string;
  body: string;
  how?: string;
  /** How long it stays before moving on by itself. A film gives its own length when it starts. */
  ms: number;
  sky?: boolean;
  /** About video effects in calls: left out where calls do not have them. */
  effects?: boolean;
  glow?: [string, string];
};

function slides(fr: boolean, name: string): Slide[] {
  return [
    {
      scene: () => <HeroScene />,
      kicker: fr ? "Mise à jour" : "Update",
      title: fr ? `${name ? `${name}, ` : ""}POLITIQUE passe à la vitesse supérieure` : `${name ? `${name}, ` : ""}POLITIQUE just levelled up`,
      body: fr ? "Les directs en vidéo, un widget qui en fait plus, des appels entièrement repensés, et plein de petites choses qui changent tout. Voici le tour en une minute." : "Live video, a widget that does more, calls rebuilt from scratch, and lots of small things that change everything. Here's the one-minute tour.",
      ms: 6500,
      sky: true,
    },
    {
      scene: (p) => <LiveScene {...p} />,
      kicker: fr ? "En direct" : "Live",
      title: fr ? "Passez en direct, en HD" : "Go live, in HD",
      body: fr ? "Parlez à votre commune en vidéo : vos abonnés sont prévenus, les spectateurs commentent et envoient des cœurs, et jusqu'à 3 invités vous rejoignent à l'écran. Rien n'est enregistré." : "Talk to your commune on video: your followers are told, viewers comment and send hearts, and up to 3 guests join you on screen. Nothing is recorded.",
      how: fr ? "Publier › 🎥 Passer en direct" : "Post › 🎥 Go live",
      ms: 17000,
      glow: ["#e0245e", "#F07C00"],
    },
    {
      scene: (p) => <WidgetScene {...p} />,
      kicker: fr ? "Widget Ma commune" : "My commune widget",
      title: fr ? "Six pages, deux flèches" : "Six pages, two arrows",
      body: fr ? "Alertes, pharmacies de garde, prix officiels, vos élus, vos échéances : touchez ‹ › sur le widget pour passer d'une page à l'autre, sans ouvrir l'app." : "Alerts, on-duty pharmacies, official prices, your officials, your deadlines: tap ‹ › on the widget to flip pages without opening the app.",
      how: fr ? "Appui long sur l'écran d'accueil › + › POLITIQUE" : "Long-press your home screen › + › POLITIQUE",
      ms: 14500,
      glow: ["#0A7A4A", "#3ddc97"],
    },
    {
      scene: (p) => <CallScene {...p} />,
      kicker: fr ? "Appels" : "Calls",
      title: fr ? "Des appels repensés de A à Z" : "Calls, rebuilt from A to Z",
      body: fr ? "Touchez l'écran pour ne voir que la personne. Dans ⋯ : réactions en direct, mode micro, haut-parleur ou écouteurs. Chiffré de bout en bout, toujours gratuit." : "Tap the screen to see only the person. Under ⋯: live reactions, mic mode, speaker or earphones. End-to-end encrypted, always free.",
      how: fr ? "Messages › une conversation › 📞 ou 🎥" : "Messages › a conversation › 📞 or 🎥",
      ms: 15500,
      glow: ["#F07C00", "#e5484d"],
    },
    {
      effects: true,
      scene: (p) => <EffectsScene {...p} />,
      kicker: fr ? "Effets vidéo" : "Video effects",
      title: fr ? "Toujours sous votre meilleur jour" : "Always looking your best",
      body: fr ? "Lumière faible, retouche, filtres, effets amusants, arrière-plan flou ou remplacé. Tout est calculé sur votre téléphone." : "Low light, touch-up, filters, fun effects, background blurred or replaced. It's all computed on your phone.",
      how: fr ? "Pendant un appel vidéo › ✨ Effets" : "During a video call › ✨ Effects",
      ms: 12500,
      glow: ["#c86bff", "#F07C00"],
    },
    {
      scene: (p) => <GroupScene {...p} />,
      kicker: fr ? "Appels de groupe" : "Group calls",
      title: fr ? "Jusqu'à 8, en voix ou en vidéo" : "Up to 8, voice or video",
      body: fr ? "La famille, le bureau de l'association, les voisins du quartier : ajoutez du monde pendant l'appel, d'un geste." : "Family, your association's board, the neighbours: add people during the call, with one tap.",
      how: fr ? "Pendant un appel › bouton en haut à droite" : "During a call › button at the top right",
      ms: 10500,
      glow: ["#2563eb", "#3ddc97"],
    },
    {
      scene: (p) => <PipScene {...p} />,
      kicker: fr ? "Réduire l'appel" : "Minimize a call",
      title: fr ? "L'appel vous suit dans POLITIQUE" : "Your call follows you in POLITIQUE",
      body: fr ? "L'appel devient une petite fenêtre : écrivez, lisez le fil ou cherchez une démarche pendant que vous parlez. Glissez-la où vous voulez, touchez-la pour revenir." : "The call becomes a small window: write, read the feed or look up a procedure while you talk. Drag it anywhere, tap it to come back.",
      how: fr ? "Pendant un appel › bouton en haut à gauche" : "During a call › button at the top left",
      ms: 9500,
      glow: ["#0891b2", "#0A7A4A"],
    },
    {
      scene: (p) => <ShareScene {...p} />,
      kicker: fr ? "Partage" : "Sharing",
      title: fr ? "Publiez depuis Photos" : "Post straight from Photos",
      body: fr ? "Une photo, un lien, un texte : touchez Partager dans n'importe quelle app, puis POLITIQUE. Votre publication est prête." : "A photo, a link, some text: tap Share in any app, then POLITIQUE. Your post is ready.",
      how: fr ? "Partager › POLITIQUE (ajoutez-le avec « Plus » la première fois)" : "Share › POLITIQUE (add it with “More” the first time)",
      ms: 12500,
      glow: ["#F07C00", "#ffd29b"],
    },
    {
      scene: (p) => <NotifScene {...p} />,
      kicker: fr ? "Notifications" : "Notifications",
      title: fr ? "Vous savez qui, avant d'ouvrir" : "Know who, before you open",
      body: fr ? "La photo de la personne, l'image de la publication, les messages regroupés par conversation. Et les pages déjà vues s'ouvrent même sans réseau." : "The person's picture, the post's image, messages grouped by conversation. And pages you've seen open even without a network.",
      ms: 8500,
      glow: ["#7a3b12", "#F07C00"],
    },
    {
      scene: (p) => <SwipeScene {...p} />,
      kicker: fr ? "Plus fluide" : "Smoother",
      title: fr ? "Tout suit votre doigt" : "Everything follows your finger",
      body: fr ? "Glissez d'un onglet à l'autre presque partout : le fil, En direct, la recherche, les idées, les emplois. La barre du haut s'efface pendant la lecture, et tirez vers le bas : le logo s'anime pendant que le fil se met à jour." : "Swipe from tab to tab almost everywhere: the feed, Live, search, ideas, jobs. The top bar steps aside while you read, and pull down: the logo comes alive while the feed refreshes.",
      ms: 14000,
      glow: ["#0A7A4A", "#F07C00"],
    },
    {
      scene: (p) => <SigninScene {...p} />,
      kicker: fr ? "Connexion" : "Sign-in",
      title: fr ? "Apple ou Google, en un geste" : "Apple or Google, in one tap",
      body: fr ? "Plus besoin d'attendre un code. Vous pouvez lier les deux à votre compte, et garder l'e-mail en secours." : "No more waiting for a code. Link both to your account, and keep e-mail as a backup.",
      how: fr ? "Paramètres › Compte et connexion › Lier" : "Settings › Account and sign-in › Link",
      ms: 7500,
      glow: ["#16181c", "#0A7A4A"],
    },
    {
      scene: (p) => <ShortcutScene {...p} />,
      kicker: fr ? "Raccourcis" : "Shortcuts",
      title: fr ? "Publier sans chercher" : "Post without searching",
      body: fr ? "Appui long sur l'icône : Publier, Messages, Rechercher, Ma commune. Siri connaît aussi POLITIQUE, et vous pouvez ajouter Publier au centre de contrôle." : "Long-press the icon: Post, Messages, Search, My commune. Siri knows POLITIQUE too, and you can add Post to Control Center.",
      how: fr ? "« Dis Siri, publier sur POLITIQUE »" : "“Hey Siri, post on POLITIQUE”",
      ms: 11000,
      glow: ["#0A7A4A", "#c86bff"],
    },
    {
      scene: () => <EndScene />,
      kicker: fr ? "À vous de jouer" : "Your turn",
      title: fr ? "Tout est prêt" : "You're all set",
      body: fr ? "Envie de voir tout ce que l'app sait faire ? La visite guidée vous emmène d'écran en écran. Ces nouveautés restent dans Paramètres › Aide et informations." : "Want to see everything the app can do? The guided tour takes you from screen to screen. These stories stay in Settings › Help and information.",
      ms: 0,
      sky: true,
    },
  ];
}

function useFit(ref: React.RefObject<HTMLDivElement | null>, h = 470) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.max(0.55, Math.min(1.08, (e.contentRect.height - 8) / h, (e.contentRect.width - 16) / 260))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, h]);
  return scale;
}

export default function WhatsNew({ lang, name, auto, onClose, onTour }: { lang: "fr" | "en"; name: string; /** Opened by itself: offers "Ne plus afficher". */ auto: boolean; onClose: (why: Close, at: number, of: number) => void; onTour: () => void }) {
  const fr = lang === "fr";
  const callFx = useContext(CallFx);
  const list = slides(fr, name).filter((s) => callFx || !s.effects);
  const [i, setI] = useState(0);
  /** The length the film on screen announced: the bar and the move to the next story follow it. */
  const [len, setLen] = useState<{ i: number; ms: number } | null>(null);
  // The page behind holds still, and its own gestures (pull to refresh) rest.
  useScrollLock(true);
  // Android's back gesture closes the stories, like the cross.
  useBack(true, () => {
    onClose("skip", i, list.length);
    return true;
  });
  const [dir, setDir] = useState<1 | -1>(1);
  const [held, setHeld] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [drag, setDrag] = useState(0);
  /** The sideways swipe in progress, in pixels: the story turns with it. */
  const [slide, setSlide] = useState(0);
  const art = useRef<HTMLDivElement>(null);
  const scale = useFit(art);
  const down = useRef<{ x: number; y: number; t: number; id: number } | null>(null);
  const s = list[i];
  const last = i === list.length - 1;

  const go = useCallback(
    (to: number) => {
      if (to < 0) return;
      if (to >= list.length) return onClose("done", list.length - 1, list.length);
      haptic("selection");
      setDir(to > i ? 1 : -1);
      setI(to);
    },
    [i, list.length, onClose],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(i + 1);
      else if (e.key === "ArrowLeft") go(i - 1);
      else if (e.key === "Escape") onClose("skip", i, list.length);
    };
    const onVis = () => setHidden(document.hidden);
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [go, i, list.length, onClose]);

  const paused = held || hidden;
  const onLength = useCallback((ms: number) => setLen({ i, ms }), [i]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-roledescription={fr ? "histoires" : "stories"}
      aria-label={fr ? "Quoi de neuf dans POLITIQUE" : "What's new in POLITIQUE"}
      className={`gx-stage fixed inset-0 z-[95] flex select-none flex-col overflow-hidden ${paused ? "gx-paused" : ""}`}
      style={{ transform: drag ? `translateY(${drag}px) scale(${1 - drag / 2500})` : undefined, borderRadius: drag ? 28 : 0, transition: drag ? "none" : "transform .35s cubic-bezier(.2,.8,.2,1), border-radius .35s", ["--gx-ry" as string]: `${(slide / 390) * 16}deg` } as React.CSSProperties}
    >
      {/* Light behind the scene: Abidjan at sunset for the first and last story, glows otherwise. */}
      {s.sky ? (
        <div key={`sky${i}`} className="fade-in pointer-events-none absolute inset-0">
          {guidePhoto("ciel-abidjan") ? <Snap src={guidePhoto("ciel-abidjan")!} pos="50% 60%" className="gx-dolly" /> : <Skyline className="h-full w-full" top={-398} bottom={502} palms={false} />}
          <div className="absolute inset-x-0 top-0 h-[30%]" style={{ background: "linear-gradient(180deg,#040b08 0%,rgba(4,11,8,0) 100%)" }} />
        </div>
      ) : (
        <div key={`glow${i}`} className="fade-in pointer-events-none absolute inset-0">
          <span className="gx-blob" style={{ left: "-20%", top: "4%", width: 300, height: 300, background: s.glow?.[0] }} />
          <span className="gx-blob" style={{ right: "-25%", top: "28%", width: 280, height: 280, background: s.glow?.[1], animationDelay: "-5s" }} />
        </div>
      )}

      {/* Progress, then the header: who it is from, Passer. */}
      <div className="relative z-10 px-3 pt-[calc(env(safe-area-inset-top)+10px)]">
        <div className="flex gap-1" aria-hidden="true">
          {list.map((x, k) => (
            <span key={k} className={`gx-bar ${k < i ? "is-done" : k === i && x.ms ? "is-on" : ""} ${k === i && !x.ms ? "is-done" : ""}`} style={{ ["--d" as string]: `${k === i && len?.i === i ? len.ms : x.ms}ms` } as React.CSSProperties}>
              <span key={k === i ? `on${i}` : k} onAnimationEnd={k === i ? () => go(i + 1) : undefined} />
            </span>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <AppIcon size={26} />
          <p className="min-w-0 flex-1 text-[13px] font-bold">{fr ? "Quoi de neuf" : "What's new"} <span className="font-medium text-white/60">· {i + 1}/{list.length}</span></p>
          <button type="button" onClick={() => onClose("skip", i, list.length)} className="rounded-full bg-white/15 px-3.5 py-1.5 text-[13px] font-semibold backdrop-blur active:scale-95">
            {fr ? "Passer" : "Skip"}
          </button>
        </div>
      </div>

      {/* The film, and the touch surface (tap sides, hold, swipe down). */}
      <div
        className="relative z-[1] flex min-h-0 flex-1 flex-col"
        style={{
          // The page cannot scroll behind the stories; without this the browser would claim the swipe and cancel it.
          touchAction: "none",
          transform: slide ? `perspective(1200px) translate3d(${slide * 0.45}px,0,0) rotateY(${(slide / 390) * 38}deg)` : undefined,
          transformOrigin: slide < 0 ? "0% 50%" : "100% 50%",
          opacity: slide ? 1 - Math.min(0.5, Math.abs(slide) / 700) : undefined,
          transition: slide ? "none" : "transform .4s cubic-bezier(.2,.8,.2,1), opacity .4s",
        }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          down.current = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
          window.setTimeout(() => down.current && Date.now() - down.current.t >= 240 && setHeld(true), 250);
        }}
        onPointerMove={(e) => {
          const d = down.current;
          if (!d || d.id !== e.pointerId) return;
          const dy = e.clientY - d.y;
          const dx = e.clientX - d.x;
          if (dy > 8 && Math.abs(dy) > Math.abs(dx) && !slide) {
            setHeld(true);
            setDrag(dy);
          } else if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) && !drag) {
            setHeld(true);
            // Past the first or the last story, the turn resists.
            const edge = (i === 0 && dx > 0) || (last && dx < 0);
            setSlide(edge ? dx * 0.25 : dx);
          }
        }}
        onPointerUp={(e) => {
          const d = down.current;
          down.current = null;
          setHeld(false);
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          setDrag(0);
          setSlide(0);
          if (dy > 110) return onClose("skip", i, list.length);
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) return go(dx < 0 ? i + 1 : i - 1);
          if (Date.now() - d.t < 250 && Math.abs(dx) < 10 && Math.abs(dy) < 10) {
            const w = window.innerWidth;
            go(e.clientX < w * 0.3 ? i - 1 : i + 1);
          }
        }}
        onPointerCancel={() => {
          down.current = null;
          setHeld(false);
          setDrag(0);
          setSlide(0);
        }}
      >
        <div ref={art} className="gx-art relative flex min-h-0 flex-1 items-center justify-center">
          <div key={i} className={dir > 0 ? "gx-turn-in" : "gx-turn-back"}>
            <div style={{ transform: `scale(${scale})` }}>
            {s.scene({ fr, paused, onLength })}
            </div>
          </div>
        </div>

        <div key={`t${i}`} className="relative isolate px-6 pb-3 pt-2">
          {s.sky && <span aria-hidden="true" className="fade-in pointer-events-none absolute inset-x-0 -top-14 bottom-[-160px] -z-10" style={{ background: "linear-gradient(180deg,rgba(4,11,8,0) 0,rgba(4,11,8,.72) 70px,rgba(4,11,8,.9) 100%)" }} />}
          <p className="gx-in text-[12px] font-bold uppercase tracking-[0.16em] text-[#ffb35c]" style={{ ["--at" as string]: ".05s" } as React.CSSProperties}>{s.kicker}</p>
          {/* The shine sits on an inner span: on the heading itself it would replace the entrance and leave the title unseen. */}
          <h2 className="gx-in mt-1.5 font-display text-[26px] font-bold leading-[1.12] tracking-[-0.01em]" style={{ ["--at" as string]: ".12s" } as React.CSSProperties}>
            {i === 0 || last ? <span className="gx-shine">{s.title}</span> : <Words text={s.title} />}
          </h2>
          <p className="gx-in mt-2 text-[15px] leading-relaxed text-white/80" style={{ ["--at" as string]: ".22s" } as React.CSSProperties}>{s.body}</p>
          {s.how && (
            <p className="gx-in mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold text-white/90 ring-1 ring-white/15" style={{ ["--at" as string]: ".32s" } as React.CSSProperties}>
              <span className="h-1.5 w-1.5 rounded-full bg-[#3ddc97]" />{s.how}
            </p>
          )}
        </div>
      </div>

      {/* Bottom: the last story's choices; on every story, "don't show again". */}
      <div className="relative z-10 px-6 pb-[calc(env(safe-area-inset-bottom)+14px)]">
        {last ? (
          <div className="gx-in flex flex-col gap-2" style={{ ["--at" as string]: ".35s" } as React.CSSProperties}>
            <button type="button" onClick={() => { haptic("success"); onTour(); }} className="w-full rounded-full bg-white py-3.5 text-[16px] font-bold text-[#0A7A4A] active:scale-[0.98]">
              {fr ? "Faire la visite guidée" : "Take the guided tour"}
            </button>
            <button type="button" onClick={() => { haptic("success"); onClose("done", i, list.length); }} className="w-full rounded-full bg-white/15 py-3.5 text-[16px] font-semibold active:scale-[0.98]">
              {fr ? "C'est parti" : "Let's go"}
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between">
            {auto ? (
              <button type="button" onClick={() => onClose("never", i, list.length)} className="py-2 text-[13px] font-medium text-white/60 underline-offset-2 active:text-white">
                {fr ? "Ne plus afficher" : "Don't show again"}
              </button>
            ) : (
              <span />
            )}
            <button type="button" onClick={() => go(i + 1)} className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-[14px] font-bold text-[#0A7A4A] active:scale-95">
              {fr ? "Suivant" : "Next"}
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
