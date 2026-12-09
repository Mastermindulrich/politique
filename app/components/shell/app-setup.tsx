"use client";

import { useEffect, useState } from "react";
import { haptic } from "@/lib/haptics";
import { enableNativePush, isNativeApp, nativePushState, pushDiagnostics, reportNative } from "@/lib/native";
import { DEFAULT_PREFS, callsRing, toPrefs, type Prefs } from "@/lib/notify";
import { updateNotificationPrefs } from "@/lib/notify-actions";
import { browserClient } from "@/lib/supabase/lazy";
import { SETUP_DONE } from "@/lib/guide";
import { LangSwitch } from "../lang-switch";

/**
 * First launch of the iPhone and Android apps: one screen that walks the member through
 * everything calls and notifications need (Ulrich, 2026-12-04). Notifications (which also saves
 * this phone on our servers, without which nothing reaches a closed app), the microphone and the
 * camera, then the few preferences that decide how they are reached.
 *
 * Shown once per install. The key carries a version so every tester who already had the app sees
 * it once too; bump it if the screen gains a step everyone must go through.
 */
const DONE_KEY = "app-setup-v1";
const OPEN_EVENT = "politique:app-setup";

/** Opens the setup screen again, from Paramètres > Notifications. */
export function openAppSetup() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

type Step = "idle" | "busy" | "ok" | "denied";

const copy = {
  fr: {
    title: "Réglez vos appels et notifications",
    lead: "Deux minutes pour que vos appels sonnent et que vos messages arrivent, même quand POLITIQUE est fermé.",
    notif: "Notifications",
    notifHelp: "Messages, appels entrants, réponses. Indispensable pour que votre téléphone sonne quand l'app est fermée.",
    mic: "Micro",
    micHelp: "Pour parler pendant les appels vocaux et vidéo.",
    cam: "Caméra",
    camHelp: "Pour les appels vidéo. Vous pourrez toujours la couper pendant un appel.",
    allow: "Autoriser",
    allowed: "Autorisé",
    denied: "Refusé : à changer dans Réglages > POLITIQUE",
    prefs: "Vos préférences",
    calls: "Appels et messages sur ce téléphone",
    callsHelp: "Faire sonner ce téléphone et afficher les messages, même app fermée.",
    sound: "Son dans l'app",
    soundHelp: "Un petit son quand quelque chose arrive pendant que l'app est ouverte.",
    previews: "Aperçu des messages",
    previewsHelp: "Afficher le texte des messages dans les notifications.",
    who: "Seules les personnes que vous suivez peuvent vous appeler. Tout le monde peut vous écrire.",
    saved: "Ce téléphone est enregistré : vos appels sonneront même app fermée.",
    notSaved: "Ce téléphone n'a pas encore pu s'enregistrer. Vérifiez la connexion, puis réessayez.",
    done: "Terminer",
    lang: "Langue de l'application",
    langHelp: "Tout POLITIQUE reste dans cette langue jusqu'à ce que vous la changiez dans Paramètres.",
  },
  en: {
    title: "Set up calls and notifications",
    lead: "Two minutes so your calls ring and your messages arrive, even when POLITIQUE is closed.",
    notif: "Notifications",
    notifHelp: "Messages, incoming calls, replies. Needed for your phone to ring when the app is closed.",
    mic: "Microphone",
    micHelp: "To talk during voice and video calls.",
    cam: "Camera",
    camHelp: "For video calls. You can always turn it off during a call.",
    allow: "Allow",
    allowed: "Allowed",
    denied: "Denied: change it in Settings > POLITIQUE",
    prefs: "Your preferences",
    calls: "Calls and messages on this phone",
    callsHelp: "Ring this phone and show messages, even with the app closed.",
    sound: "Sound in the app",
    soundHelp: "A short sound when something arrives while the app is open.",
    previews: "Message previews",
    previewsHelp: "Show the text of messages in notifications.",
    who: "Only people you follow can call you. Anyone can message you.",
    saved: "This phone is registered: your calls will ring even with the app closed.",
    notSaved: "This phone could not register yet. Check the connection, then try again.",
    done: "Done",
    lang: "App language",
    langHelp: "All of POLITIQUE stays in this language until you change it in Settings.",
  },
};

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <span className="switch relative inline-flex h-7 w-12 flex-none items-center">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        onChange={(e) => {
          haptic("selection");
          onChange(e.target.checked);
        }}
        className="peer absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none rounded-full bg-line transition-colors duration-150 checked:bg-green"
      />
      <span aria-hidden="true" className="switch-thumb pointer-events-none absolute top-0.5 h-6 w-6 translate-x-0.5 rounded-full bg-white shadow transition-transform duration-150 peer-checked:translate-x-[22px]" />
    </span>
  );
}

async function askMedia(kind: "audio" | "video"): Promise<Step> {
  try {
    const s = await navigator.mediaDevices.getUserMedia(kind === "audio" ? { audio: true } : { video: true });
    s.getTracks().forEach((t) => t.stop());
    return "ok";
  } catch {
    return "denied";
  }
}

async function mediaState(kind: "microphone" | "camera"): Promise<Step> {
  try {
    const r = await navigator.permissions?.query({ name: kind as PermissionName });
    return r?.state === "granted" ? "ok" : r?.state === "denied" ? "denied" : "idle";
  } catch {
    return "idle";
  }
}

