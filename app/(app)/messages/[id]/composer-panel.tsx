"use client";
/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";
import { stickerPacks } from "@/lib/stickers";
import type { DmGif } from "@/lib/types";
import type { GifResult } from "@/app/api/gifs/route";
import { StickerView } from "./sticker";

type Lang = "fr" | "en";
/** [emoji, search words, five skin tones?] as built by scripts/emoji.mts */
type Row = [string, string, string[]?];
type Data = { v: number; groups: { g: number; e: Row[] }[] };

const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
let data: Promise<Data> | null = null;
const loadData = () => (data ??= fetch(`${base}/emoji/emoji.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error("emoji")))).catch((e) => { data = null; throw e; }));

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const store = {
  get<T>(k: string, d: T): T {
    try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; }
  },
  set(k: string, v: unknown) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ }
  },
};
const RECENT_KEY = "dm-emoji-recent";
const TONE_KEY = "dm-emoji-tone";
const DEFAULT_RECENT = ["👍", "❤️", "😂", "🙏", "🔥", "👏", "😍", "🇨🇮"];
/** The icon of each group in the bar, in the same order as the groups of emoji.json. */
const GROUP_ICONS = ["😀", "👋", "🐘", "🥭", "🚕", "⚽", "💡", "❤️", "🇨🇮"];
const TONES = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"];

/** Remember an emoji as recently used (the reactions bar and the picker both read it). */
export function rememberEmoji(e: string) {
  const list = store.get<string[]>(RECENT_KEY, []);
  store.set(RECENT_KEY, [e, ...list.filter((x) => x !== e)].slice(0, 32));
}

/** Every emoji, by group, with a search in French and English and the skin tones. */
/** The panel stands exactly where the keyboard stood, so swapping one for the other does not jump.
 *  `--kb` falls back to nothing when the keyboard is closed, hence the floor. */
const PANEL_HEIGHT = "max(300px, var(--kb-last, 300px))";

export function EmojiGrid({ lang, onPick, height = PANEL_HEIGHT }: { lang: Lang; onPick: (emoji: string) => void; height?: number | string }) {
  const t = dict(lang).messages;
  const [rows, setRows] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [tone, setTone] = useState(0);
  const [tones, setTones] = useState(false);
  const [recent, setRecent] = useState<string[]>(DEFAULT_RECENT);
  const [active, setActive] = useState(-1);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTone(store.get(TONE_KEY, 0));
    // Recently used first, topped up with the usual favourites.
    const r = store.get<string[]>(RECENT_KEY, []);
    setRecent(Array.from(new Set([...r, ...DEFAULT_RECENT])).slice(0, 24));
    loadData().then(setRows).catch(() => setFailed(true));
  }, []);

  const withTone = useCallback((r: Row) => (tone && r[2] ? r[2][tone - 1] : r[0]), [tone]);
  const pick = (e: string) => {
    rememberEmoji(e);
    onPick(e);
  };

  const found = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (!rows || !words.length) return null;
    const out: Row[] = [];
    for (const g of rows.groups) for (const r of g.e) if (words.every((w) => r[1].includes(w))) out.push(r);
    // Emoji whose name starts with the search come first.
    return out.sort((a, b) => Number(!a[1].startsWith(words[0])) - Number(!b[1].startsWith(words[0]))).slice(0, 160);
  }, [q, rows]);

  // Highlight the group being read in the bar.
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const heads = Array.from(el.querySelectorAll<HTMLElement>("[data-group]"));
    let cur = -1;
    for (const h of heads) if (h.offsetTop - el.offsetTop <= el.scrollTop + 8) cur = Number(h.dataset.group);
    setActive(cur);
  };
  const jump = (i: number) => {
    const el = scroller.current;
    const head = el?.querySelector<HTMLElement>(`[data-group="${i}"]`);
    // Scroll the grid itself, never the page (scrollIntoView moves the whole page on iPhone).
    if (el && head) el.scrollTop = head.offsetTop - el.offsetTop;
    else if (el && i === -1) el.scrollTop = 0;
  };

  const cell = (e: string, key: string) => (
    <button key={key} type="button" onClick={() => pick(e)} aria-label={e} className="flex h-11 items-center justify-center rounded-xl text-[27px] leading-none transition hover:bg-line/60 active:scale-90">
      {e}
    </button>
  );

  return (
    <div className="flex flex-col" style={{ height }}>
      <div className="flex flex-none items-center gap-2 px-1 pb-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t.searchEmoji}
          aria-label={t.searchEmoji}
          enterKeyHint="search"
          className="search-field h-10 min-w-0 flex-1 rounded-full bg-paper px-4 text-[16px] ring-1 ring-line/70 focus:outline-none focus:ring-green/60"
        />
        <div className="relative">
          <button type="button" aria-label={t.skinTone} aria-expanded={tones} onClick={() => setTones((x) => !x)} className="flex h-10 w-10 items-center justify-center rounded-full text-[22px] ring-1 ring-line/70 hover:bg-paper active:bg-line/50">
            {TONES[tone]}
          </button>
          {tones && (
            <div role="menu" className="dock-sheet absolute right-0 top-12 z-10 flex gap-1 rounded-full bg-bg p-1 shadow-lg ring-1 ring-line">
              {TONES.map((x, i) => (
                <button key={x} type="button" role="menuitemradio" aria-checked={tone === i} onClick={() => { setTone(i); store.set(TONE_KEY, i); setTones(false); }} className={`flex h-9 w-9 items-center justify-center rounded-full text-[22px] ${tone === i ? "bg-green-soft" : "hover:bg-paper"}`}>
                  {x}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {!found && (
        <div className="no-scrollbar snap-x flex flex-none gap-0.5 overflow-x-auto px-1 pb-1" role="tablist">
          {[{ icon: "🕘", i: -1, label: t.recent }, ...GROUP_ICONS.map((icon, i) => ({ icon, i, label: t.emojiGroups[i] }))].map((x) => (
            <button key={x.i} type="button" role="tab" aria-selected={active === x.i} aria-label={x.label} title={x.label} onClick={() => jump(x.i)} className={`flex h-10 min-w-10 flex-1 snap-start items-center justify-center rounded-lg text-[19px] transition ${active === x.i ? "bg-green-soft" : "opacity-70 hover:bg-paper hover:opacity-100"}`}>
              {x.icon}
            </button>
          ))}
        </div>
      )}
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1">
        {failed && <p className="py-8 text-center text-[14px] text-muted">{dict(lang).common.error}</p>}
        {!rows && !failed && <div className="grid grid-cols-8 gap-0.5 sm:grid-cols-9">{recent.map((e) => cell(e, e))}</div>}
        {found && (found.length ? <div className="grid grid-cols-8 gap-0.5 sm:grid-cols-9">{found.map((r) => cell(withTone(r), r[0]))}</div> : <p className="py-8 text-center text-[14px] text-muted">{t.noResult}</p>)}
        {rows && !found && (
          <>
            <p data-group="-1" className="sticky top-0 z-[1] bg-bg/95 px-1 py-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted backdrop-blur">{t.recent}</p>
            <div className="grid grid-cols-8 gap-0.5 sm:grid-cols-9">{recent.map((e) => cell(e, `r-${e}`))}</div>
            {rows.groups.map((g, i) => (
              <section key={g.g} className="[content-visibility:auto] [contain-intrinsic-size:auto_600px]">
                <p data-group={i} className="sticky top-0 z-[1] bg-bg/95 px-1 py-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted backdrop-blur">{t.emojiGroups[i]}</p>
                <div className="grid grid-cols-8 gap-0.5 sm:grid-cols-9">{g.e.map((r) => cell(withTone(r), r[0]))}</div>
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** The stickers: POLITIQUE's own, then the animated emoji. */
function StickerGrid({ lang, onPick }: { lang: Lang; onPick: (id: string) => void }) {
  const t = dict(lang).messages;
  const packs = stickerPacks(lang);
  const [pack, setPack] = useState<"politique" | "noto">("politique");
  const cur = packs.find((p) => p.key === pack)!;
  return (
    <div className="flex flex-col" style={{ height: PANEL_HEIGHT }}>
      <div className="no-scrollbar snap-x flex flex-none gap-2 overflow-x-auto px-1 pb-2">
        {packs.map((p) => (
          <button key={p.key} type="button" onClick={() => { haptic("selection"); setPack(p.key); }} className={`pill h-10 flex-none snap-start ${pack === p.key ? "pill-on" : ""}`}>
            {p.key === "politique" ? t.packPolitique : t.packAnimated}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1">
        <div className={`grid gap-1 ${pack === "noto" ? "grid-cols-5 sm:grid-cols-6" : "grid-cols-3 sm:grid-cols-4"}`}>
          {cur.items.map((s) => (
            <button key={s.id} type="button" onClick={() => onPick(s.id)} aria-label={`${t.sticker} ${s.label}`} title={s.label} className="flex aspect-square items-center justify-center rounded-2xl transition hover:bg-paper active:scale-90">
              {s.emoji ? <span className="text-[44px] leading-none">{s.emoji}</span> : <StickerView id={s.id} size={92} label={s.label} />}
            </button>
          ))}
        </div>
        {pack === "noto" && <p className="px-1 pb-2 pt-3 text-center text-[11px] text-muted">{t.notoCredit}</p>}
      </div>
    </div>
  );
}

/** GIF search (GIPHY), trending ones first. */
function GifGrid({ lang, onPick }: { lang: Lang; onPick: (gif: DmGif) => void }) {
  const t = dict(lang).messages;
  const [q, setQ] = useState("");
  const [items, setItems] = useState<GifResult[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async (query: string, offset: number) => {
    const my = ++seq.current;
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch(`${base}/api/gifs?q=${encodeURIComponent(query)}&offset=${offset}`);
      if (!r.ok) throw new Error(String(r.status));
      const body = (await r.json()) as { gifs: GifResult[]; next: number | null };
      if (my !== seq.current) return;
      setItems((cur) => (offset ? [...cur, ...body.gifs.filter((g) => !cur.some((c) => c.id === g.id))] : body.gifs));
      setNext(body.next);
    } catch {
      if (my === seq.current) setFailed(true);
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }, []);

  // Search as the person types, after a short pause.
  useEffect(() => {
    const id = window.setTimeout(() => void load(q.trim(), 0), q ? 350 : 0);
    return () => window.clearTimeout(id);
  }, [q, load]);

  const sentinel = useRef<HTMLDivElement>(null);

  // The next page loads as the end of the list comes into view, so there is nothing to press.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || next === null || busy) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) void load(q.trim(), next); },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [next, busy, q, load]);

  const cols = [items.filter((_, i) => i % 2 === 0), items.filter((_, i) => i % 2 === 1)];
  // Grey tiles hold the place of the GIFs still coming, so the list does not jump when they land.
  const skeletons = [[1.2, 0.85, 1.1], [0.9, 1.25, 1]];
  return (
    <div className="flex flex-col" style={{ height: PANEL_HEIGHT }}>
      <div className="flex-none px-1 pb-2">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.searchGif} aria-label={t.searchGif} enterKeyHint="search" className="search-field h-10 w-full rounded-full bg-paper px-4 text-[16px] ring-1 ring-line/70 focus:outline-none focus:ring-green/60" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1">
        {failed && <p className="py-8 text-center text-[14px] text-muted">{t.gifError}</p>}
        {!failed && !busy && !items.length && <p className="py-8 text-center text-[14px] text-muted">{t.noResult}</p>}
        <div className="flex gap-1">
          {cols.map((col, ci) => (
            <div key={ci} className="flex min-w-0 flex-1 flex-col gap-1">
              {col.map((g) => (
                <button key={g.id} type="button" onClick={() => onPick({ type: "gif", id: g.id, url: g.url, width: g.width, height: g.height, title: g.title || undefined })} aria-label={g.title || "GIF"} className="overflow-hidden rounded-xl bg-paper transition active:scale-95" style={{ aspectRatio: `${g.width} / ${g.height}` }}>
                  <img src={g.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                </button>
              ))}
              {busy && !failed && skeletons[ci].map((ratio, i) => (
                <span key={`s-${i}`} aria-hidden="true" className="skeleton block w-full rounded-xl" style={{ aspectRatio: String(ratio) }} />
              ))}
            </div>
          ))}
        </div>
        {/* Watched instead of a "more" button: crossing it asks for the next page. */}
        <div ref={sentinel} aria-hidden="true" className="h-1 w-full" />
        <p className="pb-2 pt-1 text-center text-[11px] font-semibold uppercase tracking-wide text-muted">{t.poweredGiphy}</p>
      </div>
    </div>
  );
}

export type PanelTab = "emoji" | "stickers" | "gifs";

/** The panel under the message box: emoji, stickers and (when GIPHY is set up) GIFs. */
export function ComposerPanel({ lang, tab, setTab, gifs, onEmoji, onSticker, onGif }: {
  lang: Lang;
  tab: PanelTab;
  setTab: (t: PanelTab) => void;
  gifs: boolean;
  onEmoji: (e: string) => void;
  onSticker: (id: string) => void;
  onGif: (g: DmGif) => void;
}) {
  const t = dict(lang).messages;
  const tabs: { key: PanelTab; label: string }[] = [
    { key: "emoji", label: t.emoji },
    { key: "stickers", label: t.stickers },
    ...(gifs ? [{ key: "gifs" as const, label: t.gifs }] : []),
  ];
  return (
    <div className="dock-sheet mb-2 rounded-3xl bg-bg p-2 ring-1 ring-line/70">
      <div className="no-scrollbar snap-x mb-2 flex gap-1 overflow-x-auto rounded-full bg-paper p-1" role="tablist">
        {tabs.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={tab === x.key} onClick={() => { haptic("selection"); setTab(x.key); }} className={`h-10 flex-1 snap-start rounded-full text-[14px] font-semibold transition ${tab === x.key ? "bg-bg text-ink shadow-sm ring-1 ring-line/60" : "text-muted hover:text-ink"}`}>
            {x.label}
          </button>
        ))}
      </div>
      {tab === "emoji" && <EmojiGrid lang={lang} onPick={onEmoji} />}
      {tab === "stickers" && <StickerGrid lang={lang} onPick={onSticker} />}
      {tab === "gifs" && gifs && <GifGrid lang={lang} onPick={onGif} />}
    </div>
  );
}
