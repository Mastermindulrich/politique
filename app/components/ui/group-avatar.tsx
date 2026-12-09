import { Avatar } from "./avatar";

type Person = { avatar_url: string | null; display_name: string };

/**
 * One avatar for a person; for a group, its photo when it has one, otherwise two overlapping
 * avatars of its members, or a group outline when nobody else is left in it. A conversation with
 * nobody else (the other account was deleted) shows an empty silhouette, never a "?".
 */
export function GroupAvatar({ people, size = 48, photo, group = false }: { people: Person[]; size?: number; photo?: string | null; group?: boolean }) {
  if (photo) return <Avatar src={photo} name="" size={size} />;
  if (people.length === 0) {
    return (
      <span aria-hidden="true" className="flex flex-none items-center justify-center rounded-full bg-paper text-muted" style={{ width: size, height: size }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" style={{ width: size * 0.5, height: size * 0.5 }}>
          {group ? (
            <>
              <circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
              <circle cx="16.5" cy="9" r="2.6" /><path d="M15.5 14.2c2.6-.3 4.6 1.3 5.1 4.3" />
            </>
          ) : (
            <><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6" /></>
          )}
        </svg>
      </span>
    );
  }
  if (people.length < 2) return <Avatar src={people[0].avatar_url} name={people[0].display_name} size={size} />;
  const small = Math.round(size * 0.68);
  return (
    <span className="relative block flex-none" style={{ width: size, height: size }}>
      <Avatar src={people[0].avatar_url} name={people[0].display_name} size={small} className="absolute left-0 top-0" />
      <Avatar src={people[1].avatar_url} name={people[1].display_name} size={small} className="absolute bottom-0 right-0 ring-2 ring-bg" />
    </span>
  );
}
