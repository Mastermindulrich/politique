"use client";

import { useState } from "react";
import { I } from "../ui/icons";
import { CallIcons } from "../call/call-parts";
import { At, Face, FINGER, FingerDot, timeline, useFinger, usePlay } from "./sim";
import type { SceneProps } from "./scenes";
import { guidePhoto } from "@/lib/guide-photos";

/**
 * Small films inside the tour's cards: how to do each thing the app expects of a member, played
 * by a finger on a simplified copy of the real screen. All 300 × 168 points.
 */

/** Every film is drawn on this fixed canvas; the tour scales it to the room it has. */
export const DEMO_W = 300;
export const DEMO_H = 168;

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="relative h-[168px] w-[300px] overflow-hidden rounded-2xl border border-line bg-bg text-left text-ink shadow-sm">{children}</div>;
}

function Btn({ on = true, children, className = "" }: { on?: boolean; children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold transition-all duration-300 ${on ? "bg-green text-white" : "bg-green/35 text-white"} ${className}`}>{children}</span>;
}

/** Interpeller: open an official's page, ask, others join in. */
export function InterpelDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [form, setForm] = useState(false);
  const [q, setQ] = useState("");
  const [sent, setSent] = useState(false);
  const [n, setN] = useState(1);
  const line = fr ? "Quand le marché de Riviera sera-t-il rénové ?" : "When will Riviera market be renovated?";
  usePlay(
    () => {
      const tl = timeline().wait(500).tap(setF, 238, 46, () => setForm(true)).hide(setF).type(setQ, line, 40).wait(300).tap(setF, 238, 140, () => setSent(true)).hide(setF).wait(400);
      for (let i = 2; i <= 48; i += 3) tl.do(() => setN(i)).wait(70);
      return tl.end(1800);
    },
    () => { setForm(false); setQ(""); setSent(false); setN(1); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <Face name="Paul N'Dri" size={34} tone={1} />
        <span className="min-w-0 flex-1"><b className="block text-[12px]">Paul N&apos;Dri</b><span className="text-[10.5px] text-muted">{fr ? "Maire de Cocody" : "Mayor of Cocody"}</span></span>
        <Btn>{fr ? "Interpeller" : "Ask"}</Btn>
      </div>
      {!sent ? (
        <div className="px-3 pt-2 transition-opacity duration-300" style={{ opacity: form ? 1 : 0.35 }}>
          <p className="text-[10px] font-semibold text-muted">{fr ? "Votre question, en une phrase" : "Your question, in one sentence"}</p>
          <p className="mt-1 min-h-[38px] rounded-xl border border-line bg-card px-2.5 py-1.5 text-[12px] font-semibold leading-snug">{q}{form && <span className="gx-caret" />}</p>
          <div className="mt-2 flex justify-end"><Btn on={q.length > 12}>{fr ? "Publier l'interpellation" : "Publish"}</Btn></div>
        </div>
      ) : (
        <div className="gx-in px-3 pt-2.5">
          <p className="text-[12.5px] font-bold leading-snug">{line}</p>
          <div className="mt-2 flex items-center gap-2">
            <span className="flex h-10 w-12 flex-none flex-col items-center justify-center rounded-xl border border-line text-[14px] font-extrabold tabular-nums text-green-deep">{n}</span>
            <span className="text-[11px] leading-snug text-muted">{fr ? "personnes attendent une réponse. Les voisins touchent « Moi aussi »." : "people are waiting for an answer. Neighbours tap “Me too”."}</span>
          </div>
          <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-orange-soft px-2 py-0.5 text-[10px] font-bold text-orange">{fr ? "En attente de réponse" : "Awaiting answer"}</p>
        </div>
      )}
      <FingerDot f={f} />
    </Frame>
  );
}

/** Signaler: category, photo, place, sent; then the status moves until it's fixed. */
export function ReportDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [cat, setCat] = useState(-1);
  const [photo, setPhoto] = useState(false);
  const [place, setPlace] = useState("");
  const [stage, setStage] = useState(-1);
  const cats = fr ? ["🕳️ Route", "💡 Éclairage", "🗑️ Ordures"] : ["🕳️ Road", "💡 Lights", "🗑️ Rubbish"];
  const stages = fr ? ["Signalé", "Pris en charge", "Résolu"] : ["Reported", "Being handled", "Fixed"];
  usePlay(
    () =>
      timeline()
        .wait(500)
        .tap(setF, 40, 30, () => setCat(0))
        .tap(setF, 30, 74, () => setPhoto(true))
        .hide(setF)
        .type(setPlace, fr ? "Carrefour de la Riviera 2" : "Riviera 2 crossroads", 45)
        .tap(setF, 255, 74, () => setStage(0))
        .hide(setF)
        .wait(1000)
        .do(() => setStage(1))
        .wait(1100)
        .do(() => setStage(2))
        .end(2000),
    () => { setCat(-1); setPhoto(false); setPlace(""); setStage(-1); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <div className="flex gap-1.5 px-3 pt-3">
        {cats.map((c, i) => <span key={c} className={`rounded-full px-2.5 py-1 text-[10.5px] font-bold transition-all ${i === cat ? "scale-105 bg-orange text-white" : "bg-paper"}`}>{c}</span>)}
      </div>
      <div className="mt-2.5 flex items-center gap-2 px-3">
        <span className={`flex h-12 w-12 flex-none items-center justify-center rounded-xl transition-all duration-500 ${photo ? "" : "border border-dashed border-line"}`} style={photo ? { background: guidePhoto("photo-nid-de-poule") ? `center / cover url(${guidePhoto("photo-nid-de-poule")})` : "linear-gradient(150deg,#8a6a4a,#3a2a1c)" } : undefined}>
          {photo ? (guidePhoto("photo-nid-de-poule") ? null : <span className="h-4 w-6 rounded-full bg-[#1a120c]/70" />) : <I.camera className="h-5 w-5 text-muted" />}
        </span>
        <span className="min-w-0 flex-1 rounded-xl border border-line bg-card px-2 py-1.5 text-[11px]"><span className="flex items-center gap-1"><I.pin className="h-3 w-3 text-green-deep" />{place || <span className="text-muted">{fr ? "Où ?" : "Where?"}</span>}</span></span>
        <Btn on={place.length > 5}>{fr ? "Envoyer" : "Send"}</Btn>
      </div>
      <div className="mt-3 flex items-center gap-1 px-3">
        {stages.map((s, i) => (
          <div key={s} className="flex flex-1 items-center gap-1">
            <span className={`flex h-5 w-5 flex-none items-center justify-center rounded-full text-[10px] font-bold transition-all duration-500 ${i <= stage ? "scale-110 bg-green text-white" : "bg-paper text-muted"}`}>{i <= stage ? <I.check className="h-3 w-3" /> : i + 1}</span>
            <span className={`truncate text-[10px] font-semibold ${i <= stage ? "text-green-deep" : "text-muted"}`}>{s}</span>
          </div>
        ))}
      </div>
      <p className="px-3 pt-2 text-[10px] text-muted">{fr ? "La mairie le voit, et vous êtes prévenu à chaque étape." : "The town hall sees it, and you're told at every step."}</p>
      <FingerDot f={f} />
    </Frame>
  );
}

/** Ideas: neighbours back the best ones. */
export function IdeaDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [votes, setVotes] = useState([31, 18, 9]);
  const [mine, setMine] = useState(-1);
  const ideas = fr ? ["Un terrain de basket à Blockhauss", "Des lampadaires solaires rue des Jardins", "Un marché bio le samedi"] : ["A basketball court in Blockhauss", "Solar street lights on Jardins street", "A Saturday organic market"];
  usePlay(
    () => {
      const tl = timeline().wait(600).tap(setF, 262, 74, () => { setMine(1); setVotes((v) => [v[0], v[1] + 1, v[2]]); }).hide(setF).wait(300);
      for (let i = 0; i < 16; i++) tl.do(() => setVotes((v) => [v[0] + (i % 3 === 0 ? 1 : 0), v[1] + 1, v[2]])).wait(110);
      return tl.end(1800);
    },
    () => { setVotes([31, 18, 9]); setMine(-1); setF(FINGER); },
    paused,
  );
  const order = [0, 1, 2].sort((a, b) => votes[b] - votes[a]);
  return (
    <Frame>
      <p className="px-3 pt-2.5 text-[10.5px] font-bold uppercase tracking-wide text-orange">💡 {fr ? "Boîte à idées · Cocody" : "Idea box · Cocody"}</p>
      <div className="relative mt-1.5 h-[120px] px-3">
        {[0, 1, 2].map((k) => {
          const pos = order.indexOf(k);
          return (
            <div key={k} className="absolute inset-x-3 flex items-center gap-2 rounded-xl border border-line bg-card px-2.5 py-2 transition-all duration-500" style={{ top: pos * 40 }}>
              <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold">{ideas[k]}</span>
              <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums transition-colors ${mine === k ? "bg-green text-white" : "bg-paper"}`}>▲ {votes[k]}</span>
            </div>
          );
        })}
      </div>
      <FingerDot f={f} />
    </Frame>
  );
}

