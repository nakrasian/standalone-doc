#!/usr/bin/env node
/* demo/marimo/snapshot.mjs — capture each block's result to a PNG the document can fall back to.
 *
 *   npm run demo:marimo            (in one shell)
 *   node demo/marimo/snapshot.mjs  (in another)
 *
 * Writes studio/analysis/report/assets/<kind>-<target>.png, one per block. The provider turns a
 * file with that name into the slot's authored fallback, so it shows until the live host
 * resolves, and it is what a reader without a notebook — or a printout — sees. Commit them,
 * or do not: the convention is "a file that exists", so removing one is how you drop it.
 *
 * A capture is a *picture*. It has no state, no dialog and no control; the live host replaces
 * it the moment the session answers, which is why this is a fallback and not an export.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {chromium} from "@playwright/test";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "demo/marimo/studio/analysis/report/assets");
const base = (process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "http://127.0.0.1:8149/report/");

const slug = (key) => {
  const [kind, ...rest] = key.split(":");
  return `${kind}-${rest.join(":").replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "")}`;
};

const browser = await chromium.launch();
const page = await browser.newPage({viewport: {width: 1100, height: 1180}});
await page.goto(base, {waitUntil: "domcontentloaded"});

await page.waitForFunction(
  () => document.documentElement.dataset.marimoStudioState === "ready" || [...document.querySelectorAll("iframe")].length > 0,
  null,
  {timeout: 30_000},
).catch(() => {});

let frame = null;
for (let attempt = 0; attempt < 60 && !frame; attempt += 1) {
  for (const candidate of page.frames()) {
    if (await candidate.locator("#app-shell").count().catch(() => 0)) { frame = candidate; break; }
  }
  if (!frame) await page.waitForTimeout(250);
}
if (!frame) {
  console.error("snapshot: the document never mounted");
  process.exit(1);
}

await frame.waitForFunction(
  () => [...document.querySelectorAll("[data-marimo-slot]")].every((slot) => ["live", "missing", "error", "unavailable"].includes(slot.getAttribute("data-marimo-state") || "")),
  null,
  {timeout: 30_000},
).catch(() => {});
/* A widget that animates its first paint would be captured half-drawn. */
await page.waitForTimeout(700);

const slots = await frame.evaluate(() => [...document.querySelectorAll("#content > [data-marimo-slot]")]
  .map((slot) => ({
    key: slot.getAttribute("data-marimo-slot"),
    state: slot.getAttribute("data-marimo-state"),
  })));

fs.mkdirSync(OUT, {recursive: true});
let captured = 0;
for (const slot of slots) {
  const handle = await frame.$(`#content > [data-marimo-slot="${slot.key}"]`);
  if (!handle) continue;
  const name = `${slug(slot.key)}.png`;
  if (slot.state !== "live") {
    console.log(`  · ${slot.key}: ${slot.state} — not captured (a capture of a failure is not a result)`);
    continue;
  }
  await handle.scrollIntoViewIfNeeded().catch(() => {});
  await handle.screenshot({path: path.join(OUT, name)}).catch((error) => {
    console.error(`  ! ${slot.key}: ${error.message}`);
  });
  captured += 1;
  console.log(`  + assets/${name}  (${slot.key})`);
}

console.log(`snapshot: ${captured}/${slots.length} blocks captured into ${path.relative(ROOT, OUT)}/`);
await browser.close();
