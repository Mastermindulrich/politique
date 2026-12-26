// Submits the version of target.json when an earlier "check" already put it in a review submission:
// it can no longer be edited then, only sent. Stops unless it is exactly that version and build.
import { api, all, log } from "./lib.mjs";
import { APP_ID } from "./read.mjs";
import { target } from "./version.mjs";

export async function submitStaged() {
  const list = await all(`/v1/apps/${APP_ID}/appStoreVersions?filter[platform]=IOS`);
  const v = list.find((x) => x.attributes.versionString === target.version);
  const stateOf = (x) => x?.attributes.appVersionState ?? x?.attributes.appStoreState;
  if (!v || stateOf(v) !== "READY_FOR_REVIEW") return false;
  if (v.attributes.releaseType !== "AFTER_APPROVAL") throw new Error(`release type is ${v.attributes.releaseType}`);
  const build = (await api(`/v1/appStoreVersions/${v.id}/build`)).data?.attributes?.version;
  if (!target.build || build !== target.build) throw new Error(`the version carries build ${build}, not ${target.build}`);
  const sub = (await all(`/v1/apps/${APP_ID}/reviewSubmissions?filter[platform]=IOS`)).find((x) => x.attributes.state === "READY_FOR_REVIEW");
  if (!sub) throw new Error("no review submission waits to be sent");
  const items = await api(`/v1/reviewSubmissions/${sub.id}/items?include=appStoreVersion`);
  const ids = items.data.map((i) => i.relationships?.appStoreVersion?.data?.id);
  if (ids.length !== 1 || ids[0] !== v.id) throw new Error(`the submission holds ${JSON.stringify(ids)}`);
  const done = await api(`/v1/reviewSubmissions/${sub.id}`, { method: "PATCH", body: { data: { type: "reviewSubmissions", id: sub.id, attributes: { submitted: true } } } });
  log("SUBMITTED", { id: done.data.id, build, ...done.data.attributes });
  await new Promise((r) => setTimeout(r, 5000));
  log("version state now", stateOf((await api(`/v1/appStoreVersions/${v.id}`)).data));
  return true;
}