/** The monthly barometer: one vote, results by commune. */
export function BaroDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [pick, setPick] = useState(-1);
  const [show, setShow] = useState(false);
  const opts: [string, number][] = fr ? [["Oui, nettement", 46], ["Un peu", 31], ["Non", 23]] : [["Yes, clearly", 46], ["A little", 31], ["No", 23]];
  usePlay(
    () => timeline().wait(700).tap(setF, 90, 49, () => setPick(0)).tap(setF, 256, 146, () => setShow(true)).hide(setF).end(3200),
    () => { setPick(-1); setShow(false); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <p className="truncate px-3 pt-2.5 text-[12px] font-bold leading-[16px]">{fr ? "Vos routes se sont-elles améliorées ?" : "Have your roads improved this year?"}</p>
      {opts.map(([l, p], i) => (
        <div key={l} className={`absolute inset-x-3 flex h-[26px] items-center overflow-hidden rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${i === pick ? "border-green" : "border-line"}`} style={{ top: 36 + i * 31 }}>
          <span className="absolute inset-y-0 left-0 bg-green-soft transition-all duration-700" style={{ width: show ? `${p}%` : 0 }} />
          <span className="relative flex w-full justify-between"><span>{l}</span>{show && <b className="tabular-nums">{fr ? `${p} %` : `${p}%`}</b>}</span>
        </div>
      ))}
      <At x={256} y={146} w={64} h={26}><Btn on={pick >= 0}>{show ? (fr ? "Merci !" : "Thanks!") : fr ? "Voter" : "Vote"}</Btn></At>
      <p className="absolute left-3 top-[139px] text-[10px] text-muted">{fr ? "Personne ne voit votre vote" : "Nobody sees your vote"}</p>
      <FingerDot f={f} />
    </Frame>
  );
}

