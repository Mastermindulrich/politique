"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Composer } from "@/app/components/composer";
import { SendToChatSheet } from "@/app/components/share/send-to-chat";
import { I } from "@/app/components/ui/icons";

/** The two ways on from /partager: a private message in chats, or a post. */
export function ShareInto({ lang, title, body }: { lang: "fr" | "en"; title: string; body: string }) {
  const fr = lang === "fr";
  const router = useRouter();
  const [toChat, setToChat] = useState(Boolean(body));
  const [posting, setPosting] = useState(false);
  if (!body) {
    return <p className="px-5 py-8 text-[15px] text-muted">{fr ? "Rien à partager : ouvrez cette page depuis le bouton Partager d'une autre app." : "Nothing to share: open this page from another app's Share button."}</p>;
  }
  return (
    <div className="px-4 py-4">
      <div className="card px-4 py-3">
        {title && <p className="truncate text-[15px] font-semibold">{title}</p>}
        <p className="line-clamp-4 whitespace-pre-wrap text-[14px] text-muted [overflow-wrap:anywhere]">{body}</p>
      </div>
      {posting ? (
        <div className="card mt-4 px-3 py-3">
          <Composer lang={lang} initialText={body} autoFocus onPosted={() => router.push("/accueil")} />
        </div>
      ) : (
        <div className="mt-4 grid gap-2">
          <button type="button" onClick={() => setToChat(true)} className="btn-primary flex h-12 items-center justify-center gap-2 text-[16px]">
            <I.send className="h-[18px] w-[18px]" />
            {fr ? "Envoyer dans une discussion" : "Send to a chat"}
          </button>
          <button type="button" onClick={() => setPosting(true)} className="btn-ghost flex h-12 items-center justify-center gap-2 text-[16px]">
            <I.globe className="h-[18px] w-[18px]" />
            {fr ? "Publier sur mon fil" : "Post to my feed"}
          </button>
        </div>
      )}
      {toChat && <SendToChatSheet lang={lang} shared={{ text: body, title }} onClose={() => setToChat(false)} onSent={() => router.push("/messages")} />}
    </div>
  );
}
