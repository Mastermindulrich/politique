"use client";

import { useRouter } from "next/navigation";
import { joinHref } from "@/lib/join";
import { useState } from "react";
import { toggleFollow, type FollowState } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";
import { useSafeTransition } from "@/lib/safe-transition";
import { useToast } from "./ui/toast";

/** `initial`: following or not; "requested" when a protected account has not answered yet (0036). */
export function FollowButton({ userId, initial, lang, signedIn, size = "sm" }: { userId: string; initial: boolean | "requested"; lang: "fr" | "en"; signedIn: boolean; size?: "sm" | "md" }) {
  const t = dict(lang);
  const router = useRouter();
  const [state, setState] = useState<FollowState>(initial === "requested" ? "requested" : initial ? "following" : "none");
  const on = state !== "none";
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
        const was = state;
        const next = !on;
        setState(next ? "following" : "none");
        start(async () => {
          const r = await toggleFollow(userId, next);
          if (!r.ok) {
            // Refused (a block, a limit): the button goes back and says so instead of flipping back in silence.
            setState(was);
            haptic("error");
            toast({ text: t.common.error, error: true });
            return;
          }
          // A protected account is asked first: the button then says so.
          setState(r.data ?? (next ? "following" : "none"));
        }, () => setState(was));
      }}
      className={`${on ? "btn-ghost" : "btn-dark"} ${size === "sm" ? "btn-sm" : "h-10 px-5"} flex-none ${on && hover ? "!border-orange !text-orange" : ""}`}
    >
      {state === "requested" ? (hover ? t.profile.cancelRequest : t.profile.requested) : on ? (hover ? t.profile.unfollow : t.profile.following) : t.profile.follow}
    </button>
  );
}