/** Promises: tracked from announced to kept. */
export function PromiseDemo({ fr, paused }: SceneProps) {
  const [s, setS] = useState(0);
  const steps = fr ? ["Annoncée", "En cours", "Tenue"] : ["Announced", "In progress", "Kept"];
  usePlay(() => timeline().wait(900).do(() => setS(1)).wait(1300).do(() => setS(2)).end(2500), () => setS(0), paused);
  return (
    <Frame>
      <div className="flex items-center gap-2 px-3 pt-3">
        <Face name="Fanta Cissé" size={30} />
        <span className="min-w-0"><b className="block text-[11.5px]">Fanta Cissé</b><span className="text-[10px] text-muted">{fr ? "Députée" : "MP"}</span></span>
      </div>
      <p className="px-3 pt-2 text-[12.5px] font-bold leading-snug">« {fr ? "Un centre de santé à Anono avant fin 2026" : "A health centre in Anono before end 2026"} »</p>
      <div className="mx-3 mt-3 h-2 overflow-hidden rounded-full bg-paper"><span className="block h-full rounded-full bg-green transition-all duration-700" style={{ width: `${(s + 1) * 33.4}%` }} /></div>
      <div className="mt-1.5 flex justify-between px-3 text-[10px] font-bold">{steps.map((x, i) => <span key={x} className={i <= s ? "text-green-deep" : "text-muted"}>{x}</span>)}</div>
      <p className="px-3 pt-2 text-[10px] text-muted">{fr ? "Chaque étape avec sa source." : "Every step with its source."}</p>
    </Frame>
  );
}

