// Pure checks: phone numbers for log-in. Run: node --experimental-strip-types tests/phone.test.mts
import { normalizePhone, formatPhone } from "../lib/phone.ts";

let passed = 0;
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`ASSERT ${m}: ${String(a)} !== ${String(b)}`); passed++; };
eq(normalizePhone("07 01 02 03 04"), "+2250701020304", "local mobile");
eq(normalizePhone("+225 05-01-02-03-04"), "+2250501020304", "with +225 and dashes");
eq(normalizePhone("00225 0101020304"), "+2250101020304", "00 prefix");
eq(normalizePhone("27 22 44 55 66"), "+2252722445566", "fixed line");
eq(normalizePhone("+33 6 12 34 56 78"), "+33612345678", "abroad");
eq(normalizePhone("0801020304"), null, "not an Ivorian prefix");
eq(normalizePhone("+225 701020304"), null, "old 8-digit number");
eq(normalizePhone("bonjour"), null, "not a number");
eq(formatPhone("+2250701020304"), "+225 07 01 02 03 04", "display");
console.log(`phone OK: ${passed} checks passed`);
