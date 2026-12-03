"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { chime } from "@/app/components/notify/notification-center";
import { haptic } from "@/lib/haptics";
import { CATEGORIES, CATEGORY_LABELS, defaultPref, type Category, type Lang, type Prefs } from "@/lib/notify";
import { sendTestNotification, updateNotificationPrefs } from "@/lib/notify-actions";
import { isNativeApp, pushDiagnostics, type PushAttempt } from "@/lib/native";
import { disablePush, enablePush, pushState, type PushState } from "@/lib/push-client";

const copy = {
  fr: {
    device: "Cet appareil",
    on: "Les notifications push sont activées sur cet appareil.",
    off: "Recevez les notifications sur cet appareil, même quand POLITIQUE est fermé.",
    deniedApp: "Les notifications de POLITIQUE sont désactivées sur ce téléphone. Activez-les dans Réglages > Notifications > POLITIQUE, puis revenez ici.",
    denied: "Les notifications sont bloquées par votre navigateur. Autorisez-les dans les réglages du site (icône à gauche de l'adresse), puis rechargez la page.",
    unsupported: "Ce navigateur ne permet pas les notifications push. Essayez Chrome, Edge, Firefox ou Safari récent.",
    unconfigured: "Les notifications push ne sont pas encore disponibles sur le site.",
    ios: "Sur iPhone et iPad, ajoutez d'abord POLITIQUE à votre écran d'accueil : touchez Partager, puis « Sur l'écran d'accueil ». Ouvrez ensuite POLITIQUE depuis l'icône et revenez ici. (iOS 16.4 ou plus récent.)",
    enable: "Activer les notifications",
    disable: "Désactiver sur cet appareil",
    test: "Envoyer un test",
    testSent: "Test envoyé. Il arrive dans quelques secondes.",
    testNone: "Aucun appareil n'a reçu le test. Désactivez puis réactivez les notifications.",
    sound: "Son",
    soundHelp: "Un petit son quand une notification arrive pendant que le site est ouvert.",
    previews: "Aperçu des messages",
    previewsHelp: "Afficher le texte des messages privés dans les notifications push.",
    quiet: "Ne pas déranger",
    quietHelp: "Pas de notification push pendant ces heures (heure d'Abidjan). Tout reste dans l'onglet Notifications.",
    from: "De",
    to: "à",
    types: "Ce qui vous est notifié",
    app: "Dans l'app",
    push: "Push",
    saved: "Enregistré",
    error: "Une erreur s'est produite.",
    checkTitle: "Vérification de cet appareil",
    checkBridge: "Lien avec l'application",
    checkPerm: "Autorisation du téléphone",
    checkToken: "Identifiant reçu d'Apple ou Google",
    checkSaved: "Enregistré sur nos serveurs",
    checkNever: "Jamais tenté",
    checkYes: "Oui",
    checkNo: "Non",
  },
  en: {
    device: "This device",
    on: "Push notifications are on for this device.",
    off: "Get notifications on this device, even when POLITIQUE is closed.",
    deniedApp: "POLITIQUE notifications are turned off on this phone. Turn them on in Settings > Notifications > POLITIQUE, then come back here.",
    denied: "Your browser blocks notifications for this site. Allow them in the site settings (icon left of the address), then reload.",
    unsupported: "This browser does not support push notifications. Try a recent Chrome, Edge, Firefox or Safari.",
    unconfigured: "Push notifications are not available on the site yet.",
    ios: "On iPhone and iPad, first add POLITIQUE to your Home Screen: tap Share, then “Add to Home Screen”. Open POLITIQUE from the icon and come back here. (iOS 16.4 or later.)",
    enable: "Turn on notifications",
    disable: "Turn off on this device",
    test: "Send a test",
    testSent: "Test sent. It arrives in a few seconds.",
    testNone: "No device received the test. Turn notifications off and on again.",
    sound: "Sound",
    soundHelp: "A short sound when a notification arrives while the site is open.",
    previews: "Message previews",
    previewsHelp: "Show the text of direct messages in push notifications.",
    quiet: "Do not disturb",
    quietHelp: "No push notifications during these hours (Abidjan time). Everything stays in the Notifications tab.",
    from: "From",
    to: "to",
    types: "What you are notified about",
    app: "In app",
    push: "Push",
    saved: "Saved",
    error: "Something went wrong.",
    checkTitle: "This device's check",
    checkBridge: "Link to the app",
    checkPerm: "Phone permission",
    checkToken: "Identifier from Apple or Google",
    checkSaved: "Saved on our servers",
    checkNever: "Never attempted",
    checkYes: "Yes",
    checkNo: "No",
  },
};

