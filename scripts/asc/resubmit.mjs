// Sends the existing POLITIQUE review submission back to Apple (after "Unresolved issues"), changing nothing else.
import { api, all, log } from "./lib.mjs";
import { APP_ID } from "./read.mjs";

const subs = await all(`/v1/apps/${APP_ID}/reviewSubmissions?filter[platform]=IOS`);
const sub = subs.find((s) => ["UNRESOLVED_ISSUES", "READY_FOR_REVIEW"].includes(s.attributes.state));
if (!sub) throw new Error(`no submission to send: ${JSON.stringify(subs.map((s) => s.attributes.state))}`);
log("before", { id: sub.id, ...sub.attributes });
const done = await api(`/v1/reviewSubmissions/${sub.id}`, { method: "PATCH", body: { data: { type: "reviewSubmissions", id: sub.id, attributes: { submitted: true } } } });
log("SUBMITTED", { id: done.data.id, ...done.data.attributes });
