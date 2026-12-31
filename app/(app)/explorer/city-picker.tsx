"use client";

import Form from "next/form";
import { haptic } from "@/lib/haptics";
import { useAfterFirstDraw } from "@/lib/use-after-first-draw";

export type City = { id: number; name: string };

/**
 * "Explore by city". Picking a name is the whole gesture, so the list submits itself and there
 * is no OK button left to hunt for; `next/form` then moves to the city without reloading the
 * document, so the page comes back the way a screen does in an app.
 */
export function CityPicker({ cities, label }: { cities: City[]; label: string }) {
  // Two hundred names in a closed list at the bottom of the screen: more than all the rest of it.
  const drawn = useAfterFirstDraw();
  return (
    <Form action="/explorer" className="mt-3">
      <label className="block">
        <span className="sr-only">{label}</span>
        <select
          name="ville"
          defaultValue=""
          onChange={(e) => {
            haptic("selection");
            e.currentTarget.form?.requestSubmit();
          }}
          className="select h-10 text-[16px] sm:text-[14px]"
        >
          <option value="" disabled>{label}</option>
          {drawn && cities.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </label>
    </Form>
  );
}
