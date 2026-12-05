/** Who can reply to a conversation (0021_conversation_controls.sql), after Bluesky's thread gates. */
export const REPLY_POLICIES = ["everyone", "following", "mentioned", "nobody"] as const;
export type ReplyPolicy = (typeof REPLY_POLICIES)[number];

const W = {
  fr: {
    composer: { everyone: "Tout le monde peut répondre", following: "Les comptes que vous suivez", mentioned: "Seuls les comptes mentionnés", nobody: "Personne ne peut répondre" },
    menu: { everyone: "Tout le monde", following: "Comptes que je suis", mentioned: "Comptes mentionnés", nobody: "Personne" },
    note: { everyone: "", following: "Seuls les comptes suivis par l'auteur peuvent répondre", mentioned: "Seuls les comptes mentionnés peuvent répondre", nobody: "Les réponses sont fermées" },
  },
  en: {
    composer: { everyone: "Everyone can reply", following: "Accounts you follow", mentioned: "Only accounts you mention", nobody: "Nobody can reply" },
    menu: { everyone: "Everyone", following: "Accounts I follow", mentioned: "Accounts mentioned", nobody: "Nobody" },
    note: { everyone: "", following: "Only accounts the author follows can reply", mentioned: "Only mentioned accounts can reply", nobody: "Replies are closed" },
  },
};

export function replyPolicyLabel(p: ReplyPolicy, lang: "fr" | "en", where: "composer" | "menu" | "note") {
  return W[lang][where][p];
}
