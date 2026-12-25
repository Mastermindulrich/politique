// TestFlight testers. mode.txt: "testers" lists beta groups, their builds and recent builds' beta state;
// "testers add <email> <groupId>" adds that address to the group (Apple e-mails the invite), then lists again.
import { readFileSync } from "node:fs";
import { api, all, log } from "./lib.mjs";
import { APP_ID } from "./read.mjs";

const words = readFileSync(new URL("./mode.txt", import.meta.url), "utf8").trim().split(/\s+/);

if (words[1] === "find") {
  const found = await all(`/v1/betaTesters?filter[email]=${encodeURIComponent(words[2])}&include=betaGroups&limit=50`);
  log("FIND", found.length ? found.map((t) => ({ id: t.id, ...t.attributes, groups: t.relationships?.betaGroups?.data?.map((g) => g.id) })) : "no tester with that e-mail");
  process.exit(0);
}
if (words[1] === "add") {
  const [, , email, groupId] = words;
  const found = await all(`/v1/betaTesters?filter[email]=${encodeURIComponent(email)}&filter[apps]=${APP_ID}`);
  if (found.length) {
    log("tester exists", found.map((t) => ({ id: t.id, ...t.attributes })));
    await api(`/v1/betaGroups/${groupId}/relationships/betaTesters`, { method: "POST", body: { data: [{ type: "betaTesters", id: found[0].id }] } });
    log("added existing tester to group", groupId);
    await api(`/v1/betaTesterInvitations`, { method: "POST", ok: [201, 409], body: { data: { type: "betaTesterInvitations", relationships: { app: { data: { type: "apps", id: APP_ID } }, betaTester: { data: { type: "betaTesters", id: found[0].id } } } } } }).then((r) => log("invitation", r ?? "sent")).catch((e) => log("invitation error", e.message));
  } else {
    const r = await api(`/v1/betaTesters`, { method: "POST", body: { data: { type: "betaTesters", attributes: { email }, relationships: { betaGroups: { data: [{ type: "betaGroups", id: groupId }] } } } } });
    log("CREATED tester (Apple sends the invite)", { id: r.data.id, ...r.data.attributes });
  }
}

const groups = await all(`/v1/apps/${APP_ID}/betaGroups`);
for (const g of groups) {
  const a = g.attributes;
  const builds = await all(`/v1/betaGroups/${g.id}/builds?fields[builds]=version,uploadedDate,processingState&limit=50`);
  const testers = await all(`/v1/betaGroups/${g.id}/betaTesters?fields[betaTesters]=email,inviteType,state&limit=200`);
  log(`group ${a.name}`, { id: g.id, internal: a.isInternalGroup, publicLink: a.publicLinkEnabled ? a.publicLink : null, hasAccessToAllBuilds: a.hasAccessToAllBuilds, feedback: a.feedbackEnabled,
    builds: builds.map((b) => b.attributes.version).sort((x, y) => y - x),
    testers: testers.map((t) => `${t.attributes.email?.replace(/^(.).*(@.*)$/, "$1***$2")} ${t.attributes.state ?? ""}`) });
}
const builds = await api(`/v1/builds?filter[app]=${APP_ID}&sort=-uploadedDate&limit=6&include=buildBetaDetail,preReleaseVersion`);
const inc = Object.fromEntries((builds.included ?? []).map((x) => [`${x.type}/${x.id}`, x.attributes]));
log("recent builds", builds.data.map((b) => ({ id: b.id, build: b.attributes.version, version: inc[`preReleaseVersions/${b.relationships.preReleaseVersion.data?.id}`]?.version,
  processing: b.attributes.processingState, expired: b.attributes.expired,
  beta: inc[`buildBetaDetails/${b.relationships.buildBetaDetail.data?.id}`] })));
