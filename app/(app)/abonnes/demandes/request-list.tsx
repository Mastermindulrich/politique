"use client";

import Link from "next/link";
import { useState } from "react";
import { Avatar } from "@/app/components/ui/avatar";
import { NameBadge } from "@/app/components/ui/badge";
import { useToast } from "@/app/components/ui/toast";
import { answerFollowRequest } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { useSafeTransition } from "@/lib/safe-transition";
import type { FeedPost } from "@/lib/types";

/** Each request leaves the list as soon as it is answered, and comes back if the answer did not go through. */
export function RequestList({ lang, people }: { lang: "fr" | "en"; people: FeedPost["author"][] }) {
  const fr = lang === "fr";
  const toast = useToast();
  const [gone, setGone] = useState<Record<string, boolean>>({});
  const [, start] = useSafeTransition();
  const answer = (id: string, accept: boolean) => {
    haptic("light");
    setGone((g) => ({ ...g, [id]: true }));
    const back = () => setGone((g) => ({ ...g, [id]: false }));
    start(async () => {
      const r = await answerFollowRequest(id, accept);
      if (r.ok) return toast({ text: accept ? (fr ? "Demande acceptée" : "Request accepted") : fr ? "Demande refusée" : "Request declined" });
      back();
      haptic("error");
      toast({ text: fr ? "Ça n'a pas marché. Réessayez." : "That didn't work. Try again.", error: true });
    }, back);
  };
  return (
    <>
      <p className="px-4 pt-3 text-[14px] leading-relaxed text-muted">{fr ? "Les personnes acceptées verront vos publications. Les autres ne sont pas prévenues." : "People you accept will see your posts. The others are not told."}</p>
      <ul>
        {people.filter((p) => !gone[p.id]).map((p) => (
          <li key={p.id} className="border-b border-line px-4 py-3">
            <Link href={`/u/${p.handle}`} className="flex min-w-0 items-center gap-3">
              <Avatar src={p.avatar_url} name={p.display_name} size={44} />
              <span className="min-w-0">
                <span className="flex items-center gap-1 text-[15px] font-bold"><span className="truncate">{p.display_name}</span><NameBadge p={p} size={16} lang={lang} /></span>
                <span className="block truncate text-[14px] text-muted">@{p.handle}</span>
              </span>
            </Link>
            <div className="mt-2.5 flex gap-2 pl-14">
              <button type="button" className="btn-dark btn-sm flex-1 sm:flex-none" onClick={() => answer(p.id, true)}>{fr ? "Accepter" : "Accept"}</button>
              <button type="button" className="btn-ghost btn-sm flex-1 sm:flex-none" onClick={() => answer(p.id, false)}>{fr ? "Refuser" : "Decline"}</button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
