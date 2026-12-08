/**
 * The two guides (Ulrich, 2026-12-06):
 *
 * - "Quoi de neuf": full-screen stories in the app after it updates to a build with new features
 *   (the widget's pages, the new calls...). Each release gets its own key, so the next release
 *   only has to change WHATS_NEW and the slides in whats-new.tsx.
 * - The guided tour: a walk across the whole app, for every account, old or new. It moves from
 *   screen to screen by itself, lights up what it explains and plays a short film of each action.
 *
 * Each one opens by itself on the first three openings (AUTO_OPENINGS), until the member reaches
 * its end or says "Ne plus afficher"; "Passer" only closes it for this opening. Never two in the
 * same opening, never before the app's first-launch setup screen (app-setup.tsx) is done, and both
 * can be opened again from Paramètres > Aide et informations.
 *
 * Everything is remembered on the device (localStorage): no table, no migration. A member with
 * two devices is offered the tour on each.
 */

/** This release's stories. Bump `id` (and the slides in whats-new.tsx) for the next one. */
export const WHATS_NEW = {
  id: "2026-12-launch",
  /**
   * The first iPhone/Android build that carries everything the stories show (the widget's arrows
   * came with build 59). Older builds would advertise what they cannot do, so they wait.
   */
  minBuild: 59,
};

export const WHATS_NEW_KEY = `guide-whats-new:${WHATS_NEW.id}`;
/**
 * v2 (2026-12-06, Ulrich): the tour gained lives, tab swipes and the new home bar, so it is offered
 * again to every account, with the same rules (three openings, "Ne plus afficher" stops it).
 *
 * v3 (2026-12-08, Ulrich): the tour gained the jobs step (Emplois et concours), so it is offered
 * again to every account with the counts reset: three openings again, even for members who
 * finished it or picked "Ne plus afficher" on v2.
 */
export const TOUR_KEY = "guide-tour-v3";
/** How many openings of the app offer a guide by itself before it stops asking. */
export const AUTO_OPENINGS = 3;
/** Back in the app after this long counts as a new opening, even if iOS kept the app alive. */
export const NEW_OPENING_AFTER = 30 * 60_000;

export const OPEN_WHATS_NEW = "politique:whats-new";
export const OPEN_TOUR = "politique:tour";
/** Sent by the first-launch setup screen when it closes. */
export const SETUP_DONE = "politique:setup-done";
/** The setup screen's own key (app-setup.tsx): absent on an install that has not been set up yet. */
export const SETUP_KEY = "app-setup-v1";

export function openWhatsNew() {
  window.dispatchEvent(new Event(OPEN_WHATS_NEW));
}

export function openTour() {
  window.dispatchEvent(new Event(OPEN_TOUR));
}

/** end: went through it. never: "Ne plus afficher". fresh: a new install, which gets the tour instead. */
export type GuideEnd = "end" | "never" | "fresh";
type State = { shown: number; done?: GuideEnd; at?: number };

function read(key: string): State | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { shown: 0 };
    const s = JSON.parse(raw) as State;
    return { shown: Number(s.shown) || 0, done: s.done, at: s.at };
  } catch {
    // No storage (private mode, blocked): nothing could be remembered, so nothing opens by itself.
    return null;
  }
}

function write(key: string, s: State) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...s, at: Date.now() }));
  } catch {}
}

/** Should this guide still open by itself? */
export function guideDue(key: string): boolean {
  const s = read(key);
  return Boolean(s && !s.done && s.shown < AUTO_OPENINGS);
}

/** Nothing recorded yet for this guide on this device. */
export function guideUntouched(key: string): boolean {
  const s = read(key);
  return Boolean(s && !s.done && s.shown === 0);
}

/** One more automatic opening used. */
export function guideShown(key: string): number {
  const s = read(key);
  if (!s) return AUTO_OPENINGS;
  write(key, { ...s, shown: s.shown + 1 });
  return s.shown + 1;
}

export function guideDone(key: string, how: GuideEnd) {
  const s = read(key);
  if (s) write(key, { ...s, done: how });
}

const SESSION = "guide-opening";

/** One guide at most opens by itself per opening of the app. */
export function openingUsed(): boolean {
  try {
    return Boolean(sessionStorage.getItem(SESSION));
  } catch {
    return true;
  }
}

export function takeOpening() {
  try {
    sessionStorage.setItem(SESSION, String(Date.now()));
  } catch {}
}

export function newOpening() {
  try {
    sessionStorage.removeItem(SESSION);
  } catch {}
}

/**
 * The review account (Apple, Google Play) gets both guides again on each of its next sign-ins, up
 * to REVIEW_REPLAYS, until the reviewer picks "Ne plus afficher". The server marks each of its
 * sign-ins with the cookie guide-review (lib/auth-actions.ts).
 */
export const REVIEW_REPLAYS = 4;
const REVIEW_LEFT = "guide-review-left";

/** True when this page load follows a review sign-in and the guides were put back. */
export function replayForReviewer(): boolean {
  try {
    if (!/(?:^|; )guide-review=1(?:;|$)/.test(document.cookie)) return false;
    document.cookie = "guide-review=; path=/; max-age=0; samesite=lax";
    const tour = read(TOUR_KEY);
    if (!tour || tour.done === "never") return false;
    const left = Number(localStorage.getItem(REVIEW_LEFT) ?? REVIEW_REPLAYS);
    if (!(left > 0)) return false;
    localStorage.setItem(REVIEW_LEFT, String(left - 1));
    write(TOUR_KEY, { shown: 0 });
    const news = read(WHATS_NEW_KEY);
    if (news && news.done !== "never") write(WHATS_NEW_KEY, { shown: 0 });
    newOpening();
    return true;
  } catch {
    return false;
  }
}

/**
 * Where the tour is, for this tab only (sessionStorage), so a page that reloads in the middle of
 * it does not end it. That happens: when the site is updated while a member is touring, the next
 * change of screen comes back from the new version and Next.js loads the whole page again (the
 * old screens' code is gone). The tour then opens again by itself at the same step. Kept for
 * TOUR_RESUME_FOR, and cleared as soon as the tour closes in any way.
 */
const TOUR_RESUME = "guide-tour-resume";
export const TOUR_RESUME_FOR = 15 * 60_000;
export type TourResume = { at: number; auto: boolean; t: number };

export function saveTourPlace(at: number, auto: boolean) {
  try {
    sessionStorage.setItem(TOUR_RESUME, JSON.stringify({ at, auto, t: Date.now() } satisfies TourResume));
  } catch {}
}

export function clearTourPlace() {
  try {
    sessionStorage.removeItem(TOUR_RESUME);
  } catch {}
}

/** The step a tour that was cut short by a page reload was on, if it was recent. */
export function tourPlace(): TourResume | null {
  try {
    const raw = sessionStorage.getItem(TOUR_RESUME);
    if (!raw) return null;
    const s = JSON.parse(raw) as TourResume;
    if (!Number.isInteger(s.at) || s.at < 0 || !(Date.now() - s.t < TOUR_RESUME_FOR)) {
      sessionStorage.removeItem(TOUR_RESUME);
      return null;
    }
    return { at: s.at, auto: Boolean(s.auto), t: s.t };
  } catch {
    return null;
  }
}
