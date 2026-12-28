import { KnownChatHead } from "@/app/components/shell/known-screens";

/**
 * The conversation's own shape while it loads: who it is with (known from the list), a few bubbles, the message box. The tab bar
 * leaves at once, as it does for the conversation itself (lib/bar-cover.ts): on a slow network it
 * used to sit over the message box until the conversation arrived.
 */
export default function Loading() {
  return (
    <div data-covers-bar aria-busy="true" aria-live="polite" className="flex h-[100dvh] flex-col">
      <span className="sr-only">Chargement…</span>
      <KnownChatHead />
      <div className="flex-1 space-y-3 overflow-hidden px-4 py-4">
        {[72, 55, 38, 64, 46].map((w, i) => (
          <div key={i} aria-hidden="true" className={i % 2 ? "flex justify-end" : "flex"}>
            <div className="skeleton h-10 !rounded-3xl" style={{ width: `${w}%` }} />
          </div>
        ))}
      </div>
      <div className="flex-none px-3 pb-6 pt-2">
        <div className="skeleton h-11 w-full !rounded-full" />
      </div>
    </div>
  );
}
