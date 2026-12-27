"use client";

import { useRouter } from "next/navigation";
import { joinHref } from "@/lib/join";
import { useMemo, useState } from "react";
import { toggleFollow } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";
import { useSafeTransition } from "@/lib/safe-transition";
import { corrected, didNow, useServerValue } from "@/lib/server-value";
import { useToast } from "./ui/toast";

export function FollowButton({ userId, initial, lang, signedIn, size = "sm" }: { userId: string; initial: boolean; lang: "fr" | "en"; signedIn: boolean; size?: "sm" | "md" }) {
  const t = dict(lang);
  const router = useRouter();
  const [on, setOnly] = useServerValue(useMemo(() => corrected(`follow:${userId}`, initial).on, [userId, initial]));
  const setOn = (v: boolean) => {
    setOnly(v);
    didNow(`follow:${userId}`, v);
  };
  const [hover, setHover] = useState(false);
  const [, start] = useSafeTransition();
  const toast = useToast();
  return (
    <button
      type="button"
      aria-pressed={on}
      /* A finger on a touch screen also "enters" the button, so a mouse-only swap left the label
         reading "Se désabonner" and swallowed the first tap. Only a real mouse changes it. */
      onPointerEnter={(e) => e.pointerType === "mouse" && setHover(true)}
      onPointerLeave={() => setHover(false)}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!signedIn) return router.push(joinHref());
        haptic("light");
        const next = !on;
        setOn(next);
        start(async () => {
          const r = await toggleFollow(userId, next);
          if (!r.ok) {
            // Refused (a block, a limit): the button goes back and says so instead of flipping back in silence.
            setOn(!next);
            haptic("error");
            toast({ text: t.common.error, error: true });
          }
        }, () => setOn(!next));
      }}
      className={`${on ? "btn-ghost" : "btn-dark"} ${size === "sm" ? "btn-sm" : "h-10 px-5"} flex-none ${on && hover ? "!border-orange !text-orange" : ""}`}
    >
      {on ? (hover ? t.profile.unfollow : t.profile.following) : t.profile.follow}
    </button>
  );
}
