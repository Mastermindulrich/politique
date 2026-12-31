/**
 * Photo markup before sending (app/components/media/photo-review.tsx), the way WhatsApp and
 * iMessage do it: the photo is never changed while you work, every step is a small "op" kept in a
 * list (rotate, crop, a pen stroke, a text), and the picture on screen is the original with the
 * list played over it. Undo drops the last op. Only "Send" makes a new JPEG, once.
 *
 * Coordinates are fractions (0..1) of the picture as it is at that step (after the rotations and
 * crops before it), so they hold at any size: the screen preview and the final file are drawn by
 * the same code at different sizes.
 */

export type Pt = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

export type Op =
  | { t: "rotate" }
  | { t: "crop"; r: Rect }
  /** `w`: line width as a fraction of the picture's shorter side. */
  | { t: "stroke"; color: string; w: number; pts: Pt[] }
  /** `size`: letter height as a fraction of the picture's shorter side; `at`: centre of the text. */
  | { t: "text"; text: string; color: string; size: number; at: Pt };

export const PEN_COLORS = ["#ffffff", "#000000", "#e5484d", "#f5a524", "#ffd60a", "#22c55e", "#0ea5e9", "#a855f7"] as const;
export const PEN_WIDTHS = [0.006, 0.012, 0.024] as const;
export const TEXT_SIZE = 0.07;
/** The longest side of an edited photo (sharp on any phone, light enough to edit during a call). */
export const EDIT_MAX = 3072;
/** Never a crop smaller than this fraction of a side (a mis-tap would leave a few pixels). */
export const CROP_MIN = 0.08;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keeps a crop box inside the picture and at least CROP_MIN on each side. */
export function fitCrop(r: Rect): Rect {
  const w = clamp(r.w, CROP_MIN, 1);
  const h = clamp(r.h, CROP_MIN, 1);
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}

