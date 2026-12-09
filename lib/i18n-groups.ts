/**
 * Group chats (migration 0032): the group's info page, its members and admins, its settings, the
 * lines that say what happened in a group ("Awa added Yao"), mentions and message info.
 * Kept in its own file like lib/i18n-social.ts.
 */
import type { Lang } from "@/lib/content";

const fr = {
  info: "Infos du groupe", group: "Groupe", members: (n: number) => `${n} membre${n > 1 ? "s" : ""}`, you: "Vous",
  addDescription: "Ajouter une description", description: "Description", name: "Nom du groupe", namePlaceholder: "Nom du groupe",
  descriptionPlaceholder: "De quoi parle ce groupe ?", save: "Enregistrer", cancel: "Annuler",
  photo: "Photo du groupe", changePhoto: "Changer la photo", addPhoto: "Ajouter une photo", removePhoto: "Retirer la photo",
  created: (who: string, when: string) => `Créé par ${who}, le ${when}`,
  audio: "Audio", video: "Vidéo", search: "Rechercher",
  notifications: "Notifications", muteFor: "Couper les notifications", mute8h: "8 heures", muteWeek: "1 semaine", muteAlways: "Toujours", unmute: "Réactiver",
  mutedUntil: (when: string) => `Coupées jusqu'au ${when}`, mutedAlways: "Coupées", on: "Activées",
  muteHint: "Vous serez quand même averti quand quelqu'un vous mentionne.",
  media: "Photos et fichiers", noMedia: "Les photos et les fichiers partagés ici apparaîtront ici.",
  settings: "Réglages du groupe", settingsHint: "Seuls les admins peuvent changer ces réglages.",
  editInfo: "Modifier les infos du groupe", editInfoHint: "Nom, photo et description.",
  sendMessages: "Envoyer des messages", addMembers: "Ajouter des membres",
  everyone: "Tous les membres", adminsOnly: "Admins seulement",
  addMember: "Ajouter des membres", admin: "Admin", creator: "Créateur",
  message: (n: string) => `Écrire à ${n}`, viewProfile: "Voir le profil", makeAdmin: "Nommer admin du groupe", dismissAdmin: "Retirer des admins", remove: (n: string) => `Retirer ${n}`,
  removeConfirm: (n: string) => `Retirer ${n} du groupe ?`, removeHint: "Cette personne gardera ce qui a été écrit jusqu'ici, mais ne verra plus les nouveaux messages.",
  leave: "Quitter le groupe", leaveConfirm: "Quitter ce groupe ?", leaveHint: "Vous gardez ce qui a été écrit jusqu'ici, sans voir les nouveaux messages. Si vous êtes le seul admin, le membre le plus ancien le devient.",
  leaveLast: "Vous êtes le dernier membre. Vous gardez ce qui a été écrit jusqu'ici.",
  notMember: "Vous ne pouvez plus envoyer de messages à ce groupe, car vous n'en faites plus partie.",
  notMemberShort: "Vous ne faites plus partie de ce groupe",
  forget: "Supprimer le groupe", forgetConfirm: "Supprimer ce groupe ?", forgetHint: "Le groupe et ses messages disparaîtront de votre liste. C'est définitif.",
  onlyAdminsSend: "Seuls les admins peuvent envoyer des messages.",
  add: (n: number) => `Ajouter (${n})`, addTitle: "Ajouter des membres", already: "Déjà dans le groupe", full: "Un groupe compte 50 membres au maximum.",
  deletedAccount: "Compte supprimé", deletedHint: "Ce compte a été supprimé. Ses messages ont disparu avec lui.",
  messageInfo: "Infos du message", readBy: "Lu par", deliveredTo: "Distribué à", waiting: "Pas encore reçu", noReceipts: "Les accusés de lecture sont désactivés dans vos réglages : vous ne voyez pas qui a lu.",
  mentionHint: "Mentionner", mentioned: "vous a mentionné",
  errors: {
    admins_only: "Seuls les admins du groupe peuvent faire cela.",
    creator: "La personne qui a créé le groupe ne peut pas en être retirée.",
    group_full: "Un groupe compte 50 membres au maximum.",
  } as Record<string, string>,
};

