/*
 * The post action icons, style "Verre" (chosen by Ulrich on 2026-12-06): each icon is a crisp
 * line over a tinted, see-through body, like the app's Liquid Glass panels. Switched on, the body
 * fills with the colour and a small white reflection appears. Drawn on a 24 grid, 1.6 stroke.
 * Sources and the other options shown: /mnt/project-files/post-icons/sets.js (project files).
 */
type P = { className?: string; on?: boolean };

const svg = (p: P, children: React.ReactNode) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className={p.className ?? "h-[19px] w-[19px]"}>
    {children}
  </svg>
);

const BUBBLE = "M12 4a8 8 0 0 0-6.9 12l-1 3.4c-.2.6.4 1.1 1 .9l3.3-1A8 8 0 1 0 12 4z";
const HEART = "M12 19.8c-.2 0-.4-.1-.6-.2C7.7 16.9 4 13.8 4 9.6 4 7 6 5 8.5 5c1.5 0 2.8.7 3.5 1.9C12.7 5.7 14 5 15.5 5 18 5 20 7 20 9.6c0 4.2-3.7 7.3-7.4 10-.2.1-.4.2-.6.2z";
const QUOTES = "M8 14.6c1.6-.4 2.4-1.5 2.4-3.4V9.4H7.8v2.4h2.6M13.6 14.6c1.6-.4 2.4-1.5 2.4-3.4V9.4h-2.6v2.4H16";
const LOOP = ["M5 12.5V11a4.5 4.5 0 0 1 4.5-4.5h9", "m16 4 2.5 2.5L16 9", "M19 11.5V13a4.5 4.5 0 0 1-4.5 4.5h-9", "M8 20l-2.5-2.5L8 15"];

export const PostIcon = {
  reply: (p: P) =>
    svg(p, p.on ? (
      <><path d={BUBBLE} fill="currentColor" /><path d="M8 8.3a5 5 0 0 1 3-1.6" stroke="#fff" strokeOpacity={0.7} /></>
    ) : (
      <path d={BUBBLE} fill="currentColor" fillOpacity={0.16} />
    )),
  repost: (p: P) =>
    svg(p, <>
      <rect x="4" y="6.5" width="16" height="11" rx="5.5" fill="currentColor" fillOpacity={p.on ? 0.3 : 0.14} stroke="none" />
      {LOOP.map((d) => <path key={d} d={d} strokeWidth={p.on ? 2.1 : undefined} />)}
    </>),
  quote: (p: P) =>
    svg(p, p.on ? (
      <><rect x="3.5" y="4" width="17" height="16" rx="5" fill="currentColor" /><path d={QUOTES} stroke="#fff" /></>
    ) : (
      <><rect x="3.5" y="4" width="17" height="16" rx="5" fill="currentColor" fillOpacity={0.14} /><path d={QUOTES} /></>
    )),
  like: (p: P) =>
    svg(p, p.on ? (
      <><path d={HEART} fill="currentColor" /><path d="M7 8.8a2 2 0 0 1 1.6-1.6" stroke="#fff" strokeOpacity={0.75} /></>
    ) : (
      <path d={HEART} fill="currentColor" fillOpacity={0.16} />
    )),
  views: (p: P) =>
    svg(p, <>
      <path d="M2.8 12c1.9-3.6 5.2-6 9.2-6s7.3 2.4 9.2 6c-1.9 3.6-5.2 6-9.2 6s-7.3-2.4-9.2-6z" fill="currentColor" fillOpacity={0.14} />
      <circle cx="12" cy="12" r="3.2" fill="currentColor" fillOpacity={0.9} stroke="none" />
      <circle cx="13.1" cy="10.9" r=".9" fill="#fff" fillOpacity={0.8} stroke="none" />
    </>),
  share: (p: P) =>
    svg(p, <>
      <rect x="4.5" y="10" width="15" height="10.5" rx="3.5" fill="currentColor" fillOpacity={0.14} stroke="none" />
      <path d="M12 14.5V3.8" />
      <path d="m8.2 7.4 3.8-3.6 3.8 3.6" />
      <path d="M8.5 10H8a3.5 3.5 0 0 0-3.5 3.5V17A3.5 3.5 0 0 0 8 20.5h8a3.5 3.5 0 0 0 3.5-3.5v-3.5A3.5 3.5 0 0 0 16 10h-.5" />
    </>),
};

/* A heart switched on: an orange ring opens and eight sparks, orange and green, fly out. */
export function LikeBurst() {
  return (
    <span aria-hidden="true" className="like-burst">
      <span className="like-ring" />
      {Array.from({ length: 8 }, (_, i) => (
        <span key={i} className="like-spark" style={{ "--a": `${i * 45 + 22}deg`, background: i % 2 ? "#0A7A4A" : "#F07C00" } as React.CSSProperties} />
      ))}
    </span>
  );
}

