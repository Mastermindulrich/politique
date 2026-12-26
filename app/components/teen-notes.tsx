import Link from "next/link";
import { I } from "./ui/icons";

type Lang = "fr" | "en";

/** Under 16: what happens now, and nothing about which answer would have worked. */
export function TooYoung({ lang }: { lang: Lang }) {
  const fr = lang === "fr";
  return (
    <div role="alert" className="rounded-3xl bg-paper px-5 py-6 text-center">
      <p className="font-display text-[20px] font-bold leading-tight">{fr ? "Vous ne pouvez pas encore ouvrir de compte" : "You can't open an account yet"}</p>
      <p className="mt-2 text-[15px] leading-relaxed text-muted">
        {fr
          ? "Il faut avoir 16 ans pour s'inscrire sur POLITIQUE. Nous n'avons gardé aucune de vos réponses. Vous pouvez lire les publications publiques sans compte."
          : "You need to be 16 to join POLITIQUE. We kept none of your answers. You can read public posts without an account."}
      </p>
      <Link href="/explorer" className="btn-primary mt-5 inline-flex justify-center px-6">{fr ? "Lire sans compte" : "Read without an account"}</Link>
    </div>
  );
}

/** 16 and 17: what the account starts with, said before it is made. */
export function TeenNote({ lang }: { lang: Lang }) {
  const fr = lang === "fr";
  return (
    <div className="flex items-start gap-2 rounded-2xl bg-green-soft px-4 py-3 text-[13px] leading-relaxed text-green-deep">
      <I.shield className="mt-0.5 h-4 w-4 flex-none" />
      <p>
        {fr
          ? "Avant 18 ans, votre compte démarre protégé : seuls les abonnés que vous acceptez voient vos publications, et seuls les comptes que vous suivez peuvent vous écrire. "
          : "Under 18, your account starts protected: only followers you accept see your posts, and only accounts you follow can message you. "}
        <Link href="/jeunes" className="font-semibold underline underline-offset-2">{fr ? "En savoir plus" : "Learn more"}</Link>
      </p>
    </div>
  );
}
