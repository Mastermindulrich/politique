import type { MetadataRoute } from "next";

/** Lets phones install POLITIQUE as an app. iPhones only accept Web Push from an installed app. */
export default function manifest(): MetadataRoute.Manifest {
  const manifest: MetadataRoute.Manifest & { share_target?: unknown } = {
    id: "/",
    name: "POLITIQUE",
    short_name: "POLITIQUE",
    description: "Le réseau social politique de la Côte d'Ivoire",
    lang: "fr",
    start_url: "/accueil",
    scope: "/",
    display: "standalone",
    background_color: "#16181C",
    theme_color: "#16181C",
    categories: ["social", "news", "politics"],
    // Long press on the installed app's icon (Android, Windows, ChromeOS): straight to the
    // everyday actions, as X and WhatsApp offer.
    shortcuts: [
      { name: "Publier", short_name: "Publier", description: "Écrire une publication", url: "/accueil?publier=1", icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] },
      { name: "Messages", short_name: "Messages", description: "Vos conversations", url: "/messages", icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] },
      { name: "Pharmacies de garde", short_name: "Pharmacies", description: "Les pharmacies de garde près de chez vous", url: "/ma-commune/pharmacies", icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] },
      { name: "Explorer", short_name: "Explorer", description: "Chercher une personne, un élu, une démarche", url: "/explorer", icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] },
    ],
    // Installed from the browser on Android, POLITIQUE shows in other apps' Share menu: a link or a
    // text arrives on /partager, to send in a chat or to post.
    share_target: { action: "/partager", method: "GET", params: { title: "title", text: "text", url: "url" } },
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return manifest;
}
