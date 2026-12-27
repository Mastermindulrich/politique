// Which screens the phone may show from an older copy (lib/fresh-screens.ts), and how old is old.

/** Screens that may be shown from an old copy: they are read, not filled in, and all refresh. */
const LONG = [
  /^\/(accueil|explorer|ma-commune|messages|notifications|decouvertes|elus|demarches|bibliotheque|direct|signets|listes|barometre|idees|notes)$/,
  /^\/(u|p|t|elus|decouvertes|bibliotheque|interpellations)\/[^/]+$/,
  /^\/listes\/(?!nouvelle$)[^/]+$/,
  /^\/messages\/(?!nouveau$)[^/]+$/,
  /^\/ma-commune\/(pharmacies|prix|numeros|alertes)$/,
  /^\/demarches\/(?!rappels$)[^/]+$/,
  /^\/demarches\/emplois\/(?!publier$|mon-espace$)[^/]+$/,
];
export const longMemory = (path: string): boolean => LONG.some((r) => r.test(path));

/** A copy older than this is asked again once its screen is shown. */
const OLD = 15_000;
/** Lists where a line can change while you are one screen further: asked again every time. */
const LIVELY = /^\/(messages|notifications)$/;
export const oldAfter = (path: string): number => (LIVELY.test(path) ? 1_000 : OLD);
