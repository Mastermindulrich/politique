"use client";

import { useState } from "react";
import { I } from "../ui/icons";
import { Face, FINGER, FingerDot, timeline, useFinger, usePlay } from "./sim";
import type { SceneProps } from "./scenes";

/**
 * The films of the office accounts' tours (tour.tsx, variants "office" and "team"): how an office
 * account and its team work, played by a finger on a simplified copy of the real screens. Same
 * canvas as tour-demos.tsx (300 × 168). Every name is made up; officials keep initials.
 */

const OFFICE = "Mairie de Cocody";
const HANDLE = "@mairie_cocody";

function Frame({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`relative h-[168px] w-[300px] overflow-hidden rounded-2xl border border-line bg-bg text-left text-ink shadow-sm ${className}`}>{children}</div>;
}

function Btn({ on = true, children, className = "" }: { on?: boolean; children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold transition-all duration-300 ${on ? "bg-green text-white" : "bg-green/35 text-white"} ${className}`}>{children}</span>;
}

/** The office's round picture: the town hall, never a person. */
function Seal({ size = 30 }: { size?: number }) {
  return (
    <span className="flex flex-none items-center justify-center rounded-full bg-green-deep text-white" style={{ width: size, height: size }}>
      <span className="flex" style={{ width: size * 0.55, height: size * 0.55 }}><I.landmark className="h-full w-full" /></span>
    </span>
  );
}

function Strip({ fr, on }: { fr: boolean; on: boolean }) {
  return (
    <div className={`absolute inset-x-0 top-0 z-10 flex items-center gap-1.5 bg-green px-2.5 py-1.5 text-[10.5px] font-bold text-white transition-all duration-500 ${on ? "translate-y-0 opacity-100" : "-translate-y-full opacity-0"}`}>
      <Seal size={16} />
      <span className="min-w-0 flex-1 truncate">{fr ? `Vous agissez pour ${OFFICE}` : `Acting for ${OFFICE}`}</span>
      <span className="rounded-full bg-white/25 px-2 py-0.5">{fr ? "Mon compte" : "My account"}</span>
    </div>
  );
}

/** Switching accounts: the picture's menu, the office row, the green strip; "Mon compte" goes back. */
export function SwitchDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [menu, setMenu] = useState(false);
  const [acting, setActing] = useState(false);
  usePlay(
    () =>
      timeline()
        .wait(500)
        .tap(setF, 22, 22, () => setMenu(true))
        .wait(250)
        .tap(setF, 150, 112, () => { setMenu(false); setActing(true); })
        .hide(setF)
        .wait(1700)
        .tap(setF, 262, 13, () => setActing(false))
        .hide(setF)
        .end(1400),
    () => { setMenu(false); setActing(false); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <Strip fr={fr} on={acting} />
      <div className={`flex items-center gap-2 px-3 transition-all duration-500 ${acting ? "pt-9" : "pt-3"}`}>
        {acting ? <Seal size={26} /> : <Face name="Awa Koné" size={26} tone={3} />}
        <b className="text-[12px]">{acting ? OFFICE : "Awa Koné"}</b>
        {acting && <I.check className="h-3.5 w-3.5 rounded-full bg-green p-0.5 text-white" />}
      </div>
      <div className="mx-3 mt-2 space-y-1.5">
        <div className="h-9 rounded-xl bg-paper" />
        <div className="h-9 rounded-xl bg-paper" />
      </div>
      {/* The menu that the picture opens */}
      <div className={`absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-line bg-card px-3 pb-3 pt-2 shadow-[0_-10px_30px_rgba(0,0,0,.15)] transition-transform duration-500 ${menu ? "translate-y-0" : "translate-y-full"}`}>
        <p className="text-[9.5px] font-bold uppercase tracking-wider text-muted">{fr ? "Vos comptes" : "Your accounts"}</p>
        <div className="mt-1 flex items-center gap-2 rounded-xl px-1.5 py-1">
          <Face name="Awa Koné" size={24} tone={3} />
          <span className="min-w-0 flex-1 text-[11px] font-bold">Awa Koné <span className="font-normal text-muted">· {fr ? "vous" : "you"}</span></span>
          <I.check className="h-3.5 w-3.5 text-green-deep" />
        </div>
        <div className="flex items-center gap-2 rounded-xl bg-green-soft px-1.5 py-1">
          <Seal size={24} />
          <span className="min-w-0 flex-1 text-[11px] font-bold">{OFFICE}<span className="block text-[9.5px] font-semibold text-green-deep">{fr ? "Contributrice" : "Contributor"}</span></span>
          <I.back className="h-3 w-3 rotate-180 text-muted" />
        </div>
      </div>
      <FingerDot f={f} />
    </Frame>
  );
}

/** Inviting someone: their @name, a role, the invitation; it becomes "accepted". */
export function InviteDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [name, setName] = useState("");
  const [role, setRole] = useState<"admin" | "contributeur" | null>(null);
  const [sent, setSent] = useState(0);
  usePlay(
    () =>
      timeline()
        .wait(400)
        .tap(setF, 90, 40)
        .hide(setF)
        .type(setName, "awa_kone", 70)
        .tap(setF, 182, 72, () => setRole("contributeur"))
        .tap(setF, 262, 72, () => setSent(1))
        .hide(setF)
        .wait(1500)
        .do(() => setSent(2))
        .end(2000),
    () => { setName(""); setRole(null); setSent(0); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <p className="flex items-center gap-1.5 px-3 pt-2.5 text-[12px] font-bold"><I.people className="h-4 w-4 text-green-deep" />{fr ? "Équipe" : "Team"} · {OFFICE}</p>
      <div className="mx-3 mt-2 rounded-xl border border-line bg-card px-2.5 py-1.5 text-[11.5px] font-semibold">@{name}{!role && <span className="gx-caret" />}{!name && <span className="font-normal text-muted">{fr ? "nom d'utilisateur" : "username"}</span>}</div>
      <div className="mt-2 flex items-center gap-1.5 px-3">
        {(["admin", "contributeur"] as const).map((r) => (
          <span key={r} className={`rounded-full px-2.5 py-1 text-[10.5px] font-bold transition-all ${role === r ? "scale-105 bg-ink text-card" : "bg-paper text-muted"}`}>{r === "admin" ? "Admin" : fr ? "Contributeur" : "Contributor"}</span>
        ))}
        <span className="ml-auto"><Btn on={Boolean(role)}>{fr ? "Inviter" : "Invite"}</Btn></span>
      </div>
      <div className="mt-2.5 space-y-1 px-3">
        <div className="flex items-center gap-2 text-[11px]"><Face name="Paul N'Dri" size={22} tone={1} /><b className="flex-1">Paul N&apos;Dri</b><span className="text-[10px] font-semibold text-green-deep">{fr ? "Titulaire" : "Holder"}</span></div>
        {sent > 0 && (
          <div className="gx-in flex items-center gap-2 text-[11px]">
            <Face name="Awa Koné" size={22} tone={3} />
            <b className="flex-1">Awa Koné</b>
            <span className={`rounded-full px-2 py-0.5 text-[9.5px] font-bold ${sent === 2 ? "bg-green-soft text-green-deep" : "bg-orange-soft text-orange"}`}>{sent === 2 ? (fr ? "Contributrice · a accepté" : "Contributor · accepted") : fr ? "Invitation envoyée" : "Invitation sent"}</span>
          </div>
        )}
      </div>
      <FingerDot f={f} />
    </Frame>
  );
}

/** Who can do what: the three roles, row by row. */
export function RolesDemo({ fr, paused }: SceneProps) {
  const [n, setN] = useState(0);
  const rows: [string, boolean, boolean, boolean][] = fr
    ? [
        ["Publier, répondre, écrire", true, true, true],
        ["Promesses, permanences", true, true, true],
        ["Mot de la mairie", true, true, true],
        ["Profil du compte", true, true, false],
        ["Gérer l'équipe", true, true, false],
      ]
    : [
        ["Post, answer, write", true, true, true],
        ["Promises, live sessions", true, true, true],
        ["Town hall's word", true, true, true],
        ["The account's profile", true, true, false],
        ["Manage the team", true, true, false],
      ];
  usePlay(
    () => {
      const tl = timeline().wait(400);
      for (let i = 1; i <= rows.length; i++) tl.do(() => setN(i)).wait(480);
      return tl.end(2600);
    },
    () => setN(0),
    paused,
  );
  const cols = fr ? ["Titulaire", "Admin", "Contrib."] : ["Holder", "Admin", "Contrib."];
  return (
    <Frame>
      <div className="grid grid-cols-[1fr_56px_44px_48px] items-center gap-x-1 px-3 pt-2.5 text-[9.5px] font-bold uppercase tracking-wide text-muted">
        <span>{fr ? "Qui peut quoi" : "Who can do what"}</span>
        {cols.map((c) => <span key={c} className="text-center">{c}</span>)}
      </div>
      <div className="mt-1 px-3">
        {rows.map(([label, ...can], i) => (
          <div key={label} className={`grid grid-cols-[1fr_56px_44px_48px] items-center gap-x-1 border-b border-line py-[4px] text-[10px] transition-opacity duration-300 ${i < n ? "opacity-100" : "opacity-20"}`}>
            <span className="font-semibold leading-tight">{label}</span>
            {can.map((ok, k) => (
              <span key={k} className="flex justify-center">
                {ok ? <I.check className={`h-3.5 w-3.5 rounded-full bg-green p-0.5 text-white transition-transform duration-300 ${i < n ? "scale-100" : "scale-0"}`} /> : <I.x className="h-3.5 w-3.5 text-muted" />}
              </span>
            ))}
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** The team's log: who did what, as it happens. */
export function LogDemo({ fr, paused }: SceneProps) {
  const [n, setN] = useState(0);
  const lines = fr
    ? [
        ["Paul N'Dri", 1, "a ajouté un point à une promesse", "hier"],
        ["Awa Koné", 3, "a modifié le mot de la mairie", "il y a 1 h"],
        ["Koffi Yao", 2, "a répondu à une interpellation", "il y a 12 min"],
        ["Awa Koné", 3, "a publié une annonce", "à l'instant"],
      ]
    : [
        ["Paul N'Dri", 1, "added an update to a promise", "yesterday"],
        ["Awa Koné", 3, "edited the town hall's word", "1 h ago"],
        ["Koffi Yao", 2, "answered a question", "12 min ago"],
        ["Awa Koné", 3, "published an announcement", "just now"],
      ];
  usePlay(
    () => {
      const tl = timeline().wait(300);
      for (let i = 1; i <= lines.length; i++) tl.do(() => setN(i)).wait(650);
      return tl.end(2400);
    },
    () => setN(0),
    paused,
  );
  return (
    <Frame>
      <p className="flex items-center gap-1.5 px-3 pt-2.5 text-[12px] font-bold"><I.clipboard className="h-4 w-4 text-green-deep" />{fr ? "Journal de l'équipe" : "Team log"}<span className="ml-auto text-[9.5px] font-semibold text-muted">{fr ? "visible par l'équipe seule" : "seen by the team only"}</span></p>
      <ul className="mt-1.5 space-y-1 px-3">
        {lines.slice(0, n).reverse().map(([who, tone, what, when]) => (
          <li key={`${who}${what}`} className="gx-in flex items-center gap-2 text-[10.5px]">
            <Face name={who as string} size={22} tone={tone as number} />
            <span className="min-w-0 flex-1 truncate"><b>{who}</b> {what}</span>
            <span className="flex-none text-[9.5px] text-muted">{when}</span>
          </li>
        ))}
      </ul>
    </Frame>
  );
}

/** Le mot de la mairie: write it, add the next event, save; visitors see it. */
export function ShowcaseDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [edit, setEdit] = useState(false);
  const [msg, setMsg] = useState("");
  const [event, setEvent] = useState(false);
  const [saved, setSaved] = useState(false);
  const text = fr ? "Bienvenue à Cocody ! Venez découvrir nos marchés et nos lagunes." : "Welcome to Cocody! Come and see our markets and lagoons.";
  usePlay(
    () =>
      timeline()
        .wait(400)
        .tap(setF, 256, 22, () => setEdit(true))
        .hide(setF)
        .type(setMsg, text, 32)
        .tap(setF, 60, 104, () => setEvent(true))
        .tap(setF, 252, 146, () => { setEdit(false); setSaved(true); })
        .hide(setF)
        .end(2400),
    () => { setEdit(false); setMsg(""); setEvent(false); setSaved(false); setF(FINGER); },
    paused,
  );
  return (
    <Frame className="!bg-green-soft/40">
      <p className="flex items-center gap-1.5 px-3 pt-2.5 text-[12px] font-bold"><I.landmark className="h-4 w-4 text-green-deep" />{fr ? "Le mot de la mairie" : "A word from the town hall"}<span className="ml-auto">{!saved && <Btn on={!edit} className="!px-2 !py-1">{fr ? "Modifier" : "Edit"}</Btn>}</span></p>
      <p className={`mx-3 mt-2 min-h-[44px] rounded-xl px-2.5 py-1.5 text-[11.5px] leading-snug ${saved ? "" : "border border-line bg-card"}`}>{msg}{edit && <span className="gx-caret" />}</p>
      <div className={`mx-3 mt-2 flex items-center gap-2 rounded-xl bg-card px-2.5 py-1.5 transition-all duration-300 ${event ? "opacity-100" : "opacity-40"}`}>
        <I.calendar className="h-4 w-4 text-orange" />
        <span className="text-[11px] font-bold">{event ? (fr ? "Fête de la lagune · 14 mars" : "Lagoon festival · 14 March") : fr ? "+ Prochain événement" : "+ Next event"}</span>
      </div>
      <div className="absolute bottom-2.5 right-3">
        {saved ? <span className="gx-in inline-flex items-center gap-1 rounded-full bg-green-soft px-2.5 py-1 text-[10.5px] font-bold text-green-deep"><I.eye className="h-3.5 w-3.5" />{fr ? "En ligne pour les visiteurs" : "Live for visitors"}</span> : <Btn on={msg.length > 10}>{fr ? "Enregistrer" : "Save"}</Btn>}
      </div>
      <FingerDot f={f} />
    </Frame>
  );
}

/** Answering a question: the answer goes public, the status and the answer rate move. */
export function AnswerDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [form, setForm] = useState(false);
  const [a, setA] = useState("");
  const [done, setDone] = useState(false);
  const answer = fr ? "Les travaux commencent le 3 février, pour 4 mois." : "Works start on 3 February, for 4 months.";
  usePlay(
    () =>
      timeline()
        .wait(500)
        .tap(setF, 252, 62, () => setForm(true))
        .hide(setF)
        .type(setA, answer, 36)
        .tap(setF, 252, 140, () => { setForm(false); setDone(true); })
        .hide(setF)
        .end(2400),
    () => { setForm(false); setA(""); setDone(false); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <div className="flex items-start gap-2 px-3 pt-2.5">
        <span className="flex h-9 w-10 flex-none flex-col items-center justify-center rounded-xl border border-line text-[13px] font-extrabold text-green-deep">48</span>
        <span className="min-w-0 flex-1">
          <b className="block text-[11.5px] leading-snug">{fr ? "Quand le marché de Riviera sera-t-il rénové ?" : "When will Riviera market be renovated?"}</b>
          <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[9.5px] font-bold transition-colors duration-500 ${done ? "bg-green-soft text-green-deep" : "bg-orange-soft text-orange"}`}>{done ? (fr ? "Répondue" : "Answered") : fr ? "En attente de réponse" : "Awaiting answer"}</span>
        </span>
      </div>
      {!done && <div className="absolute right-3 top-[52px]"><Btn on={!form}><I.reply className="h-3 w-3" />{fr ? "Répondre" : "Answer"}</Btn></div>}
      {(form || done) && (
        <div className={`mx-3 mt-6 rounded-xl px-2.5 py-1.5 text-[11px] leading-snug ${done ? "gx-in border-l-2 border-green bg-green-soft" : "border border-line bg-card"}`}>
          {done && <span className="mb-0.5 flex items-center gap-1 text-[9.5px] font-bold text-green-deep"><I.landmark className="h-3 w-3" />{OFFICE}</span>}
          {a}{form && <span className="gx-caret" />}
        </div>
      )}
      <div className="absolute bottom-2.5 left-3 text-[10px] text-muted">{fr ? "Taux de réponse" : "Answer rate"} <b className={`tabular-nums transition-colors ${done ? "text-green-deep" : "text-ink"}`}>{done ? "64 %" : "62 %"}</b></div>
      {form && <div className="absolute bottom-2.5 right-3"><Btn on={a.length > 10}>{fr ? "Publier" : "Publish"}</Btn></div>}
      <FingerDot f={f} />
    </Frame>
  );
}

