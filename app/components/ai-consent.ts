"use client";

import { useCallback } from "react";
import { useConfirm } from "./ui/sheet";

/**
 * Said yes once, on this device, before a text goes to another company's AI (Apple's guideline
 * 5.1.2(i) and Google's AI policy ask for a clear notice in the app, naming the company, and a yes:
 * the privacy page alone is not enough). Two uses: "Traduire" on a post, and writing to @politique.
 */
const KEY = "pq-ai-ok";
const TEXT = {
  translate: {
    fr: { title: "Traduire avec une IA ?", body: "Le texte de la publication est envoyé à Claude, l'IA de la société Anthropic, qui renvoie la traduction. Ni votre nom ni votre compte ne sont transmis. Cette question n'est posée qu'une fois.", confirm: "Traduire", cancel: "Annuler" },
    en: { title: "Translate with AI?", body: "The post's text is sent to Claude, the AI made by the company Anthropic, which sends back the translation. Neither your name nor your account is shared. You are only asked once.", confirm: "Translate", cancel: "Cancel" },
  },
  assistant: {
    fr: { title: "Demander à @politique ?", body: "@politique est une IA. Votre publication et la discussion autour sont envoyées à Claude, l'IA de la société Anthropic, qui prépare la réponse publiée sous la vôtre. Cette question n'est posée qu'une fois.", confirm: "Publier", cancel: "Annuler" },
    en: { title: "Ask @politique?", body: "@politique is an AI. Your post and the discussion around it are sent to Claude, the AI made by the company Anthropic, which prepares the answer posted under yours. You are only asked once.", confirm: "Post", cancel: "Cancel" },
  },
} as const;

type Use = keyof typeof TEXT;

export function useAiConsent(lang: "fr" | "en") {
  const ask = useConfirm();
  return useCallback(async (use: Use) => {
    try {
      if (localStorage.getItem(`${KEY}-${use}`)) return true;
    } catch {
      /* storage closed: asked each time */
    }
    const yes = await ask(TEXT[use][lang]);
    if (yes) try { localStorage.setItem(`${KEY}-${use}`, "1"); } catch { /* asked again next time */ }
    return yes;
  }, [ask, lang]);
}