export function AppSetup({ viewerId, lang }: { viewerId: string; lang: "fr" | "en" }) {
  const t = copy[lang];
  const [open, setOpen] = useState(false);
  const [notif, setNotif] = useState<Step>("idle");
  const [mic, setMic] = useState<Step>("idle");
  const [cam, setCam] = useState<Step>("idle");
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [registered, setRegistered] = useState<boolean | null>(null);

  useEffect(() => {
    if (!isNativeApp()) return;
    const show = () => {
      setOpen(true);
      setRegistered(null);
      reportNative("setup-shown");
      void nativePushState().then((s) => setNotif(s === "on" ? "ok" : s === "denied" ? "denied" : "idle"));
      void mediaState("microphone").then(setMic);
      void mediaState("camera").then(setCam);
      void browserClient()
        .then((supabase) => supabase.from("notification_prefs").select("*").eq("user_id", viewerId).maybeSingle())
        .then(({ data }: { data: Prefs | null }) => data && setPrefs(toPrefs(data)));
    };
    window.addEventListener(OPEN_EVENT, show);
    let done = true;
    try {
      done = Boolean(localStorage.getItem(DONE_KEY));
    } catch {}
    if (!done) show();
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, [viewerId]);

  if (!open) return null;

  const savePrefs = (next: Prefs) => {
    setPrefs(next);
    void updateNotificationPrefs(next).then(() => window.dispatchEvent(new CustomEvent("politique:prefs", { detail: { sound: next.sound, prefs: next, from: "setup" } }))).catch(() => undefined);
  };

  const allowNotif = async () => {
    setNotif("busy");
    const s = await enableNativePush();
    setNotif(s === "on" ? "ok" : s === "denied" ? "denied" : "idle");
    const last = pushDiagnostics();
    setRegistered(Boolean(last?.saved));
  };

  const finish = () => {
    try {
      localStorage.setItem(DONE_KEY, String(Date.now()));
    } catch {}
    reportNative("setup-done", { notif, mic, cam, push_messages: callsRing(prefs) });
    haptic("success");
    setOpen(false);
    // The guides wait for this screen before they offer themselves (app/components/guide).
    window.dispatchEvent(new Event(SETUP_DONE));
  };

  const row = (title: string, help: string, state: Step, onAllow: () => void) => (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-[13px] text-muted">{state === "denied" ? t.denied : help}</p>
      </div>
      {state === "ok" ? (
        <span className="flex-none rounded-full bg-green-soft px-3 py-1.5 text-[13px] font-semibold text-green-deep">{t.allowed}</span>
      ) : (
        <button type="button" onClick={onAllow} disabled={state === "busy"} className="flex-none rounded-full bg-green px-4 py-2 text-[14px] font-semibold text-white active:scale-95 disabled:opacity-50">
          {t.allow}
        </button>
      )}
    </li>
  );

  const pref = (title: string, help: string, checked: boolean, onChange: (v: boolean) => void) => (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-[13px] text-muted">{help}</p>
      </div>
      <Toggle checked={checked} onChange={onChange} label={title} />
    </li>
  );

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="app-setup-title" className="fixed inset-0 z-[80] flex flex-col bg-card">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col overflow-y-auto px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-[calc(env(safe-area-inset-top)+24px)]">
        <span className="flag" aria-hidden="true"><span /><span /><span /></span>
        <h1 id="app-setup-title" className="mt-4 font-display text-[26px] font-bold leading-tight">{t.title}</h1>
        <p className="mt-2 text-[15px] text-muted">{t.lead}</p>

        {/* Asked once, up front: the account may have been made on the website in another language
            than this phone's, and from here on every screen and notification follows it. */}
        <div className="mt-5 flex items-center justify-between gap-3 rounded-xl bg-bg p-3">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold">{t.lang}</p>
            <p className="text-[13px] text-muted">{t.langHelp}</p>
          </div>
          <LangSwitch lang={lang} className="flex-none" />
        </div>

        <ul className="mt-3 divide-y divide-line">
          {row(t.notif, t.notifHelp, notif, () => void allowNotif())}
          {row(t.mic, t.micHelp, mic, () => {
            setMic("busy");
            void askMedia("audio").then(setMic);
          })}
          {row(t.cam, t.camHelp, cam, () => {
            setCam("busy");
            void askMedia("video").then(setCam);
          })}
        </ul>
        {registered !== null && <p className={`mt-2 text-[13px] font-medium ${registered ? "text-green-deep" : "text-orange"}`}>{registered ? t.saved : t.notSaved}</p>}

        <h2 className="mt-6 text-[13px] font-semibold uppercase tracking-wide text-muted">{t.prefs}</h2>
        <ul className="divide-y divide-line">
          {pref(t.calls, t.callsHelp, callsRing(prefs), (v) => savePrefs({ ...prefs, inapp: { ...prefs.inapp, calls: v || prefs.inapp.calls }, push: { ...prefs.push, calls: v } }))}
          {pref(t.sound, t.soundHelp, prefs.sound, (v) => savePrefs({ ...prefs, sound: v }))}
          {pref(t.previews, t.previewsHelp, prefs.previews, (v) => savePrefs({ ...prefs, previews: v }))}
        </ul>
        <p className="mt-3 rounded-xl bg-bg p-3 text-[13px] text-muted">{t.who}</p>

        <div className="mt-auto flex flex-col gap-2 pt-6">
          <button type="button" onClick={finish} className="w-full rounded-full bg-ink py-3.5 text-[16px] font-semibold text-card active:scale-[0.98]">
            {t.done}
          </button>
        </div>
      </div>
    </div>
  );
}
