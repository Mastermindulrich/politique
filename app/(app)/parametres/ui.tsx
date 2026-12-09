"use client";

import Link from "next/link";
import { haptic } from "@/lib/haptics";

/**
 * The few building blocks every settings screen is made of, so that each screen reads the same
 * way: a heading over a rounded group, rows inside it, a switch at the end of a row.
 */

/** A small heading over a group of rows ("Général", "Ce qui vous est notifié"). */
export function GroupTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="px-5 pb-2 pt-6 text-[13px] font-semibold uppercase tracking-[0.04em] text-muted first:pt-2">{children}</h3>;
}

/** A rounded card holding rows separated by hairlines. */
export function Group({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`card mx-4 divide-y divide-line/70 overflow-hidden ${className}`}>{children}</div>;
}

/** A line of small print under a group. */
export function GroupNote({ children }: { children: React.ReactNode }) {
  return <p className="px-5 pt-2 text-[13px] leading-relaxed text-muted">{children}</p>;
}

/**
 * A real checkbox under the paint, so a whole row can be its label: anywhere on the row turns the
 * setting on or off, which is how a phone's own settings behave.
 */
export function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <span className="switch relative inline-flex h-7 w-12 flex-none items-center">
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
        className="switch-thumb pointer-events-none absolute top-0.5 h-6 w-6 translate-x-0.5 rounded-full bg-white shadow transition-transform duration-150 peer-checked:translate-x-[22px] peer-disabled:opacity-40"
      />
    </span>
  );
}

function RowText({ title, help }: { title: React.ReactNode; help?: React.ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-[15px] font-semibold leading-snug text-ink">{title}</span>
      {help && <span className="mt-0.5 block text-[13px] leading-snug text-muted">{help}</span>}
    </span>
  );
}

/** A row with a switch: the whole row is the label. */
export function SwitchRow({ title, help, checked, onChange, disabled }: { title: string; help?: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`tap-row flex min-h-[56px] items-center gap-4 px-4 py-3 ${disabled ? "" : "cursor-pointer"}`}>
      <RowText title={title} help={help} />
      <Switch checked={checked} onChange={onChange} label={title} disabled={disabled} />
    </label>
  );
}

/** A row that only says how things are (who can call you): a value on the right, nothing to press. */
export function InfoRow({ title, help, value, icon }: { title: string; help?: React.ReactNode; value?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="flex min-h-[56px] items-center gap-4 px-4 py-3">
      {icon && <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-paper text-ink">{icon}</span>}
      <RowText title={title} help={help} />
      {value !== undefined && <span className="flex-none text-right text-[14px] font-medium text-muted">{value}</span>}
    </div>
  );
}

export function Chevron() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[18px] w-[18px] flex-none text-muted" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

/** A row that leads somewhere: another settings screen, or another page. */
export function LinkRow({ href, title, help, icon, value, onClick, external }: { href: string; title: string; help?: React.ReactNode; icon?: React.ReactNode; value?: React.ReactNode; onClick?: () => void; external?: boolean }) {
  const inner = (
    <>
      {icon && <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-paper text-ink">{icon}</span>}
      <RowText title={title} help={help} />
      {value !== undefined && <span className="max-w-[45%] flex-none truncate text-right text-[14px] text-muted">{value}</span>}
      <Chevron />
    </>
  );
  const cls = "tap-row flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3 text-left";
  // Settings screens are reached by their #anchor so the phone's back gesture returns to the list.
  if (href.startsWith("#"))
    return (
      <a href={href} className={cls} onClick={() => { haptic("light"); onClick?.(); }}>
        {inner}
      </a>
    );
  return (
    <Link href={href} className={cls} target={external ? "_blank" : undefined} onClick={() => haptic("light")}>
      {inner}
    </Link>
  );
}

/** A row that does something here and now, instead of leading to another screen. */
export function ActionRow({ title, help, icon, onClick }: { title: string; help?: React.ReactNode; icon?: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="tap-row flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3 text-left" onClick={() => { haptic("light"); onClick(); }}>
      {icon && <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-paper text-ink">{icon}</span>}
      <RowText title={title} help={help} />
      <Chevron />
    </button>
  );
}

/** A status chip at the end of a row ("Vérifié", "En cours"). */
export function StatusChip({ tone, children }: { tone: "green" | "orange" | "muted"; children: React.ReactNode }) {
  const c = tone === "green" ? "bg-green-soft text-green-deep" : tone === "orange" ? "bg-orange-soft text-orange" : "bg-paper text-muted";
  return <span className={`chip ${c}`}>{children}</span>;
}

/** The line at the top of a settings screen that says what it is for. */
export function PanelIntro({ children }: { children: React.ReactNode }) {
  return <p className="px-5 pb-1 pt-4 text-[14px] leading-relaxed text-muted">{children}</p>;
}
