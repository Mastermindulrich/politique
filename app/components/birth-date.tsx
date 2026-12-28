"use client";

import { useState } from "react";
import { ageOf } from "@/lib/age";

/**
 * Day, month and year of birth, in three lists (a calendar means scrolling back 200 months on a
 * phone). The question is neutral on purpose: no hint of a minimum age, and every year is offered,
 * so that nobody is told which answer to give. `onChange` gets YYYY-MM-DD, or "" until complete.
 */
export function BirthDateField({ lang, onChange }: { lang: "fr" | "en"; onChange: (date: string) => void }) {
  const fr = lang === "fr";
  const [d, setD] = useState("");
  const [m, setM] = useState("");
  const [y, setY] = useState("");
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString(fr ? "fr-FR" : "en-GB", { month: "long", timeZone: "UTC" }));
  const thisYear = new Date().getUTCFullYear();
  const date = d && m && y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : "";
  const set = (nd: string, nm: string, ny: string) => {
    setD(nd); setM(nm); setY(ny);
    const next = nd && nm && ny ? `${ny}-${nm.padStart(2, "0")}-${nd.padStart(2, "0")}` : "";
    onChange(next && ageOf(next) !== null ? next : "");
  };
  return (
    <fieldset>
      <legend className="label">{fr ? "Date de naissance" : "Date of birth"}</legend>
      <div className="grid grid-cols-[1.15fr_1.45fr_1.2fr] gap-2">
        <select className="select !pl-3 !pr-8" aria-label={fr ? "Jour" : "Day"} autoComplete="bday-day" value={d} onChange={(e) => set(e.target.value, m, y)}>
          <option value="" disabled>{fr ? "Jour" : "Day"}</option>
          {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
        </select>
        <select className="select !pl-3 !pr-8" aria-label={fr ? "Mois" : "Month"} autoComplete="bday-month" value={m} onChange={(e) => set(d, e.target.value, y)}>
          <option value="" disabled>{fr ? "Mois" : "Month"}</option>
          {months.map((x, i) => <option key={x} value={i + 1}>{x}</option>)}
        </select>
        <select className="select !pl-3 !pr-8" aria-label={fr ? "Année" : "Year"} autoComplete="bday-year" value={y} onChange={(e) => set(d, m, e.target.value)}>
          <option value="" disabled>{fr ? "Année" : "Year"}</option>
          {Array.from({ length: 111 }, (_, i) => <option key={i} value={thisYear - i}>{thisYear - i}</option>)}
        </select>
      </div>
      {date && ageOf(date) === null ? (
        <p role="alert" className="mt-1 text-[13px] font-medium text-orange">{fr ? "Cette date n'existe pas. Vérifiez le jour et le mois." : "This date does not exist. Check the day and month."}</p>
      ) : (
        <p className="mt-1 text-[13px] text-muted">{fr ? "Visible par vous seul. Elle ne pourra plus être changée." : "Only you can see it. It cannot be changed later."}</p>
      )}
    </fieldset>
  );
}