/** Moves one corner (0 top left, 1 top right, 2 bottom right, 3 bottom left) of a crop box to `p`. */
export function dragCorner(r: Rect, corner: 0 | 1 | 2 | 3, p: Pt): Rect {
  let x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h;
  const px = clamp(p.x, 0, 1), py = clamp(p.y, 0, 1);
  if (corner === 0 || corner === 3) x1 = Math.min(px, x2 - CROP_MIN);
  else x2 = Math.max(px, x1 + CROP_MIN);
  if (corner === 0 || corner === 1) y1 = Math.min(py, y2 - CROP_MIN);
  else y2 = Math.max(py, y1 + CROP_MIN);
  return fitCrop({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
}

/** Index of the first op after the last rotate/crop: texts from there on can still be moved. */
export function movableFrom(ops: Op[]): number {
  for (let i = ops.length - 1; i >= 0; i--) if (ops[i].t === "rotate" || ops[i].t === "crop") return i + 1;
  return 0;
}

/** Size of the picture after the rotations and crops of `ops`, for a source of w x h. */
export function sizeAfter(w: number, h: number, ops: Op[]): { w: number; h: number } {
  for (const op of ops) {
    if (op.t === "rotate") [w, h] = [h, w];
    else if (op.t === "crop") [w, h] = [Math.max(1, Math.round(w * op.r.w)), Math.max(1, Math.round(h * op.r.h))];
  }
  return { w, h };
}

/** Scale that fits w x h inside `max` on its longest side (never enlarges). */
export const fitScale = (w: number, h: number, max: number) => Math.min(1, max / Math.max(w, h));

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function drawStroke(ctx: Ctx, op: Extract<Op, { t: "stroke" }>, w: number, h: number) {
  const s = Math.min(w, h);
  ctx.save();
  ctx.strokeStyle = op.color;
  ctx.fillStyle = op.color;
  ctx.lineWidth = Math.max(1, op.w * s);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const pts = op.pts;
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x * w, pts[0].y * h, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    // Smooth: through the midpoints, each point a control point (no corners on fast strokes).
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = ((pts[i].x + pts[i + 1].x) / 2) * w;
      const my = ((pts[i].y + pts[i + 1].y) / 2) * h;
      ctx.quadraticCurveTo(pts[i].x * w, pts[i].y * h, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * w, last.y * h);
    ctx.stroke();
  }
  ctx.restore();
}

/** Text with a dark outline (white text) or light outline (dark text), readable on any photo. */
export function drawText(ctx: Ctx, op: Extract<Op, { t: "text" }>, w: number, h: number) {
  const px = Math.max(8, op.size * Math.min(w, h));
  ctx.save();
  ctx.font = `700 ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines = op.text.split("\n");
  const dark = ["#000000", "#a855f7", "#e5484d"].includes(op.color);
  ctx.lineJoin = "round";
  ctx.lineWidth = px * 0.16;
  ctx.strokeStyle = dark ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.75)";
  ctx.fillStyle = op.color;
  lines.forEach((line, i) => {
    const y = op.at.y * h + (i - (lines.length - 1) / 2) * px * 1.15;
    ctx.strokeText(line, op.at.x * w, y);
    ctx.fillText(line, op.at.x * w, y);
  });
  ctx.restore();
}

/** Box of a text op, in fractions of the picture (for tapping and dragging it). */
export function textBox(op: Extract<Op, { t: "text" }>, w: number, h: number): Rect {
  const px = op.size * Math.min(w, h);
  const lines = op.text.split("\n");
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const bw = (longest * px * 0.6) / w;
  const bh = (lines.length * px * 1.15) / h;
  return { x: op.at.x - bw / 2, y: op.at.y - bh / 2, w: bw, h: bh };
}

/**
 * Plays `ops` over `src` and returns the picture, its longest side at most `max` pixels.
 * `skip`: an op index left out (the text being typed or moved is drawn live instead).
 */
export function render(src: CanvasImageSource & { width: number; height: number }, ops: Op[], max: number, skip = -1): HTMLCanvasElement {
  // Work at the final size from the start: a 4284 x 5712 phone photo is never held whole twice.
  const end = sizeAfter(src.width, src.height, ops);
  const k = fitScale(end.w, end.h, max);
  let cur: HTMLCanvasElement = canvas(src.width * k, src.height * k);
  cur.getContext("2d")!.drawImage(src, 0, 0, cur.width, cur.height);
  ops.forEach((op, i) => {
    if (i === skip) return;
    if (op.t === "rotate") {
      const next = canvas(cur.height, cur.width);
      const ctx = next.getContext("2d")!;
      ctx.translate(next.width, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(cur, 0, 0);
      cur.width = 0; // let the old one go now
      cur = next;
    } else if (op.t === "crop") {
      const sx = op.r.x * cur.width, sy = op.r.y * cur.height, sw = op.r.w * cur.width, sh = op.r.h * cur.height;
      const next = canvas(sw, sh);
      next.getContext("2d")!.drawImage(cur, sx, sy, sw, sh, 0, 0, next.width, next.height);
      cur.width = 0;
      cur = next;
    } else if (op.t === "stroke") {
      drawStroke(cur.getContext("2d")!, op, cur.width, cur.height);
    } else {
      drawText(cur.getContext("2d")!, op, cur.width, cur.height);
    }
  });
  return cur;
}

/** Parts of the drawn photo are transparent (a logo, a sticker). Looks at a small copy: a 3072 px one is 28 MB. */
function seeThrough(src: HTMLCanvasElement): boolean {
  const k = Math.min(1, 256 / Math.max(src.width, src.height));
  const small = canvas(src.width * k, src.height * k);
  const ctx = small.getContext("2d");
  if (!ctx) return false;
  ctx.drawImage(src, 0, 0, small.width, small.height);
  const { data } = ctx.getImageData(0, 0, small.width, small.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

/**
 * The edited photo as a file (no hidden metadata: it is drawn, not copied). JPEG, or WebP when parts
 * of it are transparent: JPEG turns those black. (Safari before 17 answers PNG instead of WebP.)
 */
export async function exportEdited(src: CanvasImageSource & { width: number; height: number }, ops: Op[], name: string): Promise<File | null> {
  const out = render(src, ops, EDIT_MAX);
  const blob = await new Promise<Blob | null>((ok) => out.toBlob(ok, seeThrough(out) ? "image/webp" : "image/jpeg", 0.92));
  out.width = 0;
  if (!blob) return null;
  const base = name.replace(/\.[a-z0-9]+$/i, "") || "photo";
  const ext = blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
  return new File([blob], `${base}.${ext}`, { type: blob.type || "image/jpeg", lastModified: Date.now() });
}

export type { Canvas };
