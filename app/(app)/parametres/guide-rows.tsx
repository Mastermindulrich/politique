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
export function GuideRows({ lang }: { lang: "fr" | "en" }) {
  const fr = lang === "fr";
  const [app, setApp] = useState(false);
  useEffect(() => setApp(isNativeApp()), []);
  const ic = "h-[20px] w-[20px]";
  return (
    <>
      <ActionRow icon={I.sparkle({ className: ic })} title={fr ? "Visite guidée" : "Guided tour"} help={fr ? "Le tour de POLITIQUE, écran par écran" : "POLITIQUE, screen by screen"} onClick={openTour} />
      {app && <ActionRow icon={I.bell({ className: ic })} title={fr ? "Quoi de neuf" : "What's new"} help={fr ? "Les nouveautés de cette version" : "What this version brought"} onClick={openWhatsNew} />}
    </>
  );
}