const en: typeof fr = {
  info: "Group info", group: "Group", members: (n: number) => `${n} member${n > 1 ? "s" : ""}`, you: "You",
  addDescription: "Add a description", description: "Description", name: "Group name", namePlaceholder: "Group name",
  descriptionPlaceholder: "What is this group about?", save: "Save", cancel: "Cancel",
  photo: "Group photo", changePhoto: "Change photo", addPhoto: "Add a photo", removePhoto: "Remove photo",
  created: (who: string, when: string) => `Created by ${who}, on ${when}`,
  audio: "Audio", video: "Video", search: "Search",
  notifications: "Notifications", muteFor: "Mute notifications", mute8h: "8 hours", muteWeek: "1 week", muteAlways: "Always", unmute: "Unmute",
  mutedUntil: (when: string) => `Muted until ${when}`, mutedAlways: "Muted", on: "On",
  muteHint: "You are still told when someone mentions you.",
  media: "Photos and files", noMedia: "Photos and files shared here will show up here.",
  settings: "Group settings", settingsHint: "Only admins can change these settings.",
  editInfo: "Edit group info", editInfoHint: "Name, photo and description.",
  sendMessages: "Send messages", addMembers: "Add members",
  everyone: "All members", adminsOnly: "Only admins",
  addMember: "Add members", admin: "Admin", creator: "Creator",
  message: (n: string) => `Message ${n}`, viewProfile: "View profile", makeAdmin: "Make group admin", dismissAdmin: "Dismiss as admin", remove: (n: string) => `Remove ${n}`,
  removeConfirm: (n: string) => `Remove ${n} from the group?`, removeHint: "They keep what was written so far, but won't see new messages.",
  leave: "Leave group", leaveConfirm: "Leave this group?", leaveHint: "You keep what was written so far, without seeing new messages. If you are the only admin, the longest-standing member becomes admin.",
  leaveLast: "You are the last member. You keep what was written so far.",
  notMember: "You can't send messages to this group because you're no longer a member.",
  notMemberShort: "You're no longer a member of this group",
  forget: "Delete group", forgetConfirm: "Delete this group?", forgetHint: "The group and its messages will leave your list. This can't be undone.",
  onlyAdminsSend: "Only admins can send messages.",
  add: (n: number) => `Add (${n})`, addTitle: "Add members", already: "Already in the group", full: "A group has 50 members at most.",
  deletedAccount: "Deleted account", deletedHint: "This account was deleted. Its messages went with it.",
  messageInfo: "Message info", readBy: "Read by", deliveredTo: "Delivered to", waiting: "Not received yet", noReceipts: "Read receipts are off in your settings, so you don't see who has read.",
  mentionHint: "Mention", mentioned: "mentioned you",
  errors: {
    admins_only: "Only the group's admins can do that.",
    creator: "The person who created the group can't be removed from it.",
    group_full: "A group has 50 members at most.",
  },
};

export const groupWords = (lang: Lang) => (lang === "en" ? en : fr);

/** What a system line carries (messages.meta, migration 0032). */
export type GroupEvent = { e: string; u?: string[]; n?: string[]; v?: string | null };

