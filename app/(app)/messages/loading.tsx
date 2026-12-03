/** Shown while the conversations are fetched: the same shape as the list itself, so nothing moves. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Chargement…</span>
      <div className="bar sticky top-0 z-30 border-b">
        <div className="flex min-h-[54px] items-center px-4 py-1.5">
          <div className="skeleton h-5 w-28" />
        </div>
      </div>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <div key={i} aria-hidden="true" className="flex items-center gap-3 px-4 py-3">
          <div className="skeleton h-[52px] w-[52px] flex-none !rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-3.5 w-36" />
            <div className="skeleton mt-2.5 h-3.5 w-[70%]" />
          </div>
        </div>
      ))}
    </div>
  );
}
