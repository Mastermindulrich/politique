"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useSettledReplace } from "@/lib/nav-settle";
import { I } from "../ui/icons";

/** How long after the last key the search goes out. */
const TYPING_PAUSE = 320;

/**
 * The search field.
 *
 * On the Explorer page it searches as you type: the results follow the text, emptying the field
 * brings the page back as it was, and "Annuler" leaves the search in one tap. It used to search
 * only on the keyboard's Search key and pile a new page on the history each time, so a second
 * search looked dead until that key was found again, and nothing led back out of the results.
 *
 * Everywhere else (the side rail on a computer) it stays a field you fill in and send.
 * `#mot` and `@compte` open the hashtag or the profile when sent.
 */
export function SearchBox({ placeholder, initial = "", autoFocus = false, hideOn, cancelLabel, clearLabel }: { placeholder: string; initial?: string; autoFocus?: boolean; hideOn?: string; cancelLabel?: string; clearLabel?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const live = pathname === "/explorer";
  const [q, setQ] = useState(initial);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /** The last search this field asked for, so the page answering it is not taken for news. */
  const sent = useRef(initial);
  const timer = useRef(0);
  const replace = useSettledReplace(`${pathname}?${initial}`);

  // The address changed from somewhere else (the Explorer tab tapped again, the back gesture):
  // the field says what the page shows. Not while it is being typed in, except to empty it.
  useEffect(() => {
    if (initial === sent.current) return;
    if (initial && document.activeElement === input.current) return;
    sent.current = initial;
    setQ(initial);
  }, [initial]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const search = (v: string, now = false) => {
    window.clearTimeout(timer.current);
    const run = () => {
      if (v === sent.current) return;
      sent.current = v;
      // A new word keeps the results tab that is open (People, Posts...).
      const f = live ? new URLSearchParams(window.location.search).get("f") : null;
      replace(v ? `/explorer?q=${encodeURIComponent(v)}${f && /^[a-z]+$/.test(f) ? `&f=${f}` : ""}` : "/explorer");
    };
    if (now) run();
    else timer.current = window.setTimeout(run, TYPING_PAUSE);
  };

  const type = (value: string) => {
    setQ(value);
    if (!live) return;
    const v = value.trim();
    // Emptied: back to the page at once. A hashtag or an account is opened when it is sent.
    if (!v) search("", true);
    else if (v.length >= 2 && !/^[#@]/.test(v)) search(v);
  };

  // The explore page has its own search field; the sidebar copy steps aside there.
  if (hideOn && pathname === hideOn) return null;
  const leaving = live && Boolean(cancelLabel) && (focused || Boolean(q) || Boolean(initial));
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const v = q.trim();
        if (!v) return;
        // The keyboard steps away so the results have the screen.
        input.current?.blur();
        if (v.startsWith("#")) router.push(`/t/${encodeURIComponent(v.slice(1).toLowerCase())}`);
        else if (v.startsWith("@")) router.push(`/u/${v.slice(1).toLowerCase()}`);
        else if (live) search(v, true);
        else router.push(`/explorer?q=${encodeURIComponent(v)}`);
      }}
      className="flex items-center gap-1"
    >
      <div className="relative min-w-0 flex-1">
        <I.search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" />
        <input
          ref={input}
          type="search"
          value={q}
          autoFocus={autoFocus}
          onChange={(e) => type(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          aria-label={placeholder}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          className={`search-field ${q ? "!pr-11" : ""}`}
        />
        {q && (
          <button
            type="button"
            aria-label={clearLabel ?? "Effacer"}
            // The field keeps the keyboard: emptying it is usually the start of another search.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              type("");
              input.current?.focus();
            }}
            className="tap absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted before:absolute before:-inset-1.5 before:content-[''] active:scale-90"
          >
            <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-muted/70 text-bg">
              <I.x className="h-3 w-3" />
            </span>
          </button>
        )}
      </div>
      {leaving && (
        <button
          type="button"
          onClick={() => {
            input.current?.blur();
            type("");
          }}
          className="text-action tap fade-in -mr-1 flex h-11 flex-none items-center px-2 text-[15px]"
        >
          {cancelLabel}
        </button>
      )}
    </form>
  );
}
