// Sets the App Review contact e-mail, then prints it back.
import { api } from "./lib.mjs";
import { state } from "./read.mjs";
const s = await state();
const rd = (await api(`/v1/appStoreVersions/${s.version.id}/appStoreReviewDetail`)).data;
await api(`/v1/appStoreReviewDetails/${rd.id}`, { method: "PATCH", body: { data: { type: "appStoreReviewDetails", id: rd.id, attributes: { contactEmail: "admin@politique-ci.com" } } } });
const back = (await api(`/v1/appStoreReviewDetails/${rd.id}`)).data.attributes;
console.log("version state:", s.version.attributes.appStoreState);
console.log("contactEmail now:", back.contactEmail, "| name:", back.contactFirstName, back.contactLastName);
