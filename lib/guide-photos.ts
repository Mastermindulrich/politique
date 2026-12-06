/**
 * Real-looking photos for the guides' films (Ulrich, 2026-12-06: "the images of people making
 * video calls can be made extremely realistic"). He renders them from a brief, one prompt per
 * slot, and they live in public/guide/<id>.webp.
 *
 * Only the ids listed in READY have a file. Every other slot keeps its drawn version, so a slot
 * can be filled at any time by adding its file and its id here, nothing else.
 *
 * Every person in them is made up. Officials in the films (a mayor, a deputy) never get a photo,
 * so no face is ever tied to a political role.
 */
export type GuidePhotoId =
  | "ciel-abidjan"
  | "appel-awa"
  | "appel-moi"
  | "appel-moi-detouree"
  | "bureau-vide"
  | "groupe-yao"
  | "groupe-aya"
  | "groupe-moussa"
  | "groupe-koffi"
  | "groupe-mariam"
  | "groupe-serge"
  | "photo-lagune"
  | "fond-ecran"
  | "photo-marche"
  | "photo-nid-de-poule"
  | "photo-pont"
  | "photo-alloco"
  | "photo-plage";

const READY = new Set<GuidePhotoId>(["ciel-abidjan", "appel-awa", "appel-moi", "appel-moi-detouree", "bureau-vide", "groupe-aya", "groupe-moussa", "groupe-mariam", "groupe-koffi", "groupe-serge", "fond-ecran", "photo-lagune", "photo-marche", "photo-nid-de-poule", "photo-pont", "photo-alloco", "photo-plage", "groupe-yao"]);

const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

/**
 * People photos that also have the person cut out (public/guide/<id>-cut.webp): the films move
 * the person a little in front of their room, so a still reads as live video.
 */
const CUTS = new Set<GuidePhotoId>(["appel-awa", "groupe-yao", "groupe-aya", "groupe-moussa", "groupe-mariam", "groupe-koffi", "groupe-serge"]);

/**
 * People photos that also have a real video clip (public/guide/<id>.mp4): 5 s made by Ulrich in
 * Krea (Seedance) from the photo itself, looped seamlessly, about 100 to 450 KB each, as
 * <id>.mp4 (H.264) and <id>.webm (VP9). The photo
 * stays underneath, so a clip that can't play leaves the still picture.
 */
const CLIPS = new Set<GuidePhotoId>(["appel-moi", "appel-awa", "groupe-yao", "groupe-moussa", "groupe-aya"]);

/** The photo's video clip, or null. */
export function guideClip(id: GuidePhotoId): string | null {
  return READY.has(id) && CLIPS.has(id) ? `${base}/guide/${id}.mp4` : null;
}

/** The person cut out of a photo, or null. My own picture's cut-out is its own slot. */
export function guideCut(id: GuidePhotoId): string | null {
  if (id === "appel-moi") return guidePhoto("appel-moi-detouree");
  return READY.has(id) && CUTS.has(id) ? `${base}/guide/${id}-cut.webp` : null;
}

/** The photo's address, or null while the slot still uses its drawing. */
export function guidePhoto(id: GuidePhotoId): string | null {
  return READY.has(id) ? `${base}/guide/${id}.webp` : null;
}

/** The made-up people of the films and the photo each one appears in (head position in it). */
/** My own picture in the calls ("Vous"). */
export const ME_PHOTO: GuidePhotoId = "appel-moi";

export const CAST_PHOTO: Record<string, [GuidePhotoId, string]> = {
  "Awa Traoré": ["appel-awa", "52% 36%"],
  "Yao Kouassi": ["groupe-yao", "50% 34%"],
  "Aya Koné": ["groupe-aya", "50% 34%"],
  "Moussa Diabaté": ["groupe-moussa", "50% 34%"],
  Koffi: ["groupe-koffi", "50% 34%"],
  Mariam: ["groupe-mariam", "50% 34%"],
  Serge: ["groupe-serge", "50% 34%"],
};

/** A cast member's photo by full name or first name ("Aya" or "Aya Koné"); "" is me. [photo, head position, cut-out, video clip] */
export function castPhoto(name: string): [string, string, string | null, string | null] | null {
  if (!name) {
    const me = guidePhoto(ME_PHOTO);
    return me ? [me, "50% 36%", guideCut(ME_PHOTO), guideClip(ME_PHOTO)] : null;
  }
  const key = Object.keys(CAST_PHOTO).find((k) => k === name || k.split(" ")[0] === name || name.split(" ")[0] === k);
  if (!key) return null;
  const [id, pos] = CAST_PHOTO[key];
  const src = guidePhoto(id);
  return src ? [src, pos, guideCut(id), guideClip(id)] : null;
}
