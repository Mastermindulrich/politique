"use client";

import { useState } from "react";
import { submitReport } from "@/lib/actions";
import type { Dict } from "@/lib/i18n";
import { haptic } from "@/lib/haptics";
import { Sheet } from "../ui/sheet";
import { I } from "../ui/icons";
import { useSafeTransition } from "@/lib/safe-transition";

type Reason = "haine" | "harcelement" | "desinformation" | "spam" | "violence" | "usurpation" | "contenu_adulte" | "moins_de_16" | "autre";

export function ReportDialog({ postId, profileId, messageId, t, onClose }: { postId?: string; profileId?: string; messageId?: string; t: Dict; onClose: () => void }) {
  const [reason, setReason] = useState<Reason>("desinformation");
  const [details, setDetails] = useState("");
  const [done, setDone] = useState(false);
  const [pending, start] = useSafeTransition();

  return (
    <Sheet open onClose={onClose} label={t.report.title}>
      <div className="px-5 pb-2 pt-1">
        <h2 className="font-display text-xl font-bold">{t.report.title}</h2>
        {done ? (
          <>
            <p className="mt-3 text-[15px] text-muted">{t.report.sent}</p>
            <button type="button" className="btn-primary mt-5 w-full" onClick={onClose}>{t.common.close}</button>
          </>
        ) : (
          <form
            className="mt-4 flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await submitReport({ postId, profileId, messageId, reason, details: details || undefined });
                if (r.ok) setDone(true);
                else haptic("error");
              });
            }}
          >
            <fieldset>
              <legend className="label">{t.report.reason}</legend>
              {/* Full-width rows with a check at the end, like a native list, rather than small
                  web radio dots: the radio itself stays for the keyboard and screen readers. */}
              <div className="flex flex-col">
                {(Object.keys(t.report.reasons) as Reason[]).filter((r) => r !== "moins_de_16" || profileId).map((r) => (
                  <div key={r}>
                    <input
                      type="radio"
                      id={`reason-${r}`}
                      name="reason"
                      value={r}
                      checked={reason === r}
                      onChange={() => { haptic("selection"); setReason(r); }}
                      className="peer sr-only"
                    />
                    <label
                      htmlFor={`reason-${r}`}
                      className="tap-row flex min-h-[52px] cursor-pointer items-center justify-between gap-3 rounded-2xl px-3 text-[16px] peer-checked:font-semibold peer-checked:text-green-deep peer-focus-visible:ring-2 peer-focus-visible:ring-green"
                    >
                      <span>{t.report.reasons[r]}</span>
                      {reason === r && <I.check className="h-5 w-5 flex-none text-green-deep" />}
                    </label>
                  </div>
                ))}
              </div>
            </fieldset>
            <label>
              <span className="label">{t.report.details}</span>
              <textarea className="textarea" maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
            </label>
            <div className="flex gap-2">
              <button type="button" className="btn-ghost flex-1" onClick={onClose}>{t.common.cancel}</button>
              <button type="submit" className="btn-primary flex-1" disabled={pending}>{t.report.submit}</button>
            </div>
          </form>
        )}
      </div>
    </Sheet>
  );
}
