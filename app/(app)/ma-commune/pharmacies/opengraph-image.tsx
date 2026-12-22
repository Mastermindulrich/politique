import { ImageResponse } from "next/og";
import { BrandBar, Frame, formatCount, muted, ogFonts, ogSize } from "@/lib/og";
import { weekSpan } from "@/lib/og-text";
import { brand } from "@/lib/brand";
import { pharmaciesNow } from "@/lib/data/everyday";
import { createPublicClient } from "@/lib/supabase/server";

export const alt = "Pharmacies de garde de la semaine en Côte d'Ivoire, sur POLITIQUE";
export const size = ogSize;
export const contentType = "image/png";
export const revalidate = 3600;

/**
 * The on-duty pharmacies card, for the link people pass around in WhatsApp groups every week:
 * which week the list covers and how many pharmacies it holds, read from the list in force now
 * (the same rule as the page, lib/data/everyday.ts), so an old link's preview never shows a
 * stale week once the next list is in.
 */
export default async function Image() {
  const fonts = await ogFonts();
  const rows = await pharmaciesNow(createPublicClient(), null).catch(() => []);
  const starts = rows.map((r) => r.starts_on).sort();
  const ends = rows.map((r) => r.ends_on).filter(Boolean).sort();
  const span = starts.length && ends.length ? weekSpan(starts[starts.length - 1]!, ends[ends.length - 1]!) : null;
  const zones = new Set(rows.map((r) => r.source_url ?? r.source_label)).size;
  return new ImageResponse(
    (
      <Frame>
        <BrandBar size={44} />
        <div style={{ display: "flex", flexDirection: "column", marginTop: "auto", marginBottom: "auto", maxWidth: 1000 }}>
          <div style={{ display: "flex", fontSize: 24, fontWeight: 600, letterSpacing: 3, color: brand.green }}>MA COMMUNE · SANTÉ</div>
          <div style={{ display: "flex", marginTop: 14, fontFamily: "Space Grotesk", fontWeight: 700, fontSize: 72, lineHeight: 1.04, letterSpacing: -2 }}>Pharmacies de garde</div>
          <div style={{ display: "flex", marginTop: 6, fontFamily: "Space Grotesk", fontWeight: 700, fontSize: 56, lineHeight: 1.08, letterSpacing: -1, color: brand.orange }}>{span ? `Semaine ${span}` : "Cette semaine"}</div>
          <div style={{ display: "flex", marginTop: 26, fontSize: 30, color: muted }}>
            {rows.length ? `${formatCount(rows.length)} pharmacies ${zones > 1 ? "à Abidjan et à l'intérieur" : "de garde"}, avec adresse et téléphone` : "Abidjan et intérieur, avec adresse et téléphone"}
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 26, fontWeight: 600, color: "#E3E5E8" }}>La liste de votre commune, mise à jour chaque samedi</div>
      </Frame>
    ),
    { ...size, fonts },
  );
}
