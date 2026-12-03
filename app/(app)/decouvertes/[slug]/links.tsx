"use client";

import { haptic } from "@/lib/haptics";
import { isNativeApp, nativePlatform } from "@/lib/native";

/**
 * A link to another part of this same page (the pictures further down). The browser's own jump
 * replaces the screen and loses the smooth movement, so the move is made here instead and the
 * #id is written into the address afterwards, so the place can still be shared.
 */
export function JumpLink({ to, className, children, ...rest }: { to: string; className?: string; children: React.ReactNode } & Omit<React.ComponentPropsWithoutRef<"a">, "href" | "className" | "children">) {
  return (
    <a
      href={`#${to}`}
      className={className}
      onClick={(e) => {
        const el = document.getElementById(to);
        if (!el) return;
        e.preventDefault();
        haptic("light");
        el.scrollIntoView({ behavior: "smooth" });
        history.replaceState(history.state, "", `#${to}`);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

/**
 * "See on the map". In a browser this opens OpenStreetMap; inside the app it hands the place to
 * the phone's own map (Maps on iPhone, whatever is installed on Android), which is what someone
 * standing in the street actually wants. The web address stays on the link, so it still works
 * when the app is not there.
 */
export function MapLink({ lat, lon, name, className, children }: { lat: number; lon: number; name: string; className?: string; children: React.ReactNode }) {
  const web = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=13/${lat}/${lon}`;
  return (
    <a
      href={web}
      target="_blank"
      rel="noopener noreferrer"
      // The app's own handler opens outside addresses in a browser sheet; this link is handled here.
      data-native-link=""
      className={className}
      onClick={(e) => {
        if (!isNativeApp()) return;
        e.preventDefault();
        haptic("light");
        const q = encodeURIComponent(name);
        window.location.href =
          nativePlatform() === "ios" ? `maps://?q=${q}&ll=${lat},${lon}` : `geo:${lat},${lon}?q=${q}`;
      }}
    >
      {children}
    </a>
  );
}

/** Sharing on WhatsApp: the installed app directly inside ours, the web page everywhere else. */
export function ShareLink({ text, className, children }: { text: string; className?: string; children: React.ReactNode }) {
  return (
    <a
      href={`https://wa.me/?text=${encodeURIComponent(text)}`}
      target="_blank"
      rel="noopener noreferrer"
      data-native-link=""
      className={className}
      onClick={(e) => {
        if (!isNativeApp()) return;
        e.preventDefault();
        haptic("light");
        window.location.href = `whatsapp://send?text=${encodeURIComponent(text)}`;
      }}
    >
      {children}
    </a>
  );
}
