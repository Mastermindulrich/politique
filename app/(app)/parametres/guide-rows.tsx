"use client";

import { useEffect, useState } from "react";
import { isNativeApp } from "@/lib/native";
import { openTour, openWhatsNew } from "@/lib/guide";
import { I } from "@/app/components/ui/icons";
import { ActionRow } from "./ui";

/**
 * Paramètres > Aide et informations: the guided tour again, whenever wanted, and in the app the
 * stories of what the latest version brought (app/components/guide).
 */
/** An office's guide that this account can replay (office-tour.tsx). */
export type GuideTour = { variant: "office" | "team"; officialId: string; title: string };

export function GuideRows({ lang, tours = [] }: { lang: "fr" | "en"; tours?: GuideTour[] }) {
  const fr = lang === "fr";
  const [app, setApp] = useState(false);
  useEffect(() => setApp(isNativeApp()), []);
  const ic = "h-[20px] w-[20px]";
  return (
    <>
      <ActionRow icon={I.sparkle({ className: ic })} title={fr ? "Visite guidée" : "Guided tour"} help={fr ? "Le tour de POLITIQUE, écran par écran" : "POLITIQUE, screen by screen"} onClick={() => openTour()} />
      {tours.map((x) => (
        <ActionRow
          key={`${x.variant}:${x.officialId}`}
          icon={(x.variant === "office" ? I.landmark : I.people)({ className: ic })}
          title={x.variant === "office" ? (fr ? "Guide du compte de fonction" : "Office account guide") : fr ? "Guide de l'équipe" : "Team guide"}
          help={x.title}
          onClick={() => openTour({ variant: x.variant, officialId: x.officialId })}
        />
      ))}
      {app && <ActionRow icon={I.bell({ className: ic })} title={fr ? "Quoi de neuf" : "What's new"} help={fr ? "Les nouveautés de cette version" : "What this version brought"} onClick={openWhatsNew} />}
    </>
  );
}
