// The App Store version being prepared (target.json): created when missing, released by Apple as soon
// as it is approved, with the build named there.
import { readFileSync } from "node:fs";
import { api, all, log } from "./lib.mjs";
import { APP_ID } from "./read.mjs";

export const target = JSON.parse(readFileSync(new URL("./target.json", import.meta.url), "utf8"));
const EDITABLE = ["PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "INVALID_BINARY"];

export async function ensureVersion() {
  const list = await all(`/v1/apps/${APP_ID}/appStoreVersions?filter[platform]=IOS`);
  let v = list.find((x) => x.attributes.versionString === target.version);
  if (!v) {
    v = (await api(`/v1/appStoreVersions`, { method: "POST", body: { data: { type: "appStoreVersions", attributes: { platform: "IOS", versionString: target.version, releaseType: "AFTER_APPROVAL" }, relationships: { app: { data: { type: "apps", id: APP_ID } } } } } })).data;
  }
  const state = v.attributes.appVersionState ?? v.attributes.appStoreState;
  if (!EDITABLE.includes(state) && !EDITABLE.includes(v.attributes.appStoreState)) throw new Error(`version ${target.version} is ${state}: not editable`);
  if (v.attributes.releaseType !== "AFTER_APPROVAL") await api(`/v1/appStoreVersions/${v.id}`, { method: "PATCH", body: { data: { type: "appStoreVersions", id: v.id, attributes: { releaseType: "AFTER_APPROVAL", earliestReleaseDate: null } } } });
  if (target.build) {
    const b = (await all(`/v1/builds?filter[app]=${APP_ID}&filter[version]=${target.build}&include=preReleaseVersion`))[0];
    if (!b) throw new Error(`build ${target.build} not found`);
    if (b.attributes.processingState !== "VALID" || b.attributes.expired) throw new Error(`build ${target.build} is ${b.attributes.processingState}`);
    await api(`/v1/appStoreVersions/${v.id}/relationships/build`, { method: "PATCH", body: { data: { type: "builds", id: b.id } } });
  }
  log("version", { id: v.id, version: target.version, state, releaseType: "AFTER_APPROVAL", build: target.build });
  return v.id;
}
