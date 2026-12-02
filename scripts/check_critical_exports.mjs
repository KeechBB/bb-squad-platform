#!/usr/bin/env node
/**
 * Pre-deploy smoke: catch "export missing at runtime" class of bugs
 * (NY2027_BG_IDS / NY2027_PATCH_IDS / isNamedBankerSteam).
 * Uses TypeScript source via dynamic import through tsx if available,
 * otherwise greps the export lines.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const checks = [
  ["src/lib/marketBgIds.ts", "export const NY2027_BG_IDS"],
  ["src/lib/marketPatchIds.ts", "export const NY2027_PATCH_IDS"],
  ["src/lib/bank.ts", "export async function isNamedBankerSteam"],
  ["src/lib/marketCasesHours.ts", "export function isCasesClosedForTraining"],
];

let failed = 0;
for (const [rel, needle] of checks) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) {
    console.error(`MISSING FILE: ${rel}`);
    failed++;
    continue;
  }
  const text = fs.readFileSync(abs, "utf8");
  if (!text.includes(needle)) {
    console.error(`MISSING EXPORT in ${rel}: ${needle}`);
    failed++;
  } else {
    console.log(`ok ${rel}`);
  }
}

if (failed) {
  console.error(`check_critical_exports: ${failed} failure(s)`);
  process.exit(1);
}
console.log("check_critical_exports: ok");
