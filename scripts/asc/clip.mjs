// The App Clip card of the version being prepared: Apple refuses a version whose build carries an
// App Clip (mobile/ios/App/PolitiqueClip) without one. Idempotent.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { api, all, log } from "./lib.mjs";
import { APP_ID } from "./read.mjs";

const BUNDLE = "com.politiqueci.app.Clip";
const SUBTITLES = { "fr-FR": "Vos élus, vos démarches, votre commune", "en-US": "Your officials, procedures and town" };
const HEADER = readFileSync(new URL("./clip/header.jpg", import.meta.url)); // 1800x1200, no transparency
const INVOCATION = "https://www.politique-ci.com/explorer";

export async function clipCard(versionId) {
  const clip = (await all(`/v1/apps/${APP_ID}/appClips`)).find((c) => c.attributes.bundleId === BUNDLE);
  if (!clip) throw new Error("App Clip not known to App Store Connect yet");
  const version = { data: { type: "appStoreVersions", id: versionId } };
  let xp = (await api(`/v1/appStoreVersions/${versionId}/appClipDefaultExperience`, { ok: [200, 404] })).data;
  if (!xp) xp = (await api(`/v1/appClipDefaultExperiences`, { method: "POST", body: { data: { type: "appClipDefaultExperiences", attributes: { action: "OPEN" }, relationships: { appClip: { data: { type: "appClips", id: clip.id } }, releaseWithAppStoreVersion: version } } } })).data;

  const locs = await all(`/v1/appClipDefaultExperiences/${xp.id}/appClipDefaultExperienceLocalizations`);
  for (const [locale, subtitle] of Object.entries(SUBTITLES)) {
    let l = locs.find((x) => x.attributes.locale === locale);
    if (!l) l = (await api(`/v1/appClipDefaultExperienceLocalizations`, { method: "POST", body: { data: { type: "appClipDefaultExperienceLocalizations", attributes: { locale, subtitle }, relationships: { appClipDefaultExperience: { data: { type: "appClipDefaultExperiences", id: xp.id } } } } } })).data;
    else if (l.attributes.subtitle !== subtitle) await api(`/v1/appClipDefaultExperienceLocalizations/${l.id}`, { method: "PATCH", body: { data: { type: "appClipDefaultExperienceLocalizations", id: l.id, attributes: { subtitle } } } });
    const image = async () => (await api(`/v1/appClipDefaultExperienceLocalizations/${l.id}/appClipHeaderImage`, { ok: [200, 404] })).data;
    let img = await image();
    if (img && img.attributes.assetDeliveryState?.state !== "COMPLETE" && img.attributes.assetDeliveryState?.state !== "UPLOAD_COMPLETE") { await api(`/v1/appClipHeaderImages/${img.id}`, { method: "DELETE" }); img = null; }
    if (!img) {
      const res = (await api(`/v1/appClipHeaderImages`, { method: "POST", body: { data: { type: "appClipHeaderImages", attributes: { fileName: "header.jpg", fileSize: HEADER.length }, relationships: { appClipDefaultExperienceLocalization: { data: { type: "appClipDefaultExperienceLocalizations", id: l.id } } } } } })).data;
      for (const op of res.attributes.uploadOperations) {
        const headers = Object.fromEntries((op.requestHeaders ?? []).map((h) => [h.name, h.value]));
        const r = await fetch(op.url, { method: op.method, headers, body: HEADER.subarray(op.offset, op.offset + op.length) });
        if (!r.ok) throw new Error(`clip picture ${locale}: ${r.status}`);
      }
      await api(`/v1/appClipHeaderImages/${res.id}`, { method: "PATCH", body: { data: { type: "appClipHeaderImages", id: res.id, attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(HEADER).digest("hex") } } } });
    }
    for (let i = 0; i < 24; i++) {
      img = await image();
      const s = img?.attributes.assetDeliveryState;
      if (s?.state === "COMPLETE") break;
      if (s?.state === "FAILED") throw new Error(`clip picture ${locale}: ${JSON.stringify(s)}`);
      await new Promise((r) => setTimeout(r, 5000));
    }
    log(`app clip card ${locale}`, { subtitle, picture: img?.attributes.assetDeliveryState });
  }

  // The link Apple's reviewer opens to try the clip.
  const detail = (await api(`/v1/appClipDefaultExperiences/${xp.id}/appClipAppStoreReviewDetail`, { ok: [200, 404] })).data;
  const attributes = { invocationUrls: [INVOCATION] };
  if (!detail) await api(`/v1/appClipAppStoreReviewDetails`, { method: "POST", body: { data: { type: "appClipAppStoreReviewDetails", attributes, relationships: { appClipDefaultExperience: { data: { type: "appClipDefaultExperiences", id: xp.id } } } } } });
  else if (detail.attributes.invocationUrls?.[0] !== INVOCATION) await api(`/v1/appClipAppStoreReviewDetails/${detail.id}`, { method: "PATCH", body: { data: { type: "appClipAppStoreReviewDetails", id: detail.id, attributes } } });
}
