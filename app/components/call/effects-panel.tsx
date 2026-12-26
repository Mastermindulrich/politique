"use client";

import { useRef, useState } from "react";
import type { CallDict } from "@/lib/call-i18n";
import { BACKGROUNDS, BG_SWATCH, FACES, FACE_TRIGGER, FILTERS, FILTER_CSS, isStyle, type BgId, type EffectsState, type EffectsStatus, type FaceId, type FilterId } from "@/lib/call-effects";
import { MoreIcons } from "./call-parts";
import { CallIcons } from "./call-parts";
import { FitVideo } from "./fit-video";

const FACE_ICON: Record<FaceId, string> = {
  none: "", puppy: "🐶", hearts: "😍", shades: "🕶️", crown: "👑", civ: "🇨🇮", tears: "😢", party: "🥳", moustache: "🥸", blush: "☺️", tongue: "😛",
  bigEyes: "👀", bigHead: "🤯", dragon: "🐉", sash: "🎖️",
};
/** Little pictures of each style (the colour filters are previewed with CSS filters instead). */
const STYLE_SWATCH: Partial<Record<FilterId, string>> = {
  cinema: "linear-gradient(135deg,#f2a65a,#9c5b3a 45%,#1f5662)",
  cartoon: "radial-gradient(circle at 36% 38%,#ffd23f 0 20%,#111 21% 25%,transparent 26%),linear-gradient(135deg,#3bceac,#ee4266)",
  sketch: "repeating-linear-gradient(45deg,#bdbdbd 0 1.5px,#fafaf5 1.5px 5px)",
  neon: "radial-gradient(circle,transparent 34%,#ff2bd6 36% 42%,transparent 44%),radial-gradient(circle,transparent 56%,#2bf3ff 58% 63%,transparent 65%),#0b0b18",
  vhs: "repeating-linear-gradient(0deg,rgba(0,0,0,.28) 0 2px,transparent 2px 4px),linear-gradient(90deg,#ff004c,#7a5cff 50%,#00e5ff)",
  thermal: "radial-gradient(circle at 50% 45%,#fff 0 9%,#ffd000 22%,#ff2a3c 45%,#6a00b8 70%,#0a0a40)",
  pixel: "conic-gradient(#ffb36b 0 25%,#6a8dff 0 50%,#3dd68c 0 75%,#ff6f91 0) 0 0/50% 50%",
};
const COLOR_FILTERS = FILTERS.filter((f) => !isStyle(f));
const STYLES: FilterId[] = ["none", ...FILTERS.filter(isStyle)];
const SWATCH_PHOTO = "linear-gradient(135deg,#f6d365,#fda085 40%,#43a047)";

type Tab = "filters" | "styles" | "faces" | "bg";

/**
 * The effects screen (WhatsApp-like): my camera large in the middle, the three families of effects
 * below (filters, face effects, background), low light and touch-up at the top. Every change is
 * applied to the call at once: the other person sees it live.
 */
