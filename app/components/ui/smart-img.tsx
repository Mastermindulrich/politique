"use client";
/* eslint-disable @next/next/no-img-element */
import { forwardRef, useCallback, useEffect, useRef, useState, type ImgHTMLAttributes } from "react";
import { displayUrl } from "@/lib/display-copy";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string };

/**
 * An <img> that shows the light display copy of a POLITIQUE photo and quietly switches to the
 * original if the copy is missing (a photo whose copy failed to upload). Photos from other sites
 * load as they are.
 */
export const SmartImg = forwardRef<HTMLImageElement, Props>(function SmartImg({ src, alt = "", onError, ...rest }, ref) {
  const light = displayUrl(src) ?? src;
  const [failed, setFailed] = useState<string | null>(null);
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
  // An error that happened before React was listening (server-rendered page) is caught here.
  useEffect(() => {
    const el = own.current;
    if (el && shown === light && light !== src && el.complete && el.naturalWidth === 0 && el.currentSrc) setFailed(light);
  }, [light, shown, src]);
  return (
    <img
      ref={setRefs}
      src={shown}
      alt={alt}
      onError={(e) => {
        if (shown === light && light !== src) setFailed(light);
        else onError?.(e);
      }}
      {...rest}
    />
  );
});
