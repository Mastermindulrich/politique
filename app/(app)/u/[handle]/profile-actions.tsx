"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FollowButton } from "@/app/components/follow-button";
import { ReportDialog } from "@/app/components/post/report-dialog";
import { I } from "@/app/components/ui/icons";
import { ActionSheet, useConfirm, type SheetAction } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { haptic } from "@/lib/haptics";
import { moderate, removeFollower, startConversation, toggleBlock, toggleMute } from "@/lib/actions";
import { t as dict } from "@/lib/i18n";
import { useSafeTransition } from "@/lib/safe-transition";

type Props = { userId: string; lang: "fr" | "en"; signedIn: boolean; following: boolean | "requested"; /** They follow the viewer: offers to take them off. */ followsMe?: boolean; /** They only take messages from some accounts (0036). */ dmClosed?: boolean; blocked: boolean; muted: boolean; isModerator: boolean; suspended: boolean; blockedMe?: boolean };

export function ProfileActions({ userId, lang, signedIn, following, blocked: b0, muted: m0, isModerator, suspended, blockedMe = false, followsMe = false, dmClosed = false }: Props) {
  const t = dict(lang);
  const fr = lang === "fr";
  const router = useRouter();
  const ask = useConfirm();
  const toast = useToast();
  const [menu, setMenu] = useState(false);
  const [phone, setPhone] = useState(false);
  const [blocked, setBlocked] = useState(b0);
  const [muted, setMuted] = useState(m0);
  const [report, setReport] = useState(false);
  const [pending, start] = useSafeTransition();

  // On a phone the menu rises from the bottom edge, where the thumb already is; on a wide screen
  // it stays the small panel hanging under the button.
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 639px)");
    const read = () => setPhone(narrow.matches);
    read();
    narrow.addEventListener("change", read);
    return () => narrow.removeEventListener("change", read);
  }, []);

  const toggleMuted = () => {
    const on = !muted;
    setMuted(on);
    start(async () => {
      const r = await toggleMute(userId, on);
      if (!r.ok) {
        setMuted(!on);
        toast({ text: fr ? "Ça n'a pas marché. Réessayez." : "That didn't work. Try again.", error: true });
      }
    }, () => setMuted(!on));
  };

  // Blocking, suspending and banning are asked for first: they are not something to do by mistake.
  const askThenBlock = () =>
    void (async () => {
      const on = !blocked;
      if (on && !(await ask({
        title: fr ? "Bloquer ce compte ?" : "Block this account?",
        body: fr ? "Vous ne verrez plus ses publications et il ne pourra plus vous suivre ni vous écrire." : "You will no longer see their posts, and they cannot follow you or write to you.",
        confirm: t.profile.block,
        cancel: t.common.cancel,
        danger: true,
      }))) return;
      setBlocked(on);
      start(async () => {
        const r = await toggleBlock(userId, on);
        if (!r.ok) {
          setBlocked(!on);
          toast({ text: fr ? "Ça n'a pas marché. Réessayez." : "That didn't work. Try again.", error: true });
          return;
        }
        router.refresh();
      }, () => setBlocked(!on));
    })();

  const askThenRemove = () =>
    void (async () => {
      if (!(await ask({
        title: fr ? "Retirer cet abonné ?" : "Remove this follower?",
        body: fr ? "Il ne vous suivra plus et n'en sera pas prévenu." : "They will no longer follow you, and are not told.",
        confirm: fr ? "Retirer" : "Remove",
        cancel: t.common.cancel,
      }))) return;
      start(async () => {
        const r = await removeFollower(userId);
        if (!r.ok) return void toast({ text: fr ? "Ça n'a pas marché. Réessayez." : "That didn't work. Try again.", error: true });
        toast({ text: fr ? "Abonné retiré" : "Follower removed" });
        router.refresh();
      });
    })();

  const askThenModerate = (action: "suspend" | "ban" | "unban") =>
    void (async () => {
      if (action !== "unban") {
        const ok = await ask({
          title: action === "suspend" ? t.admin.suspend7 : t.admin.ban,
          body: action === "suspend"
            ? fr ? "Le compte ne pourra plus publier pendant sept jours. La personne en est prévenue." : "The account cannot post for seven days. The person is told."
            : fr ? "Le compte est fermé définitivement." : "The account is closed for good.",
          confirm: action === "suspend" ? t.admin.suspend7 : t.admin.ban,
          cancel: t.common.cancel,
          danger: true,
        });
        if (!ok) return;
      }
      start(async () => {
        await moderate({ userId, action });
        router.refresh();
      });
    })();

  const actions: SheetAction[] = [
    { label: muted ? t.profile.unmute : t.profile.mute, onSelect: toggleMuted },
    ...(followsMe && !blocked ? [{ label: fr ? "Retirer cet abonné" : "Remove this follower", onSelect: askThenRemove }] : []),
    { label: blocked ? t.profile.unblock : t.profile.block, onSelect: askThenBlock, danger: !blocked },
    { label: t.profile.report, icon: <I.flag className="h-[18px] w-[18px]" />, onSelect: () => setReport(true) },
    ...(isModerator
      ? suspended
        ? [{ label: fr ? "Lever la suspension" : "Lift suspension", onSelect: () => askThenModerate("unban") }]
        : [
            { label: t.admin.suspend7, onSelect: () => askThenModerate("suspend"), danger: true },
            { label: t.admin.ban, onSelect: () => askThenModerate("ban"), danger: true },
          ]
      : []),
  ];

  const item = "flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row";
  return (
    <div className="flex items-center gap-2">
      {signedIn && (
        <div className="relative">
          <button
            type="button"
            aria-label={t.nav.more}
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => { haptic("light"); setMenu((m) => !m); }}
            className="icon-btn text-ink"
          >
            <I.more className="h-5 w-5" />
          </button>
          {phone ? (
            <ActionSheet open={menu} onClose={() => setMenu(false)} actions={actions} cancel={t.common.cancel} />
          ) : (
            menu && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                <div role="menu" className="fade-in absolute right-0 z-20 mt-1 w-60 overflow-hidden glass-thick rounded-[20px] py-1.5">
                  {actions.map((a) => (
                    <button
                      key={a.label}
                      role="menuitem"
                      type="button"
                      className={`${item} ${a.danger ? "text-orange" : ""}`}
                      onClick={() => { setMenu(false); a.onSelect(); }}
                    >
                      {a.icon}
                      {a.label}
                    </button>
                  ))}
                </div>
              </>
            )
          )}
        </div>
      )}
      {signedIn && !blocked && !blockedMe && (
        <button
          type="button"
          aria-label={t.profile.message}
          disabled={pending}
          className={`icon-btn text-ink ${dmClosed ? "opacity-40" : ""}`}
          aria-disabled={dmClosed || undefined}
          onClick={() =>
            start(async () => {
              haptic("light");
              const closed = () => toast({ text: fr ? "Cette personne ne reçoit que les messages de certains comptes." : "This person only takes messages from some accounts." });
              if (dmClosed) return closed();
              const r = await startConversation(userId);
              if (r.ok && r.data) router.push(`/messages/${r.data.id}`);
              else if (!r.ok && r.error.includes("dm_closed")) closed();
              else toast({ text: t.common.error, error: true });
            })
          }
        >
          <I.mail className="h-5 w-5" />
        </button>
      )}
      {blocked ? (
        <span className="chip bg-orange-soft text-orange">{fr ? "Bloqué" : "Blocked"}</span>
      ) : blockedMe ? null : (
        <FollowButton userId={userId} initial={following} lang={lang} signedIn={signedIn} />
      )}
      {report && <ReportDialog profileId={userId} t={t} onClose={() => setReport(false)} />}
    </div>
  );
}
