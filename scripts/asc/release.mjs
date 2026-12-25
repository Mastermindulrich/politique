// Releases the approved POLITIQUE 1.0 (build 72) that waits for a manual developer release. Changes nothing else.
import { api, all, log } from "./lib.mjs";
import { APP_ID } from "./read.mjs";

const versions = await all(`/v1/apps/${APP_ID}/appStoreVersions?filter[platform]=IOS&include=build`);
log("versions", versions.map((v) => ({ id: v.id, version: v.attributes.versionString, state: v.attributes.appStoreState, appVersionState: v.attributes.appVersionState, releaseType: v.attributes.releaseType })));
const v = versions.find((x) => x.attributes.versionString === "1.0");
if (!v) throw new Error("version 1.0 not found");
const build = await api(`/v1/appStoreVersions/${v.id}/build`);
log("1.0 build", { id: build.data?.id, number: build.data?.attributes?.version });
if (build.data?.attributes?.version !== "72") throw new Error(`1.0 carries build ${build.data?.attributes?.version}, not 72: stopping`);
const state = v.attributes.appVersionState ?? v.attributes.appStoreState;
if (!["PENDING_DEVELOPER_RELEASE"].includes(v.attributes.appStoreState) && state !== "PENDING_DEVELOPER_RELEASE") {
  log("NOT RELEASED", `state is ${state}; release only acts on PENDING_DEVELOPER_RELEASE`);
} else {
  const r = await api(`/v1/appStoreVersionReleaseRequests`, { method: "POST", body: { data: { type: "appStoreVersionReleaseRequests", relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: v.id } } } } } });
  log("RELEASE REQUESTED", r.data);
}
for (let i = 0; i < 10; i++) {
  const now = await api(`/v1/appStoreVersions/${v.id}`);
  log(`after ${i * 30}s`, { state: now.data.attributes.appStoreState, appVersionState: now.data.attributes.appVersionState });
  if (now.data.attributes.appStoreState === "READY_FOR_SALE") break;
  await new Promise((r) => setTimeout(r, 30000));
}
const app = await api(`/v1/apps/${APP_ID}`);
log("app", { name: app.data.attributes.name, bundleId: app.data.attributes.bundleId, url: `https://apps.apple.com/app/id${APP_ID}` });
