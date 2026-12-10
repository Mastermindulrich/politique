import type { Metadata } from "next";
import Landing from "../components/landing";
import { content } from "@/lib/content";
import { websiteLd } from "@/lib/structured-data";
import { JsonLd } from "../components/json-ld";

export const metadata: Metadata = {
  title: { absolute: content.en.meta.title },
  description: content.en.meta.description,
  alternates: { canonical: "/en", languages: { fr: "/", en: "/en" } },
  openGraph: { title: content.en.meta.title, description: content.en.meta.description, url: "/en", locale: "en_US" },
};

// Static, served from the edge. Signed-in people are sent to their feed by the middleware.
export default function Page() {
  return (
    <>
      <JsonLd data={websiteLd()} />
      <Landing lang="en" />
    </>
  );
}