/** Démarches: the steps, what to bring, a reminder before your papers expire. */
export function StepsDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [done, setDone] = useState(0);
  const [bell, setBell] = useState(false);
  const items = fr ? ["Pré-enrôlement en ligne", "Rendez-vous au centre", "Photo et empreintes", "Retrait de la carte"] : ["Pre-enrol online", "Appointment at the centre", "Photo and fingerprints", "Collect the card"];
  usePlay(
    () => {
      const tl = timeline().wait(500);
      for (let i = 1; i <= 4; i++) tl.do(() => setDone(i)).wait(520);
      return tl.tap(setF, 240, 146, () => setBell(true)).hide(setF).end(2000);
    },
    () => { setDone(0); setBell(false); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <p className="flex items-center justify-between px-3 pt-2.5 text-[12px] font-bold">{fr ? "Carte nationale d'identité" : "National ID card"}<span className="text-[10px] font-semibold text-muted">{fr ? "5 000 F · 2 sem." : "5,000 F · 2 wks"}</span></p>
      <ul className="mt-1.5 space-y-1 px-3">
        {items.map((x, i) => (
          <li key={x} className="flex items-center gap-2 text-[11px]">
            <span className={`flex h-4 w-4 flex-none items-center justify-center rounded-full transition-all duration-300 ${i < done ? "scale-110 bg-green text-white" : "border border-line"}`}>{i < done && <I.check className="h-2.5 w-2.5" />}</span>
            <span className={i < done ? "font-semibold" : "text-muted"}>{x}</span>
          </li>
        ))}
      </ul>
      <div className="absolute bottom-2.5 right-3"><Btn on className={bell ? "!bg-orange" : ""}><I.clock className="h-3 w-3" />{bell ? (fr ? "Rappel activé" : "Reminder on") : fr ? "Me rappeler" : "Remind me"}</Btn></div>
      <FingerDot f={f} />
    </Frame>
  );
}

/** The library: open a text, find an article, download it. */
export function LibraryDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [open, setOpen] = useState(false);
  const [dl, setDl] = useState(0);
  usePlay(
    () => {
      const tl = timeline().wait(500).tap(setF, 120, 40, () => setOpen(true)).wait(600).tap(setF, 262, 22, () => setDl(1)).hide(setF);
      for (let i = 2; i <= 10; i++) tl.do(() => setDl(i)).wait(120);
      return tl.end(2000);
    },
    () => { setOpen(false); setDl(0); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      {!open ? (
        <div className="space-y-1.5 p-3">
          {(fr ? ["Constitution de 2016", "Code électoral", "Code du travail"] : ["2016 Constitution", "Electoral code", "Labour code"]).map((x, i) => (
            <div key={x} className="flex items-center gap-2 rounded-xl border border-line bg-card px-2.5 py-2">
              <span className={`flex h-8 w-7 flex-none items-center justify-center rounded-md text-white ${["bg-green", "bg-orange", "bg-ink"][i]}`}><I.book className="h-3.5 w-3.5" /></span>
              <b className="text-[11.5px]">{x}</b>
            </div>
          ))}
        </div>
      ) : (
        <div className="gx-scene-in p-3">
          <div className="flex items-center justify-between">
            <b className="text-[12px]">{fr ? "Constitution de 2016" : "2016 Constitution"}</b>
            <span className="flex items-center gap-1 rounded-full bg-paper px-2 py-1 text-[10px] font-bold"><I.download className="h-3 w-3" />{dl >= 10 ? "PDF ✓" : dl ? `${dl * 10} %` : "PDF"}</span>
          </div>
          <p className="mt-2 text-[10px] font-bold uppercase tracking-wide text-orange">{fr ? "Article 1" : "Article 1"}</p>
          <p className="text-[11px] leading-snug">{fr ? "L'État de Côte d'Ivoire reconnaît les libertés, les droits fondamentaux et les devoirs proclamés dans la présente Constitution…" : "The State of Côte d'Ivoire recognises the freedoms, fundamental rights and duties set out in this Constitution…"}</p>
          <p className="mt-1.5 text-[10px] text-muted">{fr ? "Lien vers le texte officiel · PDF à télécharger" : "Link to the official text · PDF to download"}</p>
        </div>
      )}
      <FingerDot f={f} />
    </Frame>
  );
}

