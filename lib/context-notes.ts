import type { NoteKind } from "@/lib/types";

/** Words for the Notes de contexte, after X's Community Notes. */
export const NOTE_TEXT = {
  fr: {
    shownTitle: "Des lecteurs ont ajouté du contexte",
    shownWhy: "Notée utile par des lecteurs aux avis habituellement différents",
    rateLink: "Évaluer cette note",
    section: "Notes de contexte",
    propose: "Proposer une note",
    toRate: "Notes à évaluer",
    mine: "Mes notes",
    helpfulQ: "Cette note est-elle utile ?",
    yes: "Oui",
    some: "Un peu",
    no: "Non",
    thanks: "Merci, votre avis compte dans le calcul.",
    withdraw: "Retirer ma note",
    status: { en_attente: "En attente d'évaluations", utile: "Affichée sous la publication", pas_utile: "Pas retenue" },
    kind: { trompeur: "Trompeur", manque_contexte: "Il manque du contexte", pas_trompeur: "Pas trompeur" } as Record<NoteKind, string>,
    kindQ: "Cette publication est…",
    textLabel: "Ce que les lecteurs doivent savoir",
    textHint: "Restez factuel, neutre et compréhensible par tous. Pas d'opinion, pas d'attaque.",
    sourceLabel: "Lien vers une source fiable",
    send: "Envoyer la note",
    sent: "Note envoyée. Elle sera affichée si des lecteurs aux avis différents la jugent utile.",
    anonymous: "Les notes sont anonymes : personne ne voit qui les écrit ni qui les évalue.",
    empty: "Aucune note pour l'instant.",
    emptyQueue: "Rien à évaluer pour le moment. Revenez plus tard.",
    how: "Comment ça marche",
    howBody:
      "N'importe quel membre peut proposer une note avec une source. D'autres membres l'évaluent. Une note n'est affichée que si des personnes qui sont souvent en désaccord la trouvent toutes utiles : un camp seul ne peut pas l'imposer. C'est la méthode ouverte des Community Notes de X.",
    ratings: (n: number) => `${n} évaluation${n > 1 ? "s" : ""}`,
    hub: "Aidez à vérifier les publications",
  },
  en: {
    shownTitle: "Readers added context",
    shownWhy: "Rated helpful by readers who usually disagree",
    rateLink: "Rate this note",
    section: "Context notes",
    propose: "Propose a note",
    toRate: "Notes to rate",
    mine: "My notes",
    helpfulQ: "Is this note helpful?",
    yes: "Yes",
    some: "Somewhat",
    no: "No",
    thanks: "Thanks, your rating counts.",
    withdraw: "Withdraw my note",
    status: { en_attente: "Needs more ratings", utile: "Shown under the post", pas_utile: "Not shown" },
    kind: { trompeur: "Misleading", manque_contexte: "Missing context", pas_trompeur: "Not misleading" } as Record<NoteKind, string>,
    kindQ: "This post is…",
    textLabel: "What readers should know",
    textHint: "Stay factual, neutral and clear to everyone. No opinions, no attacks.",
    sourceLabel: "Link to a reliable source",
    send: "Send note",
    sent: "Note sent. It will be shown if readers with different views find it helpful.",
    anonymous: "Notes are anonymous: nobody sees who writes or rates them.",
    empty: "No notes yet.",
    emptyQueue: "Nothing to rate right now. Come back later.",
    how: "How it works",
    howBody:
      "Any member can propose a note with a source. Other members rate it. A note is shown only when people who often disagree all find it helpful, so one side alone cannot push it. This is the open method of X's Community Notes.",
    ratings: (n: number) => `${n} rating${n > 1 ? "s" : ""}`,
    hub: "Help check posts",
  },
};

export const sourceHost = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
