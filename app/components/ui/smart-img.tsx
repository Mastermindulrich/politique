"use client";
/* eslint-disable @next/next/no-img-element */
import { forwardRef, useCallback, useEffect, useRef, useState, type ImgHTMLAttributes, type ReactNode } from "react";
import { displayUrl } from "@/lib/display-copy";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src: string;
  /** Drawn in place of a photo that cannot be loaded (null: nothing). Left out, the browser's own broken picture stays. */
  fallback?: ReactNode;
};

/**
 * An <img> that shows the light display copy of a POLITIQUE photo and quietly switches to the
 * original if the copy is missing (a photo whose copy failed to upload). Photos from other sites
 * load as they are.
 * With a `fallback`, a photo that cannot be loaded at all (removed by the other site, network cut)
 * is replaced by it, and asked for again when the phone is back online.
 */
export const SmartImg = forwardRef<HTMLImageElement, Props>(function SmartImg({ src, alt = "", onError, fallback, ...rest }, ref) {
  const light = displayUrl(src) ?? src;
  const [failed, setFailed] = useState<string | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const own = useRef<HTMLImageElement | null>(null);
  const setRefs = useCallback(
    (el: HTMLImageElement | null) => {
      own.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  const shown = failed === light ? src : light;
  const replaces = fallback !== undefined;
  // An error that happened before React was listening (server-rendered page) is caught here.
  useEffect(() => {
    const el = own.current;
    if (!el || !el.complete || el.naturalWidth > 0 || !el.currentSrc) return;
    if (shown === light && light !== src) return setFailed(light);
    if (!replaces) return;
    // Some browsers say the same of a photo they have not asked for yet: only a second try tells.
    const probe = new Image();
    let on = true;
    probe.referrerPolicy = el.referrerPolicy;
    probe.onerror = () => on && setLost(src);
    probe.onload = () => on && !(own.current?.naturalWidth) && setAttempt((n) => n + 1);
    probe.src = shown;
    return () => {
      on = false;
    };
  }, [light, shown, src, replaces]);
  const gone = replaces && lost === src;
  useEffect(() => {
    if (!gone) return;
    const again = () => {
      setFailed(null);
      setLost(null);
    };
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [gone]);
  if (gone) return <>{fallback}</>;
  return (
    <img
      key={attempt}
      ref={setRefs}
      src={shown}
      alt={alt}
      onError={(e) => {
        if (shown === light && light !== src) return setFailed(light);
        if (replaces) setLost(src);
        onError?.(e);
      }}
      {...rest}
    />
  );
});
