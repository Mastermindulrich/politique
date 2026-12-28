/**
 * The shape of a screen while its content is on its way: the bar, then rows, cards or a text.
 * Every section has one (its loading.tsx), so a tap is answered at once wherever it leads. In the
 * apps the bar also carries the status-bar inset (globals.css): its height goes on the row inside.
 */
export function Outline({ look = "rows", back = true }: { look?: "rows" | "cards" | "text" | "posts"; back?: boolean }) {
  return (
    <div aria-busy="true" aria-live="polite" data-outline={look}>
      <span className="sr-only">…</span>
      <div className="bar sticky top-0 z-30 border-b">
        <div className="flex min-h-[54px] items-center gap-3 px-4 py-1.5">
          {back && <div className="skeleton h-9 w-9 flex-none !rounded-full" />}
          <div className="skeleton h-5 w-36" />
        </div>
      </div>
      <OutlineBody look={look} />
    </div>
  );
}

export function OutlineBody({ look }: { look: "rows" | "cards" | "text" | "posts" }) {
  if (look === "cards")
    return (
      <div aria-hidden="true" className="space-y-3 px-4 py-4">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="rounded-2xl border border-line p-4">
            <div className="skeleton h-4 w-[45%]" />
            <div className="skeleton mt-3 h-3.5 w-full" />
            <div className="skeleton mt-2 h-3.5 w-[70%]" />
          </div>
        ))}
      </div>
    );
  if (look === "text")
    return (
      <div aria-hidden="true" className="px-4 py-5">
        <div className="skeleton h-6 w-[70%]" />
        {[100, 94, 98, 62, 100, 88, 96, 40].map((w, i) => (
          <div key={i} className={`skeleton h-3.5 ${i % 4 === 0 ? "mt-6" : "mt-2.5"}`} style={{ width: `${w}%` }} />
        ))}
      </div>
    );
  return (
    <div aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="flex gap-3 border-b border-line px-4 py-4">
          <div className="skeleton h-10 w-10 flex-none !rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-3.5 w-40" />
            <div className="skeleton mt-3 h-3.5 w-full" />
            {look === "posts" && <div className="skeleton mt-2 h-3.5 w-[82%]" />}
          </div>
        </div>
      ))}
    </div>
  );
}