/**
 * A real checkbox under the paint, so the whole row can be a label: anywhere on the row turns the
 * setting on or off, which is how a phone's own settings behave.
 */
function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <span className="relative inline-flex h-7 w-12 flex-none items-center">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          haptic("selection");
          onChange(e.target.checked);
        }}
        className="peer absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none rounded-full bg-line transition-colors duration-150 checked:bg-green disabled:cursor-default disabled:opacity-40"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0.5 h-6 w-6 translate-x-0.5 rounded-full bg-white shadow transition-transform duration-150 peer-checked:translate-x-[22px] peer-disabled:opacity-40"
      />
    </span>
  );
}

const hours = Array.from({ length: 24 }, (_, h) => h);

export function NotificationSettings({ lang, initial }: { lang: Lang; initial: Prefs }) {
  const t = copy[lang];
  const labels = CATEGORY_LABELS[lang];
  const [prefs, setPrefs] = useState<Prefs>(initial);
  const [device, setDevice] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [, start] = useTransition();
  const first = useRef(true);

  useEffect(() => {
    void pushState().then(setDevice);
  }, []);

  // Saves shortly after each change.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = window.setTimeout(() => {
      start(async () => {
        const r = await updateNotificationPrefs(prefs);
        setStatus(r.ok ? t.saved : t.error);
        window.dispatchEvent(new CustomEvent("politique:prefs", { detail: { sound: prefs.sound } }));
      });
    }, 400);
    return () => window.clearTimeout(id);
  }, [prefs, t.saved, t.error]);

  const on = (c: Category, push: boolean) => (push ? prefs.push[c] ?? defaultPref(c, true) : prefs.inapp[c] ?? defaultPref(c, false));
  const set = (c: Category, push: boolean, v: boolean) =>
    setPrefs((p) => (push ? { ...p, push: { ...p.push, [c]: v } } : { ...p, inapp: { ...p.inapp, [c]: v } }));
  const quietOn = prefs.quiet_start !== null && prefs.quiet_end !== null;

  return (
    <div className="flex flex-col gap-6">
      {/* This device */}
      <div className="rounded-2xl border border-line p-4">
        <p className="text-[15px] font-bold">{t.device}</p>
        <p className="mt-1 text-[14px] leading-relaxed text-muted">
          {device === "on" ? t.on : device === "denied" ? (isNativeApp() ? t.deniedApp : t.denied) : device === "unsupported" ? t.unsupported : device === "unconfigured" ? t.unconfigured : device === "ios-needs-install" ? t.ios : t.off}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {(device === "default" || device === "off") && (
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setDevice(await enablePush().catch(() => "off" as PushState));
                setBusy(false);
              }}
            >
              {t.enable}
            </button>
          )}
          {device === "on" && (
            <>
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const r = await sendTestNotification().catch(() => ({ ok: false, sent: 0, configured: true }));
                  setStatus(r.ok ? t.testSent : r.configured ? t.testNone : t.unconfigured);
                  setBusy(false);
                }}
              >
                {t.test}
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setDevice(await disablePush());
                  setBusy(false);
                }}
              >
                {t.disable}
              </button>
            </>
          )}
        </div>
        {/* Inside the app: why this phone does or does not receive anything. Without it, a phone
            that never registered looked exactly like one that did. */}
        {isNativeApp() && <DeviceCheck t={t} />}
      </div>

      {/* General */}
      <div className="flex flex-col gap-4">
        <label className="tap-row -mx-4 flex min-h-[52px] items-center justify-between gap-4 px-4">
          <span className="text-[14px]">
            <span className="font-semibold">{t.sound}</span>
            <span className="block text-muted">{t.soundHelp}</span>
          </span>
          <Switch
            checked={prefs.sound}
            label={t.sound}
            onChange={(v) => {
              setPrefs((p) => ({ ...p, sound: v }));
              if (v) chime("message");
            }}
          />
        </label>
        <label className="tap-row -mx-4 flex min-h-[52px] items-center justify-between gap-4 px-4">
          <span className="text-[14px]">
            <span className="font-semibold">{t.previews}</span>
            <span className="block text-muted">{t.previewsHelp}</span>
          </span>
          <Switch checked={prefs.previews} label={t.previews} onChange={(v) => setPrefs((p) => ({ ...p, previews: v }))} />
        </label>
        <div>
          <label className="tap-row -mx-4 flex min-h-[52px] items-center justify-between gap-4 px-4">
            <span className="text-[14px]">
              <span className="font-semibold">{t.quiet}</span>
              <span className="block text-muted">{t.quietHelp}</span>
            </span>
            <Switch checked={quietOn} label={t.quiet} onChange={(v) => setPrefs((p) => ({ ...p, quiet_start: v ? 22 : null, quiet_end: v ? 7 : null }))} />
          </label>
          {quietOn && (
            <div className="mt-2 flex items-center gap-2 text-[14px]">
              <span>{t.from}</span>
              <select className="select !w-auto" value={prefs.quiet_start ?? 22} onChange={(e) => setPrefs((p) => ({ ...p, quiet_start: Number(e.target.value) }))}>
                {hours.map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
              </select>
              <span>{t.to}</span>
              <select className="select !w-auto" value={prefs.quiet_end ?? 7} onChange={(e) => setPrefs((p) => ({ ...p, quiet_end: Number(e.target.value) }))}>
                {hours.map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Per category */}
      <div>
        <div className="flex items-end justify-between gap-4 border-b border-line pb-2">
          <p className="text-[15px] font-bold">{t.types}</p>
          <div className="flex gap-3 text-[12px] font-semibold uppercase tracking-wide text-muted">
            <span className="w-12 text-center">{t.app}</span>
            <span className="w-12 text-center">{t.push}</span>
          </div>
        </div>
        <ul>
          {CATEGORIES.map((c) => (
            <li key={c} className="-mx-4 flex min-h-[52px] items-center justify-between gap-4 border-b border-line px-4 py-3 last:border-b-0">
              <span className="min-w-0 text-[14px]">
                <span className="font-semibold">{labels[c].label}</span>
                <span className="block text-muted">{labels[c].help}</span>
              </span>
              <div className="flex flex-none gap-3">
                <Switch checked={on(c, false)} label={`${labels[c].label} · ${t.app}`} onChange={(v) => set(c, false, v)} />
                <Switch checked={on(c, false) && on(c, true)} disabled={!on(c, false)} label={`${labels[c].label} · ${t.push}`} onChange={(v) => set(c, true, v)} />
              </div>
            </li>
          ))}
        </ul>
      </div>
      <p role="status" className="min-h-[20px] text-[14px] font-medium text-green-deep">{status}</p>
    </div>
  );
}

/**
 * The app's own notification check. A phone that never registered used to look exactly like one
 * that did, which is how every app install stayed invisible to Apple and Google unnoticed.
 */
function DeviceCheck({ t }: { t: (typeof copy)[Lang] }) {
  const [last, setLast] = useState<PushAttempt | null | undefined>(undefined);
  useEffect(() => {
    setLast(pushDiagnostics());
  }, []);
  if (last === undefined) return null;
  const bridge = typeof window !== "undefined" && Boolean((window as unknown as { Capacitor?: unknown }).Capacitor);
  const rows: [string, string][] = [
    [t.checkBridge, bridge ? t.checkYes : t.checkNo],
    [t.checkPerm, last ? last.permission : t.checkNever],
    [t.checkToken, last ? (last.token ? t.checkYes : t.checkNo) : t.checkNever],
    [t.checkSaved, last ? (last.saved ? t.checkYes : t.checkNo) : t.checkNever],
  ];
  return (
    <div className="mt-4 rounded-xl bg-bg p-3">
      <p className="text-[13px] font-semibold">{t.checkTitle}</p>
      <dl className="mt-2 flex flex-col gap-1">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3 text-[13px]">
            <dt className="text-muted">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {last?.error && <p className="mt-2 break-all text-[12px] text-muted">{last.error}</p>}
    </div>
  );
}
