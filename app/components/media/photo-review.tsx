"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { haptic } from "@/lib/haptics";
import { useBack } from "@/lib/back";
import {
  dragCorner,
  drawStroke,
  drawText,
  EDIT_MAX,
  exportEdited,
  fitScale,
  movableFrom,
  PEN_COLORS,
  PEN_WIDTHS,
  render,
  TEXT_SIZE,
  textBox,
  type Op,
  type Pt,
  type Rect,
} from "@/lib/photo-edit";
import { Spinner } from "../ui/spinner";

/**
 * The photos just picked, full screen, before they are sent (chat) or attached (post), as in
 * WhatsApp: swipe between them, pinch or double-tap to see every detail, remove one, add more, and
 * mark them up: draw, write, crop, rotate, undo. A photo left as it is goes as it is; an edited one
 * becomes a new JPEG (drawn, so without its hidden metadata) once, on "Send".
 *
 * Memory: only the photo on screen is decoded, at most EDIT_MAX on its longest side (a 4284 x 5712
 * iPhone photo decoded whole is ~100 MB, the kind of weight that made iOS restart the page during
 * a call on 2026-12-17).
 */

type Lang = "fr" | "en";
type Mode = "view" | "draw" | "text" | "crop";
type Item = { key: string; file: File; ops: Op[] };
type Src = { key: string; bmp: ImageBitmap | HTMLCanvasElement };

const L = {
  fr: {
    title: "Vérifier les photos",
    close: "Fermer",
    send: "Envoyer",
    attach: "Ajouter",
    draw: "Dessiner",
    text: "Texte",
    crop: "Recadrer",
    rotate: "Pivoter",
    undo: "Annuler la dernière modification",
    remove: "Retirer cette photo",
    more: "Ajouter des photos",
    done: "OK",
    cancel: "Annuler",
    typeHere: "Écrivez…",
    color: "Couleur",
    size: "Épaisseur",
    of: "sur",
    failed: "Cette photo n'a pas pu être ouverte.",
    hint: "Pincez ou touchez deux fois pour agrandir",
    caption: "Ajouter un message…",
  },
  en: {
    title: "Review photos",
    close: "Close",
    send: "Send",
    attach: "Add",
    draw: "Draw",
    text: "Text",
    crop: "Crop",
    rotate: "Rotate",
    undo: "Undo last change",
    remove: "Remove this photo",
    more: "Add photos",
    done: "Done",
    cancel: "Cancel",
    typeHere: "Type…",
    color: "Colour",
    size: "Thickness",
    of: "of",
    failed: "This photo could not be opened.",
    hint: "Pinch or double-tap to zoom",
    caption: "Add a message…",
  },
};

const Icon = {
  draw: <path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z M13.5 7.5l3 3" />,
  text: <path d="M5 6V4.5h14V6 M12 4.5V20 M9 20h6" />,
  crop: <path d="M6 2v14a2 2 0 0 0 2 2h14 M2 6h14a2 2 0 0 1 2 2v14" />,
  rotate: <path d="M3 12a9 9 0 1 0 3-6.7 M3 4v5h5" />,
  undo: <path d="M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />,
  trash: <path d="M4 7h16 M9 7V4h6v3 M6 7l1 14h10l1-14" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  send: <path d="M21 3 10.5 13.5 M21 3 14 21l-3.5-7.5L3 10z" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
};
function Svg({ d, className = "h-6 w-6" }: { d: React.ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      {d}
    </svg>
  );
}

