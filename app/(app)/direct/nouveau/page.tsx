import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { getLang } from "@/lib/lang";
import { roomPublicKey } from "@/lib/live";
import { liveAvailability, myLiveOnAir } from "@/lib/live-server";
import { liveText } from "@/lib/live-i18n";
import { getViewer } from "@/lib/supabase/server";
import { GoLive } from "./go-live";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getLang()) === "fr" ? "Passer en direct" : "Go live" };
}

/** Going live: the camera preview, a title, the start button. Members only. */
export default async function GoLivePage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1&next=/direct/nouveau");
  const lang = viewer.lang;
  const t = liveText(lang);
  const can = await liveAvailability();
  if (!can.ok) {
    return (
      <>
        <PageHeader title={t.go} back="/direct" />
        <div className="mx-auto mt-12 flex max-w-xs flex-col items-center px-4 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-paper text-muted"><I.video className="h-8 w-8" /></span>
          <p className="mt-4 text-[15px] text-muted">{t.errors[can.error]}</p>
          <Link href="/direct" className="btn-ghost mt-5 h-11 px-5">{t.seeLives}</Link>
        </div>
      </>
    );
  }
  const person = { id: viewer.id, handle: viewer.handle, display_name: viewer.display_name, avatar_url: viewer.avatar_url, verified: viewer.verified, account_type: viewer.account_type, is_owner: viewer.is_owner };
  // Was on air a moment ago (the phone closed the app, the page reloaded): offer to carry on.
  const resume = await myLiveOnAir().catch(() => null);
  return <GoLive lang={lang} maxHeight={can.maxHeight} me={{ person, staff: Boolean(viewer.is_admin || viewer.is_owner || viewer.is_moderator) }} jwk={roomPublicKey()} resume={resume} />;
}