export function EffectsPanel({ t, stream, mirrored, native = false, state, status, onChange, onPhoto, onFlip, canFlip, onClose }: {
  t: CallDict; stream: MediaStream | null; mirrored: boolean;
  /** The app draws my picture under the page (native calls and lives): it fills the screen, see-through panel. */
  native?: boolean;
  state: EffectsState; status: EffectsStatus;
  onChange: (s: EffectsState) => void; onPhoto: (f: File) => void; onFlip: () => void; canFlip: boolean; onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(state.face !== "none" ? "faces" : state.bg !== "none" ? "bg" : isStyle(state.filter) ? "styles" : "filters");
  const file = useRef<HTMLInputElement>(null);
  const trackId = stream?.getVideoTracks()[0]?.id;

  const set = (p: Partial<EffectsState>) => onChange({ ...state, ...p });
  const Toggle = ({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) => (
    <button type="button" aria-pressed={on} aria-label={label} title={label} onClick={onClick} className={`press flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-xl transition ${on ? "bg-white text-[#16181C]" : "bg-white/15 text-white"}`}>
      {children}
    </button>
  );

  const items: { id: string; label: string; selected: boolean; onPick: () => void; face: React.ReactNode }[] =
    tab === "filters" || tab === "styles"
      ? (tab === "filters" ? COLOR_FILTERS : STYLES).map((f: FilterId) => ({
          id: f,
          label: t.fx[f],
          selected: state.filter === f,
          onPick: () => set({ filter: f }),
          face:
            f === "none" ? <MoreIcons.none className="h-7 w-7" />
            : STYLE_SWATCH[f] ? <span className="block h-full w-full rounded-full" style={{ background: STYLE_SWATCH[f] }} />
            : <span className="block h-full w-full rounded-full" style={{ background: "linear-gradient(135deg,#ffb36b,#ff6f91 35%,#6a8dff 70%,#3dd68c)", filter: FILTER_CSS[f] }} />,
        }))
      : tab === "faces"
        ? FACES.map((f: FaceId) => ({ id: f, label: t.fx[f], selected: state.face === f, onPick: () => set({ face: f }), face: f === "none" ? <MoreIcons.none className="h-7 w-7" /> : <span className="text-[30px] leading-none">{FACE_ICON[f]}</span> }))
        : BACKGROUNDS.map((b: BgId) => ({
            id: b,
            label: t.fx[b],
            selected: state.bg === b,
            onPick: () => (b === "photo" ? file.current?.click() : set({ bg: b })),
            face:
              b === "none" ? <MoreIcons.none className="h-7 w-7" />
              : b === "blurLight" || b === "blur" ? <span className={`block h-full w-full rounded-full bg-[radial-gradient(circle_at_50%_40%,#e9e4da,#8a8f98)] ${b === "blur" ? "blur-[2px]" : "blur-[1px]"}`} />
              : b === "photo" ? <span className="flex h-full w-full items-center justify-center rounded-full" style={{ background: SWATCH_PHOTO }}><MoreIcons.photo className="h-6 w-6 text-white" /></span>
              : <span className="block h-full w-full rounded-full" style={{ background: BG_SWATCH[b] }} />,
          }));

  return (
    <div data-fx-panel className={`absolute inset-0 z-40 flex flex-col text-white ${native ? "" : "bg-[#0E1012]/85 backdrop-blur-2xl"}`}>
      {native && <div data-fx-stage aria-hidden="true" className="absolute inset-0" />}
      <div className={native ? "relative z-10 bg-gradient-to-b from-black/60 to-transparent pb-6" : ""}>
      <div className="flex items-center gap-2 px-4 pt-[max(env(safe-area-inset-top),14px)]">
        <button type="button" onClick={onClose} aria-label={t.back} title={t.back} className="press flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-xl">
          <MoreIcons.back className="h-6 w-6" />
        </button>
        <span className="flex-1" />
        {canFlip && (
          <button type="button" onClick={onFlip} aria-label={t.flip} title={t.flip} className="press flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-xl">
            <CallIcons.flip className="h-5 w-5" />
          </button>
        )}
        <Toggle on={state.lowLight} label={t.lowLight} onClick={() => set({ lowLight: !state.lowLight })}><MoreIcons.bulb className="h-6 w-6" /></Toggle>
        <Toggle on={state.touch} label={t.touchUp} onClick={() => set({ touch: !state.touch })}><MoreIcons.wand className="h-6 w-6" /></Toggle>
      </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-8 py-5">
        {/* The frame has the size; the video only fills it (Safari can mis-size a video sized by its own aspect ratio). */}
        {!native && <div className="call-vclip relative aspect-[3/4] h-full max-h-full max-w-full overflow-hidden rounded-[26px] bg-black shadow-2xl">
          <FitVideo stream={stream} tick={trackId} mirrored={mirrored} label={t.you} className="absolute inset-0 h-full w-full" />
        </div>}
        {status === "loading" && (
          <p className="absolute bottom-8 flex items-center gap-2 rounded-full bg-black/60 px-3.5 py-1.5 text-[13px]">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            {t.effectsLoading}
          </p>
        )}
        {status !== "loading" && status !== "error" && FACE_TRIGGER[state.face] && (
          <p key={state.face} className="fx-hint absolute bottom-8 rounded-full bg-black/60 px-3.5 py-1.5 text-[13px] font-semibold">
            {FACE_ICON[state.face]} {t.fxHint[FACE_TRIGGER[state.face]!]}
          </p>
        )}
        {status === "error" && <p className="absolute bottom-8 max-w-[80%] rounded-full bg-black/60 px-3.5 py-1.5 text-center text-[13px]">{t.effectsError}</p>}
      </div>

      <div className={`relative ${native ? "bg-gradient-to-t from-black/75 to-black/0 pt-8" : ""}`}>
        {/* key: each tab starts at its first choice, not where the last one was scrolled to. */}
        <div key={tab} className="flex snap-x gap-3 overflow-x-auto px-5 pb-3 pt-1 [scrollbar-width:none]" role="listbox" aria-label={tab === "filters" ? t.tabFilters : tab === "styles" ? t.tabStyles : tab === "faces" ? t.tabFaces : t.tabBackgrounds}>
          {items.map((it) => (
            <button key={it.id} type="button" role="option" aria-selected={it.selected} onClick={it.onPick} className="flex w-[72px] shrink-0 snap-center flex-col items-center gap-1.5">
              <span className={`flex h-[62px] w-[62px] items-center justify-center overflow-hidden rounded-full bg-white/10 p-[3px] transition ${it.selected ? "ring-[3px] ring-white" : "ring-1 ring-white/15"}`}>
                {it.face}
              </span>
              <span className={`w-full truncate text-center text-[11px] ${it.selected ? "font-semibold text-white" : "text-white/70"}`}>{it.label}</span>
            </button>
          ))}
        </div>
        <input
          ref={file}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onPhoto(f);
            e.target.value = "";
          }}
        />
      </div>

      <div className={`flex items-center justify-center gap-1 border-t border-white/10 ${native ? "bg-black/75" : "bg-black/40"} px-4 pb-[max(env(safe-area-inset-bottom),14px)] pt-3`}>
        {([["filters", t.tabFilters], ["styles", t.tabStyles], ["faces", t.tabFaces], ["bg", t.tabBackgrounds]] as [Tab, string][]).map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTab(id)} aria-pressed={tab === id} className={`relative whitespace-nowrap px-2.5 py-2 text-[12.5px] font-semibold uppercase tracking-normal transition ${tab === id ? "text-[#F5B042]" : "text-white/80"}`}>
            {label}
            {tab === id && <span className="absolute bottom-0 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-[#F5B042]" />}
          </button>
        ))}
      </div>
    </div>
  );
}
