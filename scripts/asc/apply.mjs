// Fills the listing of the version in target.json (idempotent: every step checks the current value first).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { api, all, log } from "./lib.mjs";
import { APP_ID, state } from "./read.mjs";
import { ensureVersion, target } from "./version.mjs";
import { clipCard } from "./clip.mjs";

const here = (p) => new URL(p, import.meta.url);
const listing = JSON.parse(readFileSync(here("./listing.json"), "utf8"));
const problems = [];
async function step(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { problems.push(`${name}: ${e.message}`); console.log(`FAIL ${name}: ${e.message}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function apply({ submit, check }) {
  await ensureVersion();
  const s = await state();
  if (s.version.attributes.versionString !== target.version) throw new Error("wrong version picked");
  if (submit && !target.build) throw new Error("no build named in target.json");
  const appInfo = s.appInfo.id;
  const version = s.version.id;

  await step("content rights", async () => {
    await api(`/v1/apps/${APP_ID}`, { method: "PATCH", body: { data: { type: "apps", id: APP_ID, attributes: { contentRightsDeclaration: "DOES_NOT_USE_THIRD_PARTY_CONTENT" } } } });
  });

  await step("categories", async () => {
    await api(`/v1/appInfos/${appInfo}`, { method: "PATCH", body: { data: { type: "appInfos", id: appInfo, relationships: {
      primaryCategory: { data: { type: "appCategories", id: "SOCIAL_NETWORKING" } },
      secondaryCategory: { data: { type: "appCategories", id: "NEWS" } },
    } } } });
  });

  // App-level texts (name, subtitle, privacy URL) per language.
  const infoLocs = await all(`/v1/appInfos/${appInfo}/appInfoLocalizations`);
  for (const [locale, t] of Object.entries(listing)) {
    await step(`app info ${locale}`, async () => {
      const attrs = { subtitle: t.subtitle, privacyPolicyUrl: t.privacyPolicyUrl };
      const found = infoLocs.find((l) => l.attributes.locale === locale);
      if (found) await api(`/v1/appInfoLocalizations/${found.id}`, { method: "PATCH", body: { data: { type: "appInfoLocalizations", id: found.id, attributes: attrs } } });
      else await api(`/v1/appInfoLocalizations`, { method: "POST", body: { data: { type: "appInfoLocalizations", attributes: { locale, name: t.name, ...attrs }, relationships: { appInfo: { data: { type: "appInfos", id: appInfo } } } } } });
    });
  }

  // Version texts per language.
  let verLocs = await all(`/v1/appStoreVersions/${version}/appStoreVersionLocalizations`);
  for (const [locale, t] of Object.entries(listing)) {
    await step(`version texts ${locale}`, async () => {
      const attrs = { description: t.description, keywords: t.keywords, promotionalText: t.promotionalText, supportUrl: t.supportUrl, marketingUrl: t.marketingUrl, whatsNew: t.whatsNew };
      const found = verLocs.find((l) => l.attributes.locale === locale);
      if (found) await api(`/v1/appStoreVersionLocalizations/${found.id}`, { method: "PATCH", body: { data: { type: "appStoreVersionLocalizations", id: found.id, attributes: attrs } } });
      else await api(`/v1/appStoreVersionLocalizations`, { method: "POST", body: { data: { type: "appStoreVersionLocalizations", attributes: { locale, ...attrs }, relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: version } } } } } });
    });
  }
  verLocs = await all(`/v1/appStoreVersions/${version}/appStoreVersionLocalizations`);

  // Screenshots: 6.9"/6.7" slot (1290x2796) and 6.3"/6.1" slot (1206x2622), order feed, post, commune, elus, dm.
  const slots = [["APP_IPHONE_67", "1290x2796"], ["APP_IPHONE_61", "1206x2622"]];
  // A new version starts with the screenshots of the one before: only replaced when files are here.
  if (existsSync(here("./shots/"))) for (const loc of verLocs) {
    const lang = loc.attributes.locale.slice(0, 2);
    for (const [type, size] of slots) {
      await step(`screenshots ${loc.attributes.locale} ${type}`, () => screenshots(loc.id, type, `./shots/${size}/${lang}/`));
    }
  }

  // Review notes and the review account carry over from the approved version: left as they are.

  await step("age rating", async () => {
    const attributes = {
      alcoholTobaccoOrDrugUseOrReferences: "NONE", contests: "NONE", gamblingSimulated: "NONE", gunsOrOtherWeapons: "NONE",
      horrorOrFearThemes: "NONE", matureOrSuggestiveThemes: "NONE", medicalOrTreatmentInformation: "NONE", profanityOrCrudeHumor: "NONE",
      sexualContentGraphicAndNudity: "NONE", sexualContentOrNudity: "NONE", violenceCartoonOrFantasy: "NONE", violenceRealistic: "NONE",
      violenceRealisticProlongedGraphicOrSadistic: "NONE",
      gambling: false, unrestrictedWebAccess: false, lootBox: false, advertising: false, ageAssurance: false, parentalControls: false,
      healthOrWellnessTopics: false, messagingAndChat: true, userGeneratedContent: true,
      ...JSON.parse(readFileSync(here("./age-extra.json"), "utf8")),
    };
    await api(`/v1/ageRatingDeclarations/${appInfo}`, { method: "PATCH", body: { data: { type: "ageRatingDeclarations", id: appInfo, attributes } } });
  });
  await step("price free", async () => { try { await api(`/v1/apps/${APP_ID}/appPriceSchedule`); console.log("  already set"); } catch { await pricing(); } });
  await step("availability (all but China mainland)", async () => { try { await api(`/v1/apps/${APP_ID}/appAvailabilityV2`); console.log("  already set"); } catch { await availability(); } });

  if (target.build) await step("app clip card", () => clipCard(version));

  log("problems", problems);
  if (check) { await step("submission check (not submitted)", () => submitForReview(s.version.id, { dryRun: true })); log("problems after check", problems); return; }
  if (submit) {
    if (problems.length) { console.log("NOT SUBMITTED: problems above."); process.exitCode = 1; return; }
    await submitForReview(version);
  }
}

async function screenshots(locId, type, dir) {
  const files = readdirSync(here(dir)).filter((f) => f.endsWith(".png")).sort();
  const sets = await all(`/v1/appStoreVersionLocalizations/${locId}/appScreenshotSets`);
  let set = sets.find((x) => x.attributes.screenshotDisplayType === type);
  if (!set) set = (await api(`/v1/appScreenshotSets`, { method: "POST", body: { data: { type: "appScreenshotSets", attributes: { screenshotDisplayType: type }, relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: locId } } } } } })).data;
  let shots = await all(`/v1/appScreenshotSets/${set.id}/appScreenshots`);
  // Drop failed uploads so they can be redone.
  for (const x of shots.filter((x) => x.attributes.assetDeliveryState?.state === "FAILED" || x.attributes.assetDeliveryState?.state === "AWAITING_UPLOAD")) {
    await api(`/v1/appScreenshots/${x.id}`, { method: "DELETE" });
  }
  shots = await all(`/v1/appScreenshotSets/${set.id}/appScreenshots`);
  for (const f of files) {
    if (shots.some((x) => x.attributes.fileName === f)) continue;
    const buf = readFileSync(here(dir + f));
    const res = (await api(`/v1/appScreenshots`, { method: "POST", body: { data: { type: "appScreenshots", attributes: { fileName: f, fileSize: buf.length }, relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: set.id } } } } } })).data;
    for (const op of res.attributes.uploadOperations) {
      const headers = Object.fromEntries((op.requestHeaders ?? []).map((h) => [h.name, h.value]));
      const r = await fetch(op.url, { method: op.method, headers, body: buf.subarray(op.offset, op.offset + op.length) });
      if (!r.ok) throw new Error(`upload ${f} part ${op.offset}: ${r.status}`);
    }
    await api(`/v1/appScreenshots/${res.id}`, { method: "PATCH", body: { data: { type: "appScreenshots", id: res.id, attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(buf).digest("hex") } } } });
    console.log(`  uploaded ${f}`);
  }
  // Wait for processing, then order by file name.
  for (let i = 0; i < 30; i++) {
    shots = await all(`/v1/appScreenshotSets/${set.id}/appScreenshots`);
    if (shots.every((x) => x.attributes.assetDeliveryState?.state === "COMPLETE")) break;
    if (shots.some((x) => x.attributes.assetDeliveryState?.state === "FAILED")) throw new Error(`processing failed: ${JSON.stringify(shots.map((x) => x.attributes.assetDeliveryState))}`);
    await sleep(5000);
  }
  const order = [...shots].sort((a, b) => a.attributes.fileName.localeCompare(b.attributes.fileName));
  if (order.some((x, i) => x.id !== shots[i].id)) await api(`/v1/appScreenshotSets/${set.id}/relationships/appScreenshots`, { method: "PATCH", body: { data: order.map((x) => ({ type: "appScreenshots", id: x.id })) } });
  if (shots.length !== files.length) throw new Error(`${shots.length} screenshots in the set, ${files.length} files`);
}

async function pricing() {
  const points = await all(`/v1/apps/${APP_ID}/appPricePoints?filter[territory]=USA&limit=200`);
  const free = points.find((p) => Number(p.attributes.customerPrice) === 0);
  if (!free) throw new Error("no free price point");
  await api(`/v1/appPriceSchedules`, { method: "POST", body: {
    data: { type: "appPriceSchedules", relationships: {
      app: { data: { type: "apps", id: APP_ID } },
      baseTerritory: { data: { type: "territories", id: "USA" } },
      manualPrices: { data: [{ type: "appPrices", id: "${p0}" }] },
    } },
    included: [{ type: "appPrices", id: "${p0}", attributes: { startDate: null }, relationships: { appPricePoint: { data: { type: "appPricePoints", id: free.id } } } }],
  } });
}

async function availability() {
  const territories = await all(`/v1/territories?limit=200`);
  const ids = territories.map((t) => t.id);
  const inc = ids.map((id, i) => ({ type: "territoryAvailabilities", id: `\${t${i}}`, attributes: { available: id !== "CHN" }, relationships: { territory: { data: { type: "territories", id } } } }));
  await api(`/v2/appAvailabilities`, { method: "POST", body: {
    data: { type: "appAvailabilities", attributes: { availableInNewTerritories: true }, relationships: {
      app: { data: { type: "apps", id: APP_ID } },
      territoryAvailabilities: { data: inc.map((x) => ({ type: x.type, id: x.id })) },
    } },
    included: inc,
  } });
  console.log(`  ${ids.length} territories, CHN off`);
}

async function submitForReview(version, { dryRun = false } = {}) {
  const subs = await all(`/v1/apps/${APP_ID}/reviewSubmissions?filter[platform]=IOS`);
  let sub = subs.find((x) => x.attributes.state === "READY_FOR_REVIEW");
  if (!sub) sub = (await api(`/v1/reviewSubmissions`, { method: "POST", body: { data: { type: "reviewSubmissions", attributes: { platform: "IOS" }, relationships: { app: { data: { type: "apps", id: APP_ID } } } } } })).data;
  const items = await all(`/v1/reviewSubmissions/${sub.id}/items`);
  if (!items.length) await api(`/v1/reviewSubmissionItems`, { method: "POST", body: { data: { type: "reviewSubmissionItems", relationships: { reviewSubmission: { data: { type: "reviewSubmissions", id: sub.id } }, appStoreVersion: { data: { type: "appStoreVersions", id: version } } } } } });
  log("submission items", (await all(`/v1/reviewSubmissions/${sub.id}/items`)).map((i) => ({ id: i.id, ...i.attributes })));
  if (dryRun) return;
  const done = await api(`/v1/reviewSubmissions/${sub.id}`, { method: "PATCH", body: { data: { type: "reviewSubmissions", id: sub.id, attributes: { submitted: true } } } });
  log("SUBMITTED", { id: done.data.id, ...done.data.attributes });
}
