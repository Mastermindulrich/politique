"use client";

import { useState } from "react";

/* A count that rolls: the old number slides out and the new one in, up when it grows. */
export function RollingCount({ value, text }: { value: number; text: string }) {
  const [s, setS] = useState({ value, text, old: null as string | null, up: true, id: 0 });
  if (s.value !== value) setS({ value, text, old: s.text, up: value > s.value, id: s.id + 1 });
  else if (s.text !== text) setS({ ...s, text });
  return (
    <span className="roll-count">
      {s.old !== null && (
        <i key={`o${s.id}`} className={s.up ? "roll-out-up" : "roll-out-down"} onAnimationEnd={() => setS((c) => (c.id === s.id ? { ...c, old: null } : c))}>
          {s.old}
        </i>
      )}
      <i key={`n${s.id}`} className={s.id ? (s.up ? "roll-in-up" : "roll-in-down") : undefined}>{s.text}</i>
    </span>
  );
}