/** A promise: a new step, with its source; the status moves. */
export function PromiseUpdateDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [s, setS] = useState(1);
  const [note, setNote] = useState("");
  const [src, setSrc] = useState(false);
  const steps = fr ? ["Annoncée", "En cours", "Tenue"] : ["Announced", "In progress", "Kept"];
  usePlay(
    () =>
      timeline()
        .wait(500)
        .tap(setF, 70, 96)
        .hide(setF)
        .type(setNote, fr ? "Inauguré ce matin, ouvert à tous." : "Opened this morning, open to all.", 40)
        .tap(setF, 190, 124, () => setSrc(true))
        .tap(setF, 256, 124, () => setS(2))
        .hide(setF)
        .end(2400),
    () => { setS(1); setNote(""); setSrc(false); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <p className="px-3 pt-2.5 text-[12px] font-bold leading-snug">« {fr ? "Un terrain de sport éclairé à Blockhauss" : "A lit sports ground in Blockhauss"} »</p>
      <div className="mx-3 mt-2 h-2 overflow-hidden rounded-full bg-paper"><span className="block h-full rounded-full bg-green transition-all duration-700" style={{ width: `${(s + 1) * 33.4}%` }} /></div>
      <div className="mt-1 flex justify-between px-3 text-[10px] font-bold">{steps.map((x, i) => <span key={x} className={i <= s ? "text-green-deep" : "text-muted"}>{x}</span>)}</div>
      <div className="mx-3 mt-2 rounded-xl border border-line bg-card px-2.5 py-1.5 text-[11px]">{note || <span className="text-muted">{fr ? "Où en est-on ?" : "Where are we?"}</span>}</div>
      <div className="mt-1.5 flex items-center justify-end gap-1.5 px-3">
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-bold ${src ? "bg-green-soft text-green-deep" : "bg-paper text-muted"}`}><I.globe className="h-3 w-3" />source</span>
        <Btn on={note.length > 8}>{fr ? "Ajouter" : "Add"}</Btn>
      </div>
      <FingerDot f={f} />
    </Frame>
  );
}

/** A live session: planned, started, questions coming in, ended. */
export function PermanenceDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [st, setSt] = useState(0);
  const [q, setQ] = useState(0);
  const labels = fr ? ["Planifiée", "En cours", "Terminée"] : ["Planned", "Live", "Ended"];
  usePlay(
    () => {
      const tl = timeline().wait(600).tap(setF, 250, 100, () => setSt(1)).hide(setF);
      for (let i = 1; i <= 14; i++) tl.do(() => setQ(i)).wait(140);
      return tl.wait(500).tap(setF, 250, 100, () => setSt(2)).hide(setF).end(2000);
    },
    () => { setSt(0); setQ(0); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <Seal size={28} />
        <span className="min-w-0 flex-1"><b className="block text-[11.5px]">{fr ? "Permanence du jeudi" : "Thursday session"}</b><span className="text-[10px] text-muted">{fr ? "Jeudi · 18 h – 19 h" : "Thursday · 6–7 pm"}</span></span>
        <span className={`rounded-full px-2 py-0.5 text-[9.5px] font-bold ${st === 1 ? "bg-[#e0245e] text-white" : st === 2 ? "bg-paper text-muted" : "bg-orange-soft text-orange"}`}>{labels[st]}</span>
      </div>
      <p className="px-3 pt-2 text-[11px] leading-snug text-muted">{fr ? "Les habitants posent leurs questions en réponse, vous y répondez en direct." : "Residents ask in the replies, you answer live."}</p>
      <div className="mt-2 flex items-center gap-2 px-3">
        <span className="flex items-center gap-1 text-[11px] font-bold"><I.reply className="h-3.5 w-3.5 text-green-deep" /><span className="tabular-nums">{q}</span> {fr ? "questions" : "questions"}</span>
        <span className="ml-auto">{st < 2 && <Btn className={st === 1 ? "!bg-ink" : ""}>{st === 0 ? (fr ? "Démarrer" : "Start") : fr ? "Terminer" : "End"}</Btn>}</span>
      </div>
      <FingerDot f={f} />
    </Frame>
  );
}

/** The end of a term: the posts go into the archive, the followers and the @name stay. */
export function HandoverDemo({ fr, paused }: SceneProps) {
  const [st, setSt] = useState(0);
  usePlay(() => timeline().wait(900).do(() => setSt(1)).wait(1300).do(() => setSt(2)).wait(1300).do(() => setSt(3)).end(2600), () => setSt(0), paused);
  const posts = fr ? ["Collecte des ordures : nouveaux horaires", "Le marché de Riviera rouvre", "Conseil municipal jeudi"] : ["Rubbish collection: new times", "Riviera market reopens", "Council meeting on Thursday"];
  return (
    <Frame>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <Seal size={30} />
        <span className="min-w-0 flex-1"><b className="block text-[12px]">{OFFICE}</b><span className="text-[10px] text-muted">{HANDLE} · <b className="text-ink">12,4 k</b> {fr ? "abonnés" : "followers"}</span></span>
        <span className="text-right text-[9.5px] font-semibold leading-tight text-muted">{fr ? "Titulaire" : "Holder"}<br /><b className="text-[11px] text-ink">{st >= 2 ? "Mariam Bamba" : "Paul N'Dri"}</b></span>
      </div>
      <div className="relative mx-3 mt-2 h-[64px]">
        {posts.map((p, i) => (
          <div key={p} className="absolute inset-x-0 rounded-lg bg-paper px-2 py-1 text-[10.5px] font-semibold transition-all duration-700" style={{ top: st >= 1 ? 70 : i * 21, opacity: st >= 1 ? 0 : 1, transform: st >= 1 ? "scale(.7)" : "none", transitionDelay: `${i * 90}ms` }}>{p}</div>
        ))}
        {st >= 2 && <p className="gx-in absolute inset-x-0 top-5 text-center text-[11px] font-semibold text-muted">{fr ? "Un nouveau mandat commence ici." : "A new term starts here."}</p>}
      </div>
      <div className={`mx-3 flex items-center gap-2 rounded-xl border border-line px-2.5 py-1.5 transition-all duration-500 ${st >= 1 ? "opacity-100" : "opacity-0"}`}>
        <I.clock className="h-3.5 w-3.5 text-muted" />
        <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold">{fr ? "Mandats précédents" : "Previous terms"} · Paul N&apos;Dri · 2018–2026</span>
        <span className="text-[10px] text-muted">214 →</span>
      </div>
      {st >= 3 && <p className="gx-in absolute bottom-1.5 left-3 right-3 text-center text-[9.5px] font-bold text-green-deep">{fr ? "Archives publiques · appareils de l'ancienne équipe déconnectés" : "Public archive · old team's devices signed out"}</p>}
    </Frame>
  );
}

/** The invitation reaches the member: accept, then work for the account. */
export function AcceptDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [st, setSt] = useState(0);
  usePlay(
    () => timeline().wait(400).do(() => setSt(1)).wait(900).tap(setF, 196, 92, () => setSt(2)).hide(setF).wait(1200).tap(setF, 150, 138, () => setSt(3)).hide(setF).end(1800),
    () => { setSt(0); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <Strip fr={fr} on={st === 3} />
      <div className={`mx-3 mt-3 flex items-start gap-2 rounded-xl bg-card px-2.5 py-2 shadow-sm transition-all duration-500 ${st >= 1 ? "translate-y-0 opacity-100" : "-translate-y-4 opacity-0"} ${st === 3 ? "mt-9" : ""}`}>
        <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep"><I.people className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1 text-[11px] leading-snug"><b>{OFFICE}</b> {fr ? "vous invite dans son équipe, comme contributrice." : "invites you to its team, as a contributor."}</span>
      </div>
      {st < 3 && (
        <div className={`mt-2 flex justify-end gap-1.5 px-3 transition-opacity duration-300 ${st >= 1 ? "opacity-100" : "opacity-0"}`}>
          <span className="rounded-full bg-paper px-3 py-1.5 text-[11px] font-bold text-muted">{fr ? "Refuser" : "Decline"}</span>
          <Btn>{st >= 2 ? <><I.check className="h-3 w-3" />{fr ? "Acceptée" : "Accepted"}</> : fr ? "Accepter" : "Accept"}</Btn>
        </div>
      )}
      {st >= 2 && st < 3 && (
        <div className="gx-in absolute bottom-3 left-3 right-3 flex items-center justify-center gap-1.5 rounded-full border border-green/40 bg-green-soft py-1.5 text-[11px] font-bold text-green-deep"><Seal size={16} />{fr ? "Agir pour ce compte" : "Act for this account"}</div>
      )}
      <FingerDot f={f} />
    </Frame>
  );
}

/** Posting for the office: the strip says who speaks; the post goes out in the office's name, signed in the log. */
export function ComposeAsDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [txt, setTxt] = useState("");
  const [sent, setSent] = useState(false);
  const line = fr ? "Coupure d'eau samedi de 8 h à 12 h à Angré." : "Water cut on Saturday 8 am to noon in Angré.";
  usePlay(
    () => timeline().wait(500).type(setTxt, line, 34).tap(setF, 256, 92, () => setSent(true)).hide(setF).end(2600),
    () => { setTxt(""); setSent(false); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <Strip fr={fr} on />
      {!sent ? (
        <div className="px-3 pt-9">
          <div className="flex items-start gap-2">
            <Seal size={26} />
            <p className="min-h-[38px] flex-1 text-[11.5px] leading-snug">{txt}<span className="gx-caret" /></p>
          </div>
          <div className="mt-1 flex justify-end"><Btn on={txt.length > 10}>{fr ? "Publier" : "Post"}</Btn></div>
        </div>
      ) : (
        <div className="gx-in px-3 pt-9">
          <div className="flex items-start gap-2 rounded-xl bg-paper px-2 py-1.5">
            <Seal size={24} />
            <span className="min-w-0 flex-1 text-[11px] leading-snug"><b>{OFFICE}</b> <span className="text-muted">{HANDLE} · {fr ? "à l'instant" : "now"}</span><br />{line}</span>
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 text-[10px] text-muted"><I.clipboard className="h-3.5 w-3.5" />{fr ? "Journal de l'équipe : « Awa Koné a publié »" : "Team log: “Awa Koné posted”"}</p>
        </div>
      )}
      <FingerDot f={f} />
    </Frame>
  );
}

/** The holder links their personal account: two accounts, one tied to the other in public. */
export function LinkDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [pick, setPick] = useState(-1);
  const [linked, setLinked] = useState(false);
  usePlay(
    () => timeline().wait(500).tap(setF, 150, 72, () => setPick(1)).wait(300).tap(setF, 252, 146, () => setLinked(true)).hide(setF).end(2600),
    () => { setPick(-1); setLinked(false); setF(FINGER); },
    paused,
  );
  const opts = fr ? ["Le compte de la fonction", "Relier mon compte personnel"] : ["The office's account", "Link my personal account"];
  return (
    <Frame>
      {!linked ? (
        <>
          <p className="px-3 pt-2.5 text-[11px] font-bold">{fr ? "Paramètres › Vérification" : "Settings › Verification"}</p>
          <div className="mt-1.5 space-y-1.5 px-3">
            {opts.map((o, i) => (
              <div key={o} className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition-all ${pick === i ? "border-green bg-green-soft" : "border-line"}`}>
                <span className={`h-3.5 w-3.5 flex-none rounded-full border-2 ${pick === i ? "border-green bg-green" : "border-line"}`} />
                {o}
              </div>
            ))}
          </div>
          <div className="absolute bottom-2.5 right-3"><Btn on={pick === 1}>{fr ? "Envoyer la demande" : "Send the request"}</Btn></div>
        </>
      ) : (
        <div className="gx-in px-3 pt-3">
          <div className="flex items-center gap-2">
            <Face name="Paul N'Dri" size={32} tone={1} />
            <span className="min-w-0 flex-1"><b className="block text-[12px]">Paul N&apos;Dri</b><span className="text-[10px] text-muted">@paulndri · {fr ? "compte personnel" : "personal account"}</span></span>
          </div>
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-green/30 bg-green-soft px-2.5 py-1.5">
            <I.landmark className="h-4 w-4 text-green-deep" />
            <span className="text-[10.5px] font-bold text-green-deep">{fr ? "Titulaire de la fonction · Maire de Cocody" : "Holder of the office · Mayor of Cocody"}</span>
          </div>
          <p className="mt-1.5 text-[10px] leading-snug text-muted">{fr ? "Vos abonnés et vos messages restent à vous. Le compte de la fonction reste à la mairie." : "Your followers and messages stay yours. The office's account stays with the town hall."}</p>
        </div>
      )}
      <FingerDot f={f} />
    </Frame>
  );
}