/** Publishing: the text types itself, a commune and a photo go on, it is sent and the reactions arrive. */
export function ComposeDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState(false);
  const [sent, setSent] = useState(false);
  const [likes, setLikes] = useState(0);
  const line = fr ? "Le marché de Cocody rouvre lundi ! Merci à la mairie 👏" : "Cocody market reopens Monday! Thanks to the town hall 👏";
  usePlay(
    () => {
      const tl = timeline().wait(400).type(setText, line, 38).tap(setF, 60, 146, () => setPhoto(true)).tap(setF, 258, 146, () => setSent(true)).hide(setF).wait(400);
      for (let i = 1; i <= 14; i++) tl.do(() => setLikes(i)).wait(90);
      return tl.end(1900);
    },
    () => { setText(""); setPhoto(false); setSent(false); setLikes(0); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <div className="absolute left-3 top-3"><Face name="Awa Traoré" size={30} photo /></div>
      <div className="absolute left-[50px] right-3 top-2.5">
        <p className="text-[11.5px] font-bold">Awa Traoré <span className="font-normal text-muted">@awa{sent ? ` · ${fr ? "à l'instant" : "now"}` : ""}</span></p>
        <p className="mt-0.5 text-[12.5px] leading-snug">{text}{!sent && <span className="gx-caret" />}</p>
        <div className="mt-1.5 flex items-center gap-1.5">
          <span className="rounded-lg transition-all duration-500" style={{ width: photo ? 76 : 0, height: photo ? 44 : 0, opacity: photo ? 1 : 0, background: guidePhoto("photo-marche") ? `center / cover url(${guidePhoto("photo-marche")})` : "linear-gradient(160deg,#f2a14a,#3a8f6a)" }} />
          {photo && <span className="gx-pop flex items-center gap-1 rounded-full bg-green-soft px-2 py-0.5 text-[10px] font-bold text-green-deep"><I.pin className="h-3 w-3" />Cocody</span>}
        </div>
      </div>
      {sent ? (
        <div className="gx-in absolute bottom-2.5 left-[50px] flex items-center gap-5 text-muted">
          <span className="flex items-center gap-1 text-[11px]"><I.reply className="h-3.5 w-3.5" />{Math.floor(likes / 4)}</span>
          <span className="flex items-center gap-1 text-[11px]"><I.repost className="h-3.5 w-3.5" />{Math.floor(likes / 6)}</span>
          <span className={`flex items-center gap-1 text-[11px] font-semibold tabular-nums ${likes ? "text-[#e5484d]" : ""}`}><I.heart className="h-3.5 w-3.5" filled={likes > 0} />{likes}</span>
        </div>
      ) : (
        <>
          <At x={60} y={146} w={24} className="text-green-deep"><I.image className="h-[18px] w-[18px]" /></At>
          <At x={90} y={146} w={24} className="text-green-deep"><I.poll className="h-[18px] w-[18px]" /></At>
          <At x={120} y={146} w={24} className="text-green-deep"><I.pin className="h-[18px] w-[18px]" /></At>
          <At x={258} y={146} w={62} h={26}><Btn on={text.length > 10}>{fr ? "Publier" : "Post"}</Btn></At>
        </>
      )}
      <FingerDot f={f} />
    </Frame>
  );
}

