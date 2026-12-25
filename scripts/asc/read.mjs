// Prints the App Store Connect state of the version in target.json (read only). Secrets are never printed.
import { readFileSync } from "node:fs";
import { api, all, log } from "./lib.mjs";

export const APP_ID = "6842193181";

export async function state() {
  const s = {};
  s.app = (await api(`/v1/apps/${APP_ID}`)).data;
  s.appInfos = await all(`/v1/apps/${APP_ID}/appInfos`);
  s.appInfo = s.appInfos.find((i) => !["READY_FOR_DISTRIBUTION", "READY_FOR_SALE"].includes(i.attributes.state ?? i.attributes.appStoreState)) ?? s.appInfos[0];
  s.versions = await all(`/v1/apps/${APP_ID}/appStoreVersions?filter[platform]=IOS`);
  const { version } = JSON.parse(readFileSync(new URL("./target.json", import.meta.url), "utf8"));
  s.version = s.versions.find((v) => v.attributes.versionString === version) ?? s.versions[0];
  return s;
}

export async function read() {
  const s = await state();
  const a = s.app.attributes;
  log("app", { name: a.name, bundleId: a.bundleId, primaryLocale: a.primaryLocale, contentRightsDeclaration: a.contentRightsDeclaration });
  log("appInfos", s.appInfos.map((i) => ({ id: i.id, ...i.attributes })));
  const ai = s.appInfo.id;
  log("appInfoLocalizations", (await all(`/v1/appInfos/${ai}/appInfoLocalizations`)).map((l) => ({ id: l.id, ...l.attributes })));
  for (const rel of ["primaryCategory", "secondaryCategory"]) {
    try { log(rel, (await api(`/v1/appInfos/${ai}/${rel}`)).data?.id ?? null); } catch (e) { log(rel, e.message); }
  }
  try { const r = (await api(`/v1/appInfos/${ai}/ageRatingDeclaration`)).data; log("ageRatingDeclaration", { id: r.id, ...r.attributes }); } catch (e) { log("ageRatingDeclaration", e.message); }

  log("versions", s.versions.map((v) => ({ id: v.id, ...v.attributes })));
  const v = s.version.id;
  try { const b = (await api(`/v1/appStoreVersions/${v}/build`)).data; log("build", b ? { id: b.id, version: b.attributes.version, state: b.attributes.processingState, expired: b.attributes.expired } : null); } catch (e) { log("build", e.message); }
  try {
    const r = (await api(`/v1/appStoreVersions/${v}/appStoreReviewDetail`)).data;
    if (r) { const { demoAccountPassword, ...rest } = r.attributes; log("reviewDetail", { id: r.id, ...rest, demoAccountPassword: demoAccountPassword ? "(set)" : "(empty)" }); } else log("reviewDetail", null);
  } catch (e) { log("reviewDetail", e.message); }
  const locs = await all(`/v1/appStoreVersions/${v}/appStoreVersionLocalizations`);
  for (const l of locs) {
    const { description, ...rest } = l.attributes;
    log(`versionLocalization ${l.attributes.locale}`, { id: l.id, ...rest, descriptionLength: description?.length ?? 0, descriptionStart: description?.slice(0, 80) ?? null });
    const sets = await all(`/v1/appStoreVersionLocalizations/${l.id}/appScreenshotSets`);
    for (const set of sets) {
      const shots = await all(`/v1/appScreenshotSets/${set.id}/appScreenshots`);
      log(`  screenshots ${l.attributes.locale} ${set.attributes.screenshotDisplayType} (set ${set.id})`, shots.map((x) => ({ id: x.id, file: x.attributes.fileName, size: x.attributes.imageAsset ? `${x.attributes.imageAsset.width}x${x.attributes.imageAsset.height}` : null, state: x.attributes.assetDeliveryState?.state, errors: x.attributes.assetDeliveryState?.errors })));
    }
  }
  try { const r = await api(`/v1/apps/${APP_ID}/appPriceSchedule?include=baseTerritory`); log("priceSchedule", { id: r.data?.id, baseTerritory: r.data?.relationships?.baseTerritory?.data?.id });
    const mp = await api(`/v1/appPriceSchedules/${r.data.id}/manualPrices?include=appPricePoint`); log("manualPrices", { prices: mp.data.map((p) => ({ id: p.id, ...p.attributes })), points: (mp.included ?? []).map((p) => ({ id: p.id, ...p.attributes })) });
  } catch (e) { log("priceSchedule", e.message); }
  try {
    const r = await api(`/v1/apps/${APP_ID}/appAvailabilityV2`);
    log("availability", { id: r.data.id, ...r.data.attributes });
    const t = await all(`/v2/appAvailabilities/${r.data.id}/territoryAvailabilities?include=territory&limit=200`);
    const by = {};
    for (const x of t) { const k = `${x.attributes.available}/${x.attributes.contentStatuses?.join("+")}`; (by[k] ??= []).push(x.relationships?.territory?.data?.id); }
    log("territories", Object.fromEntries(Object.entries(by).map(([k, ids]) => [k, ids.length <= 20 ? ids : `${ids.length} territories incl. ${ids.slice(0, 8).join(",")}`])));
    const chn = t.find((x) => x.relationships?.territory?.data?.id === "CHN"); log("CHN", chn?.attributes ?? null);
  } catch (e) { log("availability", e.message); }
  try {
    const subs = await all(`/v1/apps/${APP_ID}/reviewSubmissions?filter[platform]=IOS`);
    log("reviewSubmissions", subs.map((r) => ({ id: r.id, ...r.attributes })));
    for (const sub of subs) {
      try { log(`  items of ${sub.id}`, (await all(`/v1/reviewSubmissions/${sub.id}/items?include=appStoreVersion`)).map((i) => ({ id: i.id, ...i.attributes, version: i.relationships?.appStoreVersion?.data?.id ?? null }))); } catch (e) { log(`  items of ${sub.id}`, e.message); }
    }
  } catch (e) { log("reviewSubmissions", e.message); }
  try { log("builds", (await all(`/v1/builds?filter[app]=${APP_ID}&sort=-uploadedDate&limit=50`)).slice(0, 15).map((b) => ({ id: b.id, version: b.attributes.version, uploaded: b.attributes.uploadedDate, state: b.attributes.processingState, expired: b.attributes.expired }))); } catch (e) { log("builds", e.message); }
  return s;
}
