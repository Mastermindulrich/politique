/** Notifications load as a list of short rows; the placeholder follows the same rhythm. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Chargement…</span>
      <div className="bar sticky top-0 z-30 border-b">
        <div className="flex min-h-[54px] items-center px-4 py-1.5">
          <div className="skeleton h-5 w-32" />
        </div>
      </div>
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <div key={i} aria-hidden="true" className="flex gap-3 border-b border-line px-4 py-3.5">
          <div className="skeleton h-9 w-9 flex-none !rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-3.5 w-[60%]" />
            <div className="skeleton mt-2 h-3.5 w-[40%]" />
          </div>
        </div>
      ))}
    </div>
  );
}