/** A publication and what you can do with it: like, repost, save, and the ⋯ menu. */
export function ReactDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [on, setOn] = useState({ like: false, repost: false, save: false, menu: false });
  const set = (p: Partial<typeof on>) => () => setOn((s) => ({ ...s, ...p }));
  usePlay(
    () =>
      timeline()
        .wait(600)
        .tap(setF, 168, 146, set({ like: true }))
        .wait(250)
        .tap(setF, 104, 146, set({ repost: true }), { glide: 320 })
        .wait(250)
        .tap(setF, 232, 146, set({ save: true }), { glide: 380 })
        .wait(300)
        .tap(setF, 278, 20, set({ menu: true }))
        .hide(setF)
        .end(2600),
    () => { setOn({ like: false, repost: false, save: false, menu: false }); setF(FINGER); },
    paused,
  );
  const menu = fr ? ["Partager", "Envoyer sur WhatsApp", "Proposer une note de contexte", "Signaler"] : ["Share", "Send on WhatsApp", "Propose a context note", "Report"];
  return (
    <Frame>
      <div className="absolute left-3 top-3"><Face name="Paul N'Dri" size={30} tone={1} /></div>
      <div className="absolute left-[50px] right-3 top-2.5">
        <p className="flex items-center gap-1 text-[11.5px] font-bold">Paul N&apos;Dri <span className="flex h-3 w-3 items-center justify-center rounded-full bg-green text-white"><I.check className="h-2 w-2" /></span><span className="font-normal text-muted">· {fr ? "Maire" : "Mayor"}</span></p>
        <p className="mt-0.5 text-[12.5px] leading-snug">{fr ? "Les travaux du boulevard Latrille démarrent lundi. Déviations par la rue des Jardins pendant trois semaines." : "Works on Latrille boulevard start Monday. Diversions via Jardins street for three weeks."}</p>
      </div>
      <At x={278} y={20} w={24} className="text-muted"><I.more className="h-4 w-4" /></At>
      <At x={40} y={146} w={44} h={24} className="gap-1 text-[11px] text-muted"><I.reply className="h-4 w-4" />12</At>
      <At x={104} y={146} w={44} h={24} className={`gap-1 text-[11px] transition-colors ${on.repost ? "font-bold text-green" : "text-muted"}`}><I.repost className="h-4 w-4" />{on.repost ? 6 : 5}</At>
      <At x={168} y={146} w={44} h={24} className={`gap-1 text-[11px] transition-colors ${on.like ? "font-bold text-[#e5484d]" : "text-muted"}`}>
        <span key={String(on.like)} className={`inline-flex ${on.like ? "gx-pop" : ""}`}><I.heart className="h-4 w-4" filled={on.like} /></span>{on.like ? 49 : 48}
      </At>
      <At x={232} y={146} w={44} h={24} className={`transition-colors ${on.save ? "text-green" : "text-muted"}`}><I.bookmark className="h-4 w-4" filled={on.save} /></At>
      <div className="absolute right-2.5 top-[34px] z-10 w-[176px] origin-top-right overflow-hidden rounded-xl border border-line bg-card shadow-xl transition-all duration-300" style={{ opacity: on.menu ? 1 : 0, transform: on.menu ? "none" : "scale(.7)", transitionTimingFunction: "cubic-bezier(.34,1.56,.64,1)" }}>
        {menu.map((m, i) => <p key={m} className={`px-3 py-[6.5px] text-[11px] font-semibold ${i ? "border-t border-line" : ""} ${i === 3 ? "text-[#e5484d]" : ""}`}>{m}</p>)}
      </div>
      <FingerDot f={f} />
    </Frame>
  );
}

