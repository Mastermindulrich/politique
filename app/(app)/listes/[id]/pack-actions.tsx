"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useConfirm } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { deletePack, followPack } from "@/lib/follow-pack-actions";
import { haptic } from "@/lib/haptics";
import { errorText } from "@/lib/i18n-social";
import { joinHref } from "@/lib/join";
import { useSafeTransition } from "@/lib/safe-transition";

export function FollowAll({ pack, left, lang, signedIn }: { pack: string; left: number; lang: "fr" | "en"; signedIn: boolean }) {
  const fr = lang === "fr";
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useSafeTransition();
  const [done, setDone] = useState(left === 0);
  if (done) return <span className="btn-ghost btn-sm pointer-events-none">{fr ? "Vous suivez toute la liste" : "You follow everyone"}</span>;
  return (
    <button
      type="button"
      className="btn-primary btn-sm"
      disabled={pending}
      onClick={() => {
        if (!signedIn) return router.push(joinHref());
        haptic("medium");
        start(async () => {
          const r = await followPack(pack);
          if (!r.ok) {
            haptic("error");
            toast({ text: errorText(r.error, lang, fr ? "Action impossible pour le moment." : "That did not work."), error: true });
            return;
          }
          haptic("success");
          setDone(true);
          toast({ text: fr ? `${r.data} nouveaux abonnements` : `Now following ${r.data} more` });
          router.refresh();
        });
      }}
    >
      {pending ? "…" : fr ? `Tout suivre (${left})` : `Follow all (${left})`}
    </button>
  );
}

export function DeletePack({ id, lang }: { id: string; lang: "fr" | "en" }) {
  const fr = lang === "fr";
  const router = useRouter();
  const ask = useConfirm();
  const [, start] = useSafeTransition();
  return (
    <button
      type="button"
      className="btn-ghost btn-sm text-orange"
      onClick={async () => {
        if (!(await ask({ title: fr ? "Supprimer cette liste ?" : "Delete this pack?", body: fr ? "Les abonnements déjà pris restent." : "Follows already made stay.", confirm: fr ? "Supprimer" : "Delete", cancel: fr ? "Annuler" : "Cancel", danger: true }))) return;
        start(async () => {
          const r = await deletePack(id);
          if (r.ok) router.push("/listes");
        });
      }}
    >
      {fr ? "Supprimer" : "Delete"}
    </button>
  );
}