let seq = 0;
const keyOf = () => `p${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** Decodes a photo straight to at most EDIT_MAX on its longest side (EXIF orientation applied). */
async function decode(file: File): Promise<ImageBitmap | HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    // Only the size is read here (load, not decode): the picture itself is decoded once, already small.
    const img = new Image();
    await new Promise<void>((ok, no) => {
      img.onload = () => ok();
      img.onerror = () => no(new Error("unreadable"));
      img.src = url;
    });
    const k = fitScale(img.naturalWidth, img.naturalHeight, EDIT_MAX);
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    if (typeof createImageBitmap === "function") {
      try {
        return await createImageBitmap(file, { resizeWidth: w, resizeHeight: h, resizeQuality: "high", imageOrientation: "from-image" });
      } catch {
        // Older WebKit: no resize options. Draw it ourselves below.
      }
    }
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    img.src = "";
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function free(s: Src | null) {
  if (!s) return;
  if ("close" in s.bmp) s.bmp.close();
  else s.bmp.width = 0;
}

/**
 * A small copy of a picked photo, decoded small (an <img> of a 24 MP photo would be decoded whole,
 * ~100 MB each, even shown at 48 px).
 */
function Thumb({ file }: { file: File }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    let bmp: ImageBitmap | null = null;
    void (async () => {
      try {
        bmp = await createImageBitmap(file, { resizeHeight: 144, resizeQuality: "medium", imageOrientation: "from-image" });
      } catch {
        return;
      }
      const c = ref.current;
      if (!alive || !c || !bmp) return bmp?.close();
      c.width = 96;
      c.height = 96;
      const k = Math.max(96 / bmp.width, 96 / bmp.height);
      const w = bmp.width * k, h = bmp.height * k;
      c.getContext("2d")!.drawImage(bmp, (96 - w) / 2, (96 - h) / 2, w, h);
      bmp.close();
    })();
    return () => {
      alive = false;
    };
  }, [file]);
  return <canvas ref={ref} aria-hidden="true" className="block h-full w-full bg-white/10" />;
}

export function PhotoReview({
  files,
  lang,
  sendLabel,
  max = 10,
  caption,
  onCaption,
  onDone,
  onCancel,
}: {
  files: File[];
  lang: Lang;
  /** "Send" in a chat, "Add" in the post composer. */
  sendLabel?: "send" | "attach";
  /** How many photos can go at once. */
  max?: number;
  /** A message to go with the photos (the chat's text box), written here too. */
  caption?: string;
  onCaption?: (text: string) => void;
  onDone: (files: File[]) => void;
  onCancel: () => void;
}) {
  const l = L[lang];
  const [items, setItems] = useState<Item[]>(() => files.slice(0, max).map((file) => ({ key: keyOf(), file, ops: [] })));
  const [at, setAt] = useState(0);
  const [mode, setMode] = useState<Mode>("view");
  const [color, setColor] = useState<string>(PEN_COLORS[2]);
  const [width, setWidth] = useState<number>(PEN_WIDTHS[1]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const item = items[at] ?? items[0];
  const ops = useMemo(() => item?.ops ?? [], [item]);

  // Android back: leaves a tool first, then the screen.
  useBack(true, () => {
    if (mode !== "view") setMode("view");
    else onCancel();
    return true;
  });


  // ----- The photo on screen, decoded once -----
  const [src, setSrc] = useState<Src | null>(null);
  const srcRef = useRef<Src | null>(null);
  srcRef.current = src;
  useEffect(() => {
    if (!item) return;
    if (srcRef.current?.key === item.key) return;
    let alive = true;
    setFailed(false);
    void decode(item.file)
      .then((bmp) => {
        if (!alive) return free({ key: item.key, bmp });
        setSrc((old) => {
          free(old);
          return { key: item.key, bmp };
        });
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [item]);
  useEffect(() => () => free(srcRef.current), []);

  // ----- Size on screen: the picture fits the stage -----
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const read = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [movingText, setMovingText] = useState<number>(-1);
  const view = useRef<HTMLCanvasElement>(null);
  const [pic, setPic] = useState({ w: 0, h: 0 });
  const dpr = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 3);
  const redraw = useCallback(() => {
    const c = view.current;
    if (!c || !src || src.key !== item?.key || !box.w || !box.h) return;
    const previewMax = Math.min(2048, Math.max(box.w, box.h) * dpr);
    const out = render(src.bmp, ops, previewMax, movingText);
    // Crop mode leaves a margin, so the corners at the photo's edges can be taken with a finger.
    const m = mode === "crop" ? 28 : 0;
    const k = Math.min((box.w - 2 * m) / out.width, (box.h - 2 * m) / out.height);
    const cssW = Math.floor(out.width * k), cssH = Math.floor(out.height * k);
    c.width = out.width;
    c.height = out.height;
    c.style.width = `${cssW}px`;
    c.style.height = `${cssH}px`;
    c.getContext("2d")!.drawImage(out, 0, 0);
    out.width = 0;
    setPic((p) => (p.w === cssW && p.h === cssH ? p : { w: cssW, h: cssH }));
  }, [src, item?.key, box, dpr, ops, movingText, mode]);
  useEffect(() => { redraw(); }, [redraw]);

  // ----- Edits -----
  const setOps = (fn: (o: Op[]) => Op[]) => setItems((all) => all.map((x, i) => (i === at ? { ...x, ops: fn(x.ops) } : x)));
  const undo = () => {
    haptic("light");
    setOps((o) => o.slice(0, -1));
  };

  // Live overlay for the stroke being drawn and the text being moved.
  const live = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<Extract<Op, { t: "stroke" }> | null>(null);
  const paintLive = (extra?: Op) => {
    const c = live.current;
    if (!c || !pic.w) return;
    c.width = Math.round(pic.w * dpr);
    c.height = Math.round(pic.h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    if (extra?.t === "stroke") drawStroke(ctx, extra, c.width, c.height);
    else if (extra?.t === "text") drawText(ctx, extra, c.width, c.height);
  };
  const clearLive = () => paintLive();

  const toPt = (e: { clientX: number; clientY: number }): Pt => {
    const r = view.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  // ----- Zoom (view mode): pinch, double tap, pan when zoomed; swipe to the next photo -----
  const [zoom, setZoom] = useState({ k: 1, x: 0, y: 0 });
  useEffect(() => setZoom({ k: 1, x: 0, y: 0 }), [at, mode]);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ kind: "pan" | "pinch" | "swipe" | "draw" | "text" | "corner"; start: { x: number; y: number }; zoom: typeof zoom; dist?: number; mid?: { x: number; y: number }; idx?: number; corner?: 0 | 1 | 2 | 3; moved?: boolean; from?: Pt } | null>(null);
  const lastTap = useRef(0);
  const [gesturing, setGesturing] = useState(false);

  // Text being written: a new one (index -1) or an existing one (its op index).
  const [writing, setWriting] = useState<{ idx: number; text: string; color: string } | null>(null);
  const [crop, setCrop] = useState<Rect>({ x: 0, y: 0, w: 1, h: 1 });

  const hitText = (p: Pt): number => {
    if (!pic.w) return -1;
    for (let i = ops.length - 1; i >= movableFrom(ops); i--) {
      const op = ops[i];
      if (op.t !== "text") continue;
      const b = textBox(op, pic.w, pic.h);
      const pad = 0.03;
      if (p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad) return i;
    }
    return -1;
  };

  const onDown = (e: React.PointerEvent) => {
    if (busy || !src) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const start = { x: e.clientX, y: e.clientY };
    setGesturing(true);
    if (pointers.current.size === 2 && mode === "view") {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: "pinch", start, zoom, dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      return;
    }
    if (pointers.current.size > 1) return;
    const p = toPt(e);
    if (mode === "draw") {
      stroke.current = { t: "stroke", color, w: width, pts: [p] };
      gesture.current = { kind: "draw", start, zoom };
      paintLive(stroke.current);
      return;
    }
    if (mode === "crop") {
      // Nearest corner within reach moves; elsewhere inside the box moves the box.
      const corners: Pt[] = [{ x: crop.x, y: crop.y }, { x: crop.x + crop.w, y: crop.y }, { x: crop.x + crop.w, y: crop.y + crop.h }, { x: crop.x, y: crop.y + crop.h }];
      const reach = 36 / Math.max(pic.w, 1);
      let best = -1, dist = Infinity;
      corners.forEach((c, i) => {
        const d = Math.hypot((c.x - p.x) * pic.w, (c.y - p.y) * pic.h);
        if (d < dist) [best, dist] = [i, d];
      });
      if (dist <= Math.max(36, reach * pic.w)) gesture.current = { kind: "corner", start, zoom, corner: best as 0 | 1 | 2 | 3 };
      else gesture.current = { kind: "pan", start, zoom, from: p };
      return;
    }
    const idx = hitText(p);
    if (idx >= 0 && zoom.k === 1) {
      gesture.current = { kind: "text", start, zoom, idx, from: p };
      return;
    }
    gesture.current = { kind: zoom.k > 1 ? "pan" : "swipe", start, zoom };
  };

  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const dx = e.clientX - g.start.x, dy = e.clientY - g.start.y;
    if (Math.hypot(dx, dy) > 6) g.moved = true;
    if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const k = Math.min(6, Math.max(1, g.zoom.k * (d / (g.dist || d))));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      setZoom(k === 1 ? { k: 1, x: 0, y: 0 } : { k, x: g.zoom.x + (mid.x - g.mid!.x), y: g.zoom.y + (mid.y - g.mid!.y) });
    } else if (g.kind === "pan" && mode === "view") {
      setZoom({ ...g.zoom, x: g.zoom.x + dx, y: g.zoom.y + dy });
    } else if (g.kind === "pan" && mode === "crop" && g.from) {
      const p = toPt(e);
      setCrop((c) => {
        const nx = Math.min(1 - c.w, Math.max(0, c.x + (p.x - g.from!.x)));
        const ny = Math.min(1 - c.h, Math.max(0, c.y + (p.y - g.from!.y)));
        g.from = p;
        return { ...c, x: nx, y: ny };
      });
    } else if (g.kind === "corner") {
      setCrop((c) => dragCorner(c, g.corner!, toPt(e)));
    } else if (g.kind === "draw" && stroke.current) {
      const p = toPt(e);
      const last = stroke.current.pts[stroke.current.pts.length - 1];
      if (Math.hypot((p.x - last.x) * pic.w, (p.y - last.y) * pic.h) < 1.5) return;
      stroke.current.pts.push(p);
      paintLive(stroke.current);
    } else if (g.kind === "text" && g.idx !== undefined && g.moved) {
      const op = ops[g.idx];
      if (op?.t !== "text") return;
      const p = toPt(e);
      const moved: Op = { ...op, at: { x: Math.min(1, Math.max(0, op.at.x + p.x - g.from!.x)), y: Math.min(1, Math.max(0, op.at.y + p.y - g.from!.y)) } };
      if (movingText !== g.idx) setMovingText(g.idx);
      paintLive(moved);
    }
  };

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if (pointers.current.size > 0 && g.kind === "pinch") return;
    gesture.current = null;
    setGesturing(false);
    const dx = e.clientX - g.start.x, dy = e.clientY - g.start.y;
    if (g.kind === "draw" && stroke.current) {
      const s = stroke.current;
      stroke.current = null;
      setOps((o) => [...o, s]);
      // The finished stroke is drawn into the picture by the next redraw.
      requestAnimationFrame(clearLive);
    } else if (g.kind === "text" && g.idx !== undefined) {
      const op = ops[g.idx];
      if (op?.t === "text") {
        if (g.moved) {
          const p = toPt(e);
          const at2 = { x: Math.min(1, Math.max(0, op.at.x + p.x - g.from!.x)), y: Math.min(1, Math.max(0, op.at.y + p.y - g.from!.y)) };
          setOps((o) => o.map((x, i) => (i === g.idx ? { ...op, at: at2 } : x)));
        } else {
          setWriting({ idx: g.idx, text: op.text, color: op.color });
          setMovingText(g.idx);
        }
      }
      if (g.moved) {
        setMovingText(-1);
        requestAnimationFrame(clearLive);
      }
    } else if (g.kind === "swipe" && mode === "view") {
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        const next = at + (dx < 0 ? 1 : -1);
        if (next >= 0 && next < items.length) {
          haptic("selection");
          setAt(next);
        }
      } else if (!g.moved) {
        const now = Date.now();
        if (now - lastTap.current < 300) {
          // Double tap: 2.5x around the finger, or back to the whole photo.
          if (zoom.k > 1) setZoom({ k: 1, x: 0, y: 0 });
          else {
            const r = stage.current!.getBoundingClientRect();
            const cx = e.clientX - (r.left + r.width / 2), cy = e.clientY - (r.top + r.height / 2);
            setZoom({ k: 2.5, x: -cx * 1.5, y: -cy * 1.5 });
          }
          lastTap.current = 0;
        } else lastTap.current = now;
      }
    }
  };

  // ----- Tools -----
  const openTool = (m: Mode) => {
    haptic("selection");
    if (m === "crop") setCrop({ x: 0, y: 0, w: 1, h: 1 });
    if (m === "text") {
      setWriting({ idx: -1, text: "", color: "#ffffff" });
      setMode("view");
      return;
    }
    setMode((cur) => (cur === m ? "view" : m));
  };
  const rotate = () => {
    haptic("selection");
    setOps((o) => [...o, { t: "rotate" }]);
    setCrop({ x: 0, y: 0, w: 1, h: 1 });
  };
  const applyCrop = () => {
    const full = crop.x <= 0.001 && crop.y <= 0.001 && crop.w >= 0.999 && crop.h >= 0.999;
    if (!full) setOps((o) => [...o, { t: "crop", r: crop }]);
    haptic("light");
    setMode("view");
  };
  const finishText = () => {
    const w = writing;
    setWriting(null);
    setMovingText(-1);
    clearLive();
    if (!w) return;
    const text = w.text.replace(/\s+$/, "");
    if (w.idx >= 0) {
      setOps((o) => (text ? o.map((x, i) => (i === w.idx && x.t === "text" ? { ...x, text, color: w.color } : x)) : o.filter((_, i) => i !== w.idx)));
    } else if (text) {
      setOps((o) => [...o, { t: "text", text, color: w.color, size: TEXT_SIZE, at: { x: 0.5, y: 0.5 } }]);
    }
  };

  const remove = () => {
    haptic("medium");
    const gone = items[at];
    if (items.length <= 1) return onCancel();
    setItems((all) => all.filter((_, i) => i !== at));
    setAt((i) => Math.max(0, Math.min(i, items.length - 2)));
  };

  const morePicker = useRef<HTMLInputElement>(null);
  const addMore = (list: FileList | null) => {
    const extra = Array.from(list ?? []).filter((f) => f.type.startsWith("image/")).slice(0, Math.max(0, max - items.length));
    if (!extra.length) return;
    setItems((all) => [...all, ...extra.map((file) => ({ key: keyOf(), file, ops: [] }))]);
    setAt(items.length);
  };

  const finish = async () => {
    if (busy) return;
    setBusy(true);
    haptic("medium");
    const out: File[] = [];
    for (const x of items) {
      if (!x.ops.length) {
        out.push(x.file);
        continue;
      }
      // One photo decoded at a time, let go right after.
      const mine = src?.key === x.key ? src.bmp : await decode(x.file).catch(() => null);
      const edited = mine ? await exportEdited(mine, x.ops, x.file.name).catch(() => null) : null;
      if (mine && mine !== src?.bmp) free({ key: x.key, bmp: mine });
      out.push(edited ?? x.file);
    }
    setBusy(false);
    onDone(out);
  };

  // The crop box on screen, in CSS pixels of the picture.
  const cropCss = { left: crop.x * pic.w, top: crop.y * pic.h, width: crop.w * pic.w, height: crop.h * pic.h };
  const round = "tap flex h-11 w-11 flex-none items-center justify-center rounded-full";
  const tool = (m: Mode) => `${round} ${mode === m ? "bg-white text-black" : "bg-black/45 text-white"}`;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={l.title} data-covers-bar data-over-call className="kb-fit fixed inset-0 z-[95] flex select-none flex-col bg-black text-white">
      {/* Top: close, tools, undo */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-3 pb-2" style={{ paddingTop: "calc(env(safe-area-inset-top) + 8px)" }}>
        {mode === "crop" ? (
          <>
            <button type="button" onClick={() => setMode("view")} className="tap min-h-[44px] px-3 text-[16px]">{l.cancel}</button>
            <button type="button" onClick={rotate} aria-label={l.rotate} title={l.rotate} className={`${round} bg-black/45`}><Svg d={Icon.rotate} /></button>
            <button type="button" onClick={applyCrop} className="tap min-h-[44px] rounded-full bg-white px-5 text-[15px] font-bold text-black">{l.done}</button>
          </>
        ) : (
          <>
            <button type="button" onClick={onCancel} aria-label={l.close} className={`${round} bg-black/45`}><Svg d={Icon.x} /></button>
            <div className="flex items-center gap-2">
              {ops.length > 0 && (
                <button type="button" onClick={undo} aria-label={l.undo} title={l.undo} className={`${round} bg-black/45`}><Svg d={Icon.undo} /></button>
              )}
              <button type="button" onClick={() => openTool("crop")} aria-label={l.crop} title={l.crop} className={tool("crop")}><Svg d={Icon.crop} /></button>
              <button type="button" onClick={() => openTool("text")} aria-label={l.text} title={l.text} className={tool("text")}><Svg d={Icon.text} /></button>
              <button type="button" onClick={() => openTool("draw")} aria-pressed={mode === "draw"} aria-label={l.draw} title={l.draw} className={tool("draw")}><Svg d={Icon.draw} /></button>
              {items.length > 1 && (
                <button type="button" onClick={remove} aria-label={l.remove} title={l.remove} className={`${round} bg-black/45`}><Svg d={Icon.trash} /></button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Pen colours and sizes */}
      {mode === "draw" && (
        <div className="relative z-10 flex items-center justify-center gap-2 px-3 pb-2" role="group" aria-label={l.color}>
          {PEN_COLORS.map((c) => (
            <button key={c} type="button" onClick={() => setColor(c)} aria-label={`${l.color} ${c}`} aria-pressed={color === c} className={`tap h-8 w-8 rounded-full border-2 ${color === c ? "scale-110 border-white" : "border-white/40"}`} style={{ background: c }} />
          ))}
          <span className="mx-1 h-6 w-px bg-white/30" aria-hidden="true" />
          {PEN_WIDTHS.map((w, i) => (
            <button key={w} type="button" onClick={() => setWidth(w)} aria-label={`${l.size} ${i + 1}`} aria-pressed={width === w} className={`tap flex h-8 w-8 items-center justify-center rounded-full ${width === w ? "bg-white/25" : ""}`}>
              <span className="rounded-full bg-white" style={{ width: 4 + i * 5, height: 4 + i * 5 }} />
            </button>
          ))}
        </div>
      )}

      {/* The photo */}
      <div ref={stage} className="relative min-h-0 flex-1 overflow-hidden">
        <div
          className="absolute inset-0 flex touch-none items-center justify-center"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <div className="relative" style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.k})`, transition: gesturing ? "none" : "transform 160ms ease-out" }}>
            <canvas ref={view} aria-label={`${at + 1} ${l.of} ${items.length}`} role="img" className="block" />
            <canvas ref={live} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
            {mode === "crop" && pic.w > 0 && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                <div className="absolute border-2 border-white" style={{ ...cropCss, boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)" }}>
                  <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">
                    {Array.from({ length: 9 }, (_, i) => <span key={i} className="border border-white/25" />)}
                  </div>
                  {[
                    "-left-1 -top-1 border-l-4 border-t-4",
                    "-right-1 -top-1 border-r-4 border-t-4",
                    "-bottom-1 -right-1 border-b-4 border-r-4",
                    "-bottom-1 -left-1 border-b-4 border-l-4",
                  ].map((c) => <span key={c} className={`absolute h-6 w-6 border-white ${c}`} />)}
                </div>
              </div>
            )}
          </div>
        </div>
        {(!src || src.key !== item?.key) && !failed && <p className="absolute inset-0 flex items-center justify-center"><Spinner /></p>}
        {failed && <p className="absolute inset-0 flex items-center justify-center px-8 text-center text-[15px] text-white/80">{l.failed}</p>}
        {items.length > 1 && mode === "view" && (
          <p className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded-full bg-black/55 px-2.5 py-0.5 text-[13px] font-semibold">{at + 1} / {items.length}</p>
        )}
      </div>

      {/* The message that goes with the photos */}
      {onCaption && mode === "view" && !writing && (
        <div className="relative z-10 px-3 pt-2">
          <input
            value={caption ?? ""}
            onChange={(e) => onCaption(e.target.value)}
            placeholder={l.caption}
            aria-label={l.caption}
            enterKeyHint="send"
            onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), void finish())}
            className="h-11 w-full rounded-full border border-white/20 bg-white/10 px-4 text-[16px] text-white placeholder:text-white/60 focus:border-white/50 focus:outline-none"
          />
        </div>
      )}

      {/* Bottom: the chosen photos, add more, send */}
      {mode !== "crop" && (
        <div className="relative z-10 flex items-center gap-2 px-3 pt-2" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)" }}>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1">
            {items.map((x, i) => (
              <button key={x.key} type="button" onClick={() => setAt(i)} aria-label={`${i + 1} ${l.of} ${items.length}`} aria-current={i === at} className={`relative h-12 w-12 flex-none overflow-hidden rounded-lg border-2 ${i === at ? "border-white" : "border-transparent opacity-70"}`}>
                <Thumb file={x.file} />
                {x.ops.length > 0 && <span className="absolute bottom-0.5 right-0.5 rounded-full bg-black/70 p-0.5"><Svg d={Icon.draw} className="h-3 w-3" /></span>}
              </button>
            ))}
            {items.length < max && (
              <button type="button" onClick={() => morePicker.current?.click()} aria-label={l.more} className="flex h-12 w-12 flex-none items-center justify-center rounded-lg border-2 border-dashed border-white/40">
                <Svg d={Icon.plus} />
              </button>
            )}
          </div>
          <button type="button" onClick={() => void finish()} disabled={busy || failed && items.length === 1} aria-label={sendLabel === "attach" ? l.attach : l.send} className="tap flex h-14 min-w-14 flex-none items-center justify-center gap-2 rounded-full bg-[#22c55e] px-4 text-[16px] font-bold text-white disabled:opacity-60">
            {busy ? <Spinner /> : sendLabel === "attach" ? <><Svg d={Icon.check} /> {l.attach}</> : <Svg d={Icon.send} />}
          </button>
          <input ref={morePicker} type="file" accept="image/*" multiple hidden onChange={(e) => { addMore(e.target.files); e.target.value = ""; }} />
        </div>
      )}

      {/* Writing a text */}
      {writing && (
        <div className="absolute inset-0 z-20 flex flex-col bg-black/60" style={{ paddingTop: "calc(env(safe-area-inset-top) + 8px)" }}>
          <div className="flex items-center justify-between px-3">
            <div className="flex gap-1.5" role="group" aria-label={l.color}>
              {PEN_COLORS.map((c) => (
                <button key={c} type="button" onClick={() => setWriting((w) => (w ? { ...w, color: c } : w))} aria-label={`${l.color} ${c}`} aria-pressed={writing.color === c} className={`tap h-7 w-7 rounded-full border-2 ${writing.color === c ? "scale-110 border-white" : "border-white/40"}`} style={{ background: c }} />
              ))}
            </div>
            <button type="button" onClick={finishText} className="tap min-h-[44px] rounded-full bg-white px-5 text-[15px] font-bold text-black">{l.done}</button>
          </div>
          <div className="flex flex-1 items-center justify-center px-6">
            <textarea
              autoFocus
              value={writing.text}
              onChange={(e) => setWriting((w) => (w ? { ...w, text: e.target.value.slice(0, 200) } : w))}
              placeholder={l.typeHere}
              rows={3}
              aria-label={l.text}
              className="w-full resize-none bg-transparent text-center text-[30px] font-bold leading-tight placeholder:text-white/50 focus:outline-none"
              style={{ color: writing.color, textShadow: writing.color === "#000000" ? "0 0 3px #fff" : "0 0 4px rgba(0,0,0,0.8)" }}
            />
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
