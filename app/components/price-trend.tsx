import type { PriceNotice } from "@/lib/everyday";
type Lang = "fr" | "en";

// The last twelve months of one regulated price, drawn as steps: the government sets a price for
// a whole month, so the line holds flat and jumps on the 1st. One small chart per product (one
// series each, so no legend: the row above names it). Each step carries a native tooltip and
// the numbers also sit in a table under "Voir les chiffres", so nothing depends on hovering.

const W = 320, H = 84, PAD_T = 18, PAD_B = 16, PAD_X = 4;

type Step = { from: string; to: string; price: number };

const monthKey = (iso: string) => iso.slice(0, 7);
function addMonths(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const monthLabel = (ym: string, lang: Lang, short = true) =>
  new Date(`${ym}-01T12:00:00Z`).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { month: short ? "short" : "long", year: short ? "2-digit" : "numeric" });

/** Turns the notices of one product into month steps over the 12 months ending this month. */
export function priceSteps(history: PriceNotice[], product: string, now = new Date()): Step[] {
  const end = now.toISOString().slice(0, 7);
  const start = addMonths(end, -11);
  const rows = history.filter((h) => h.product === product).sort((a, b) => a.valid_from.localeCompare(b.valid_from));
  const steps: Step[] = [];
  for (let ym = start; ym <= end; ym = addMonths(ym, 1)) {
    // The notice in force on the 1st of that month: the latest one that started by then.
    const n = [...rows].reverse().find((r) => monthKey(r.valid_from) <= ym);
    if (!n) continue;
    const last = steps[steps.length - 1];
    if (last && last.price === n.price_fcfa && last.to === addMonths(ym, -1)) last.to = ym;
    else steps.push({ from: ym, to: ym, price: n.price_fcfa });
  }
  return steps;
}

export function PriceTrend({ steps, lang, unit }: { steps: Step[]; lang: Lang; unit: string }) {
  if (steps.length === 0) return null;
  const fr = lang === "fr";
  const first = steps[0].from, last = steps[steps.length - 1].to;
  const months = (() => { let n = 1; for (let m = first; m < last; m = addMonths(m, 1)) n++; return n; })();
  const idx = (ym: string) => { let n = 0; for (let m = first; m < ym; m = addMonths(m, 1)) n++; return n; };
  const prices = steps.map((s) => s.price);
  const lo = Math.min(...prices), hi = Math.max(...prices);
  const span = hi - lo || 1;
  const x = (i: number) => PAD_X + (i / months) * (W - 2 * PAD_X);
  const y = (p: number) => (hi === lo ? (H - PAD_B + PAD_T) / 2 : PAD_T + (1 - (p - lo) / span) * (H - PAD_T - PAD_B));
  const fmt = (n: number) => n.toLocaleString(fr ? "fr-FR" : "en-US");
  let d = "";
  steps.forEach((s, i) => {
    const x0 = x(idx(s.from)), x1 = x(idx(s.to) + 1), yy = y(s.price);
    d += i === 0 ? `M${x0},${yy}` : `V${yy}`;
    d += `H${x1}`;
  });
  const range = (s: Step) => (s.from === s.to ? monthLabel(s.from, lang, false) : `${monthLabel(s.from, lang, false)} – ${monthLabel(s.to, lang, false)}`);

  return (
    <div className="mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full max-w-[420px] overflow-visible" role="img" aria-label={steps.map((s) => `${range(s)} : ${fmt(s.price)} FCFA`).join(" ; ")}>
        <line x1={PAD_X} x2={W - PAD_X} y1={H - PAD_B + 2} y2={H - PAD_B + 2} className="stroke-line" strokeWidth={1} />
        <path d={d} fill="none" className="stroke-green-deep" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {steps.map((s, i) => {
          const x0 = x(idx(s.from)), x1 = x(idx(s.to) + 1), yy = y(s.price);
          return (
            <g key={s.from}>
              {/* Hit area bigger than the line, for the tooltip. */}
              <rect x={x0} y={PAD_T - 14} width={x1 - x0} height={H - PAD_T - PAD_B + 16} fill="transparent">
                <title>{`${range(s)} : ${fmt(s.price)} FCFA / ${unit}`}</title>
              </rect>
              {/* Each price once, where its step starts. */}
              <text x={Math.min(x0 + 2, W - 40)} y={yy - 5} className="fill-ink text-[10px] font-semibold tabular-nums">{fmt(s.price)}</text>
              {i > 0 && <circle cx={x0} cy={yy} r={2.5} className="fill-green-deep" />}
            </g>
          );
        })}
        <text x={PAD_X} y={H - 2} className="fill-muted text-[9px]">{monthLabel(first, lang)}</text>
        <text x={W - PAD_X} y={H - 2} textAnchor="end" className="fill-muted text-[9px]">{monthLabel(last, lang)}</text>
      </svg>
      <details className="mt-1 text-[12px] text-muted">
        <summary className="cursor-pointer select-none">{fr ? "Voir les chiffres" : "See the figures"}</summary>
        <table className="mt-1 w-full max-w-[420px] tabular-nums">
          <tbody>
            {[...steps].reverse().map((s) => (
              <tr key={s.from} className="border-t border-line">
                <td className="py-1 pr-2">{range(s)}</td>
                <td className="py-1 text-right font-semibold text-ink">{fmt(s.price)} FCFA</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