/** Two accounts side by side: what belongs to the person, what belongs to the office. */
export function TwoAccountsDemo({ fr, paused }: SceneProps) {
  const [n, setN] = useState(0);
  usePlay(() => { const tl = timeline().wait(300); for (let i = 1; i <= 4; i++) tl.do(() => setN(i)).wait(500); return tl.end(2600); }, () => setN(0), paused);
  const mine = fr ? ["Vos abonnés", "Vos messages privés", "Vos appels et directs", "Vos réglages"] : ["Your followers", "Your private messages", "Your calls and lives", "Your settings"];
  const office = fr ? ["Ses abonnés", "Ses messages", "Ses publications", "Son journal d'équipe"] : ["Its followers", "Its messages", "Its posts", "Its team log"];
  return (
    <Frame>
      <div className="grid grid-cols-2 gap-2 px-3 pt-2.5">
        {[{ head: <><Face name="Awa Koné" size={22} tone={3} /><b className="text-[11px]">{fr ? "Vous" : "You"}</b></>, items: mine, tone: "bg-paper" }, { head: <><Seal size={22} /><b className="truncate text-[11px]">{OFFICE}</b></>, items: office, tone: "bg-green-soft" }].map((c, k) => (
          <div key={k} className={`rounded-xl ${c.tone} px-2 py-2`}>
            <div className="flex items-center gap-1.5">{c.head}</div>
            <ul className="mt-1.5 space-y-1">
              {c.items.map((x, i) => <li key={x} className={`flex items-center gap-1 text-[10px] font-semibold transition-all duration-300 ${i < n ? "translate-x-0 opacity-100" : "-translate-x-2 opacity-0"}`}><I.check className="h-3 w-3 text-green-deep" />{x}</li>)}
            </ul>
          </div>
        ))}
      </div>
      <p className="px-3 pt-2 text-center text-[10px] font-semibold text-muted">{fr ? "Jamais mélangés : la bande verte dit pour qui vous agissez." : "Never mixed: the green strip says who you act for."}</p>
    </Frame>
  );
}