/** A private conversation: type, send, the answer arrives, react to it; the call buttons are on top. */
export function ChatDemo({ fr, paused }: SceneProps) {
  const [f, setF] = useFinger();
  const [text, setText] = useState("");
  const [step, setStep] = useState(0);
  const mine = fr ? "Oui, j'y serai ! 👍" : "Yes, I'll be there! 👍";
  usePlay(
    () =>
      timeline()
        .wait(500)
        .type(setText, mine, 60)
        .tap(setF, 278, 148, () => { setStep(1); setText(""); })
        .hide(setF)
        .wait(500)
        .do(() => setStep(2))
        .wait(1300)
        .do(() => setStep(3))
        .wait(500)
        .press(setF, 70, 112, () => setStep(4))
        .wait(350)
        .tap(setF, 62, 86, () => setStep(5), { glide: 260 })
        .hide(setF)
        .wait(700)
        .do(() => setStep(6))
        .end(2200),
    () => { setText(""); setStep(0); setF(FINGER); },
    paused,
  );
  return (
    <Frame>
      <div className="absolute inset-x-0 top-0 flex h-[34px] items-center gap-2 border-b border-line bg-card px-3">
        <Face name="Aya Koné" size={22} tone={2} photo />
        <b className="flex-1 text-[11.5px]">Aya Koné</b>
      </div>
      <At x={246} y={17} w={24} className={`rounded-full text-green-deep transition-all duration-300 ${step === 6 ? "scale-125 bg-green-soft" : ""}`}><CallIcons.phoneOutline className="h-[15px] w-[15px]" /></At>
      <At x={276} y={17} w={24} className={`rounded-full text-green-deep transition-all duration-300 ${step === 6 ? "scale-125 bg-green-soft" : ""}`}><CallIcons.video className="h-[16px] w-[16px]" /></At>
      <p className="absolute left-3 top-[42px] max-w-[70%] rounded-2xl rounded-bl-md bg-paper px-2.5 py-1 text-[11.5px]">{fr ? "Tu viens à la réunion samedi ?" : "Coming to Saturday's meeting?"}</p>
      {step >= 1 && <p className="gx-in absolute right-3 top-[70px] max-w-[70%] rounded-2xl rounded-br-md bg-green px-2.5 py-1 text-[11.5px] text-white">{mine}</p>}
      {step === 2 && <p className="gx-in absolute left-3 top-[100px] flex gap-1 rounded-2xl bg-paper px-2.5 py-2">{[0, 1, 2].map((i) => <i key={i} className="typing-dot block h-1.5 w-1.5 rounded-full bg-muted" style={{ animationDelay: `${i * 0.15}s` }} />)}</p>}
      {step >= 3 && (
        <p className="gx-in absolute left-3 top-[100px] rounded-2xl rounded-bl-md bg-paper px-2.5 py-1 text-[11.5px]">
          {fr ? "Super, à samedi ! 🎉" : "Great, see you Saturday! 🎉"}
          {step >= 5 && <span className="gx-pop absolute -bottom-2 right-1 rounded-full border border-line bg-card px-1 text-[10px] leading-[1.5]">❤️</span>}
        </p>
      )}
      <div className="absolute left-3 top-[72px] z-10 flex gap-1.5 rounded-full border border-line bg-card px-2 py-1 text-[15px] leading-none shadow-lg transition-all duration-200" style={{ opacity: step === 4 ? 1 : 0, transform: step === 4 ? "none" : "translateY(8px) scale(.8)" }}>
        {["👍", "❤️", "😂", "😮", "🙏"].map((e) => <span key={e}>{e}</span>)}
      </div>
      <div className="absolute inset-x-3 bottom-2 flex h-[30px] items-center gap-2 rounded-full border border-line bg-card pl-3 pr-1 text-[11.5px]">
        <I.smile className="h-4 w-4 flex-none text-muted" />
        <span className="min-w-0 flex-1 truncate">{text ? <>{text}<span className="gx-caret" /></> : <span className="text-muted">Message</span>}</span>
        <span className={`flex h-[22px] w-[22px] items-center justify-center rounded-full text-white transition-colors ${text ? "bg-green" : "bg-green/35"}`}><I.send className="h-3 w-3" /></span>
      </div>
      {step === 6 && <p className="gx-in absolute right-3 top-[40px] rounded-full bg-ink px-2.5 py-1 text-[9.5px] font-bold text-card">{fr ? "Appel vocal ou vidéo, ici" : "Voice or video call, here"}</p>}
      <FingerDot f={f} />
    </Frame>
  );
}
