/** The join and sign-in screens have their own shape: a title, a short form, two buttons. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-5">
      <span className="sr-only">Chargement…</span>
      <div className="skeleton h-7 w-56" />
      <div className="skeleton h-4 w-full" />
      <div className="skeleton h-4 w-[70%]" />
      <div className="skeleton mt-6 h-12 w-full !rounded-2xl" />
      <div className="skeleton h-12 w-full !rounded-full" />
      <div className="skeleton h-12 w-full !rounded-full" />
    </div>
  );
}
