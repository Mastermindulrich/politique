// mode "tools": the App Store side of the 1.0.1 Apple batch (thread "Leverage unused Apple developer tools").
//  - App Analytics: an ONGOING analytics report request (Apple then makes daily reports the
//    health checks can read: installs, sources, crashes, sessions). Created once; listed after.
//  - Capabilities of the app's identifier (App Attest, Declared Age Range, push...), to see what
//    the 1.0.1 build's export will need.
//  - Bundle ids registered for the app and its extensions (App Clip included).
//  - In-App Events and product page experiments already there (none yet: listed only).
// Read-only except the analytics request, which only asks Apple to start producing reports.
import { api, all, log } from "./lib.mjs";
import { APP_ID } from "./read.mjs";

const reqs = await all(`/v1/apps/${APP_ID}/analyticsReportRequests`).catch((e) => { log("analyticsReportRequests error", e.message); return null; });
if (reqs) {
  log("analytics requests", reqs.map((r) => ({ id: r.id, ...r.attributes })));
  if (!reqs.some((r) => r.attributes?.accessType === "ONGOING" && !r.attributes?.stoppedDueToInactivity)) {
    const made = await api("/v1/analyticsReportRequests", { method: "POST", body: { data: { type: "analyticsReportRequests", attributes: { accessType: "ONGOING" }, relationships: { app: { data: { type: "apps", id: APP_ID } } } } } }).catch((e) => ({ error: e.message }));
    log("analytics request created", made?.data ? { id: made.data.id, ...made.data.attributes } : made);
  } else {
    for (const r of reqs) {
      const reports = await all(`/v1/analyticsReportRequests/${r.id}/reports`).catch((e) => [{ error: e.message }]);
      log(`reports of ${r.id}`, reports.map((x) => ({ id: x.id, ...x.attributes })));
    }
  }
}

const ids = await all(`/v1/bundleIds?filter[identifier]=com.politiqueci.app&limit=50`).catch((e) => { log("bundleIds error", e.message); return []; });
log("bundle ids", ids.map((b) => ({ id: b.id, ...b.attributes })));
for (const b of ids) {
  const caps = await all(`/v1/bundleIds/${b.id}/bundleIdCapabilities`).catch((e) => [{ error: e.message }]);
  log(`capabilities of ${b.attributes?.identifier}`, caps.map((c) => c.attributes?.capabilityType ?? c));
}

for (const [name, path] of [
  ["in-app events", `/v1/apps/${APP_ID}/appEvents`],
  ["product page experiments (v2)", `/v2/apps/${APP_ID}/appStoreVersionExperimentsV2`],
  ["custom product pages", `/v1/apps/${APP_ID}/appCustomProductPages`],
  ["app clips", `/v1/apps/${APP_ID}/appClips`],
]) {
  const rows = await all(path).catch((e) => [{ error: e.message.slice(0, 300) }]);
  log(name, rows.map((r) => (r.error ? r : { id: r.id, ...r.attributes })));
}
