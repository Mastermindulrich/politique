"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import { knownChat, knownPerson, knownPost, type KnownChat, type KnownPost } from "@/lib/known";
import { t as dict } from "@/lib/i18n";
import { PostCard } from "../post/post-card";
import { Avatar } from "../ui/avatar";
import { NameBadge } from "../ui/badge";
import { BackButton } from "./back-button";
import { Outline, OutlineBody } from "./outline";

const Arrow = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m11 18-6-6 6-6" /></svg>
);

/** The same bar as PageHeader (shell.tsx), which only the server can draw. */
function Bar({ title, back, lang }: { title: string; back: string; lang: "fr" | "en" }) {
  return (
    <div className="bar sticky top-0 z-30 border-b">
      <div className="flex min-h-[54px] items-center gap-2 px-4 py-1.5">
        <BackButton to={back} label={lang === "fr" ? "Retour" : "Back"} className="glass-btn -ml-1 mr-1">
          <Arrow />
        </BackButton>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-words font-display text-[19px] font-bold leading-tight tracking-[-0.01em]">{title}</p>
        </div>
      </div>
    </div>
  );
}

/** The post just tapped, with the posts it answers when they are known too, while its replies load. */
export function KnownPostScreen() {
  const path = usePathname();
  const [line] = useState<KnownPost[] | null>(() => {
    const id = /^\/p\/([0-9a-f-]{36})$/.exec(path)?.[1];
    const first = id ? knownPost(id) : undefined;
    if (!first) return null;
    const out = [first];
    // A reply whose conversation is not known here: its place on the screen is not known either.
    for (let p = first; p.post.parent_id; p = out[0]) {
      const up = knownPost(p.post.parent_id);
      if (!up || out.length > 20) return null;
      out.unshift(up);
    }
    return out;
  });
  if (!line) return <Outline look="posts" />;
  const lang = line[0].lang;
  return (
    <div aria-busy="true" data-known="post">
      <Bar title={dict(lang).post.thread} back="/accueil" lang={lang} />
      {line.map((k, i) => (
        <PostCard key={k.post.id} {...k} variant={i === line.length - 1 ? "detail" : "thread"} />
      ))}
      <div aria-hidden="true" className="border-b border-line px-4 py-3">
        <div className="skeleton h-10 w-full !rounded-full" />
      </div>
    </div>
  );
}

/** Name, picture and handle of the person just tapped, while their page loads. */
export function KnownPersonScreen() {
  const path = usePathname();
  const [p] = useState(() => {
    const handle = /^\/u\/([^/]+)$/.exec(path)?.[1];
    return handle ? knownPerson(decodeURIComponent(handle)) : undefined;
  });
  if (!p) return <Outline look="posts" />;
  return (
    <div aria-busy="true" data-known="person">
      <Bar title={p.display_name} back="/accueil" lang={p.lang} />
      <div className="h-32 bg-[linear-gradient(135deg,rgb(var(--green-soft))_0%,rgb(var(--paper))_55%,rgb(var(--orange-soft))_100%)] sm:h-44" />
      <div className="px-4 pb-4">
        <div className="-mt-10 sm:-mt-14">
          <Avatar src={p.avatar_url} name={p.display_name} size={96} className="border-4 border-bg" />
        </div>
        <p className="mt-3 flex items-center gap-1.5 font-display text-[22px] font-bold leading-tight">
          {p.display_name}
          <NameBadge p={p} size={22} lang={p.lang} profileHeader />
        </p>
        <p className="text-[15px] text-muted">@{p.handle}</p>
        <div aria-hidden="true" className="skeleton mt-4 h-3.5 w-[80%]" />
        <div aria-hidden="true" className="skeleton mt-2 h-3.5 w-[55%]" />
      </div>
      <OutlineBody look="posts" />
    </div>
  );
}

/** Who the conversation is with, above its bubbles, while the messages load. */
export function KnownChatHead() {
  const path = usePathname();
  const [c] = useState<KnownChat | undefined>(() => {
    const id = /^\/messages\/([^/]+)$/.exec(path)?.[1];
    return id ? knownChat(id) : undefined;
  });
  return (
    <div className="chat-head bar flex min-h-[56px] flex-none items-center gap-3 border-b px-3 py-2 sm:px-4" style={{ paddingTop: "max(env(safe-area-inset-top), 8px)" }}>
      <BackButton to="/messages" label="←" className="glass-btn -ml-1">
        <Arrow />
      </BackButton>
      {c ? (
        <>
          <span className="flex-none [&>*]:!h-[38px] [&>*]:!w-[38px]">{c.avatar}</span>
          <span className="flex min-w-0 items-center gap-1 text-[15px] font-bold">
            <span className="truncate">{c.title}</span>
            {c.badge}
          </span>
        </>
      ) : (
        <>
          <div className="skeleton h-[38px] w-[38px] flex-none !rounded-full" />
          <div className="skeleton h-4 w-32" />
        </>
      )}
    </div>
  );
}
