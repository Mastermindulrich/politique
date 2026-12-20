import { ImageResponse } from "next/og";
import { BrandBar, Frame, SiteCard, clip, muted, ogFonts, ogSize } from "@/lib/og";
import { brand } from "@/lib/brand";
import { MODE_LABEL, THEMES, demarcheById, demarches } from "@/lib/demarches";
import { content } from "@/lib/content";

export const alt = "Démarche administrative pas à pas sur POLITIQUE";
export const size = ogSize;
export const contentType = "image/png";

export function generateStaticParams() {
  return demarches.map((d) => ({ id: d.id }));
}

/** The first clause of a fact ("2 500 F CFA + 500 F CFA de frais de service" without its bracket), so the card never cuts a price in half. */
const firstClause = (v: string) => clip(v.split(/(?<=\.)\s|\s;\s|\s\(|\.\s*Par\s/)[0]!.replace(/[.;,]$/, ""), 78);

const MODE_COLOR = { online: brand.green, partial: brand.orange, office: muted } as const;

/**
 * A procedure's card, for the link shared in WhatsApp, X or Facebook: what it is, how it is done
 * (online or at the office), what it costs and how long it takes. The preview alone answers the
 * first question people ask, the way WhatsApp's rich link previews carry the gist of a page.
 */
export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fonts = await ogFonts();
  const d = demarcheById.get(id);
  if (!d) {
    const c = content.fr;
    return new ImageResponse(<SiteCard title={c.hero.title} accent={c.hero.titleAccent} body="Le réseau social politique de la Côte d'Ivoire" />, { ...size, fonts });
  }
  const facts = [
    { k: "Coût", v: d.cost },
    { k: "Délai", v: d.delay },
  ].filter((f): f is { k: string; v: string } => Boolean(f.v));
  const titleSize = d.title.length <= 34 ? 64 : d.title.length <= 60 ? 52 : 44;
  return new ImageResponse(
    (
      <Frame>
        <BrandBar size={44} />
        <div style={{ display: "flex", flexDirection: "column", marginTop: "auto", marginBottom: "auto", maxWidth: 1000 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 24, fontWeight: 600, letterSpacing: 3 }}>
            <div style={{ display: "flex", color: brand.orange }}>{`DÉMARCHE · ${THEMES[d.theme].fr.toUpperCase()}`}</div>
          </div>
          <div style={{ display: "flex", marginTop: 14, fontFamily: "Space Grotesk", fontWeight: 700, fontSize: titleSize, lineHeight: 1.06, letterSpacing: -1 }}>{clip(d.title, 80)}</div>
          <div style={{ display: "flex", marginTop: 22 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 18px", borderRadius: 999, border: `2px solid ${MODE_COLOR[d.mode]}`, color: MODE_COLOR[d.mode], fontSize: 24, fontWeight: 600 }}>{MODE_LABEL[d.mode].fr}</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 26 }}>
            {facts.map((f) => (
              <div key={f.k} style={{ display: "flex", gap: 16, fontSize: 28, lineHeight: 1.3 }}>
                <div style={{ display: "flex", width: 96, flex: "none", color: muted }}>{f.k}</div>
                <div style={{ display: "flex", flex: 1, color: "#E3E5E8" }}>{firstClause(f.v)}</div>
              </div>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 26, fontWeight: 600, color: "#E3E5E8" }}>Pièces à fournir, étapes et lien officiel sur POLITIQUE</div>
      </Frame>
    ),
    { ...size, fonts },
  );
}