const list = (names: string[], lang: Lang) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} ${lang === "en" ? "and" : "et"} ${names[names.length - 1]}`;

/**
 * One line of a group's history, as the viewer reads it: "Awa added Yao", "You left". `actor` is
 * the sender's name, or null when the viewer did it; `me` is the viewer's id, so "added you" reads
 * right, and `senderId` tells stepping down from being dismissed.
 */
export function eventText(ev: GroupEvent | null | undefined, actor: string | null, lang: Lang, me?: string, senderId?: string): string {
  if (!ev) return "";
  const fr = lang !== "en";
  const who = actor ?? (fr ? "Vous" : "You");
  const you = actor === null;
  const names = (ev.u ?? []).map((id, i) => (id === me ? (fr ? "vous" : "you") : ev.n?.[i] ?? (fr ? "quelqu'un" : "someone")));
  const v = ev.v ?? "";
  switch (ev.e) {
    case "created":
      return fr ? `${who} ${you ? "avez" : "a"} créé le groupe${v ? ` « ${v} »` : ""}` : `${who} created the group${v ? ` "${v}"` : ""}`;
    case "added":
      if (fr && !you && names.length === 1 && names[0] === "vous") return `${who} vous a ajouté`;
      return fr ? `${who} ${you ? "avez" : "a"} ajouté ${list(names, lang)}` : `${who} added ${list(names, lang)}`;
    case "removed":
      if (fr && !you && names.length === 1 && names[0] === "vous") return `${who} vous a retiré`;
      return fr ? `${who} ${you ? "avez" : "a"} retiré ${list(names, lang)}` : `${who} removed ${list(names, lang)}`;
    case "left":
      return fr ? `${who} ${you ? "avez" : "a"} quitté le groupe` : `${who} left`;
    case "admin":
      return names[0] === (fr ? "vous" : "you")
        ? fr ? `${who} vous a nommé admin` : `${who} made you an admin`
        : fr ? `${who} ${you ? "avez" : "a"} nommé ${names[0]} admin` : `${who} made ${names[0]} an admin`;
    case "unadmin":
      return senderId && ev.u?.[0] === senderId
        ? fr ? `${who} ${you ? "n'êtes" : "n'est"} plus admin` : `${who} ${you ? "are" : "is"} no longer an admin`
        : fr ? `${who} ${you ? "avez" : "a"} retiré ${names[0]} des admins` : `${who} dismissed ${names[0]} as admin`;
    case "title":
      return v
        ? fr ? `${who} ${you ? "avez" : "a"} renommé le groupe « ${v} »` : `${who} renamed the group "${v}"`
        : fr ? `${who} ${you ? "avez" : "a"} retiré le nom du groupe` : `${who} removed the group name`;
    case "description":
      return v
        ? fr ? `${who} ${you ? "avez" : "a"} modifié la description du groupe` : `${who} changed the group description`
        : fr ? `${who} ${you ? "avez" : "a"} retiré la description du groupe` : `${who} removed the group description`;
    case "photo":
      return fr ? `${who} ${you ? "avez" : "a"} changé la photo du groupe` : `${who} changed the group photo`;
    case "photo_removed":
      return fr ? `${who} ${you ? "avez" : "a"} retiré la photo du groupe` : `${who} removed the group photo`;
    case "send_admins":
      return fr ? `${who} ${you ? "avez" : "a"} réservé l'envoi de messages aux admins` : `${who} changed this group so only admins can send messages`;
    case "send_all":
      return fr ? `${who} ${you ? "avez" : "a"} permis à tous les membres d'écrire` : `${who} changed this group so all members can send messages`;
    case "info_admins":
      return fr ? `${who} ${you ? "avez" : "a"} réservé la modification des infos aux admins` : `${who} changed this group so only admins can edit its info`;
    case "info_all":
      return fr ? `${who} ${you ? "avez" : "a"} permis à tous les membres de modifier les infos` : `${who} changed this group so all members can edit its info`;
    default:
      return "";
  }
}

/**
 * Who did it, for eventText: null for the viewer, the member's name, or for someone no longer in
 * the group the name the line kept ("left" keeps it) or "a former member".
 */
export function eventActor(ev: GroupEvent | null | undefined, senderId: string, viewerId: string, nameOf: (id: string) => string | undefined, lang: Lang): string | null {
  if (senderId === viewerId) return null;
  return nameOf(senderId) ?? (ev?.e === "left" ? ev.n?.[0] : undefined) ?? (lang === "en" ? "A former member" : "Un ancien membre");
}

/** The @handles of these people that a text mentions, as ids (sent with the message). */
export function mentionedIds(text: string, people: { id: string; handle: string }[]): string[] {
  const found = new Set((text.match(/@([A-Za-z0-9_]{2,30})/g) ?? []).map((m) => m.slice(1).toLowerCase()));
  return people.filter((p) => found.has(p.handle.toLowerCase())).map((p) => p.id);
}
