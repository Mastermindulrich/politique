/**
 * Follow packs (0021_conversation_controls.sql), after Bluesky's starter packs: ready-made lists
 * to follow in one tap. The built-in ones are made from POLITIQUE's own data; members make theirs.
 */
export const BUILT_IN_PACKS = ["mes-elus", "gouvernement", "assemblee", "senat", "maires-abidjan", "regions", "medias"] as const;
export type BuiltInPack = (typeof BUILT_IN_PACKS)[number];

const W: Record<BuiltInPack, { fr: [string, string]; en: [string, string] }> = {
  "mes-elus": { fr: ["Mes élus", "Les élus de votre lieu de vote, du maire au président."], en: ["My officials", "The officials for where you vote, from your mayor to the President."] },
  gouvernement: { fr: ["Le Gouvernement", "Le Président, le Vice-Président, le Premier ministre et les ministres."], en: ["The Government", "The President, the Vice-President, the Prime Minister and the ministers."] },
  assemblee: { fr: ["L'Assemblée nationale", "Les députés et la présidence de l'Assemblée."], en: ["The National Assembly", "The MPs and the Assembly's leadership."] },
  senat: { fr: ["Le Sénat", "Les sénateurs et la présidence du Sénat."], en: ["The Senate", "The senators and the Senate's leadership."] },
  "maires-abidjan": { fr: ["Les maires d'Abidjan", "Les maires des communes du District d'Abidjan."], en: ["Abidjan's mayors", "The mayors of the communes of the District of Abidjan."] },
  regions: { fr: ["Les présidents de région", "Les présidents des conseils régionaux."], en: ["Regional presidents", "The presidents of the regional councils."] },
  medias: { fr: ["Les médias vérifiés", "Les journaux, radios et télévisions vérifiés."], en: ["Verified media", "Verified newspapers, radio and TV."] },
};

export function isBuiltInPack(key: string): key is BuiltInPack {
  return (BUILT_IN_PACKS as readonly string[]).includes(key);
}

export function packText(key: BuiltInPack, lang: "fr" | "en") {
  const [title, description] = W[key][lang];
  return { title, description };
}
