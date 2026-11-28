#!/usr/bin/env node
/* tools/demo-marimo.mjs — a StandaloneHtml document whose blocks are live marimo results.
 *
 *   npm run demo:marimo                     reader flavour (no editor), picker blocked by the frame
 *   npm run demo:marimo -- --trusted        the same page top-level: Edit prose → Save doc.json works
 *   npm run demo:marimo -- --mode=edit      a *draft*: the real editor over live results
 *   npm run demo:marimo -- --mode=comment   a *review*: comment mode, results still live
 *   npm run demo:marimo -- --no-serve       refresh the generated files and stop
 *
 * The demo is a real project, not a generated one:
 *
 *   demo/marimo/analysis.py                 the notebook
 *   demo/marimo/studio/analysis/report/     the view — doc.json, library.html, hosts.json,
 *                                           assets/, and the build inputs a provider reads
 *
 * This script refreshes what is *generated* (the page template, the library, the notebook's
 * vocabulary) and serves it. It never copies the authored files anywhere, so an edit saved
 * from the page lands on `doc.json` in this working tree and survives a restart.
 */
import fs from "node:fs";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEMO = path.join(ROOT, "demo/marimo");
const VIEW = path.join(DEMO, "studio/analysis/report");
const PROVIDER = path.join(ROOT, "integrations/marimo");
const TEMPLATE = path.join(ROOT, ".test-tmp/marimo-template");

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  /* Both `--mode edit` and `--mode=edit`: the second is what npm scripts tend to write. */
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const at = args.indexOf(`--${name}`);
  if (at === -1) return fallback;
  const value = args[at + 1];
  return value && !value.startsWith("--") ? value : true;
};
const serve = !args.includes("--no-serve");
const open = args.includes("--open");
const trusted = args.includes("--trusted");
const mode = String(flag("mode", "view"));
const port = Number(flag("port", 8149));

if (!["view", "edit", "comment"].includes(mode)) {
  console.error(`demo:marimo: unknown --mode ${mode} (view, edit, comment)`);
  process.exit(1);
}

const UV = process.env.UV || path.join(process.env.HOME || "", ".local/bin/uv");
const UVX = process.env.UVX || path.join(process.env.HOME || "", ".local/bin/uvx");
const ENV = {...process.env, PATH: `${path.dirname(UV)}:${process.env.PATH}`, UV};

function fail(message, hint) {
  console.error(`demo:marimo: ${message}`);
  if (hint) console.error(`  ${hint}`);
  process.exit(1);
}

/* ---- 1. the page template -------------------------------------------------
   The flavour is the mode: a reader, a draft, or a review. Asking this repository for it is
   the point — the demo cannot drift from the document the runtime actually ships. */
function refreshTemplate() {
  fs.rmSync(TEMPLATE, {recursive: true, force: true});
  const result = spawnSync("node", ["build.mjs", "view", `--mode=${mode}`, `--out=${path.relative(ROOT, TEMPLATE)}`],
    {cwd: ROOT, stdio: "inherit"});
  if (result.status !== 0) fail("`node build.mjs view` failed", "run `npm run build` first if the source is inconsistent");
  fs.copyFileSync(path.join(TEMPLATE, "viewer-template.html"), path.join(VIEW, "runtime.html"));
  fs.copyFileSync(path.join(TEMPLATE, "viewer-template.json"), path.join(VIEW, "viewer-template.json"));
}

/* ---- 2. sync --------------------------------------------------------------
   Reads the notebook, writes `hosts.json`, regenerates `library.html` from the body. Runs in
   the environment the server will use, so `marimo-studio` is the same one. */
function sync() {
  console.log("demo:marimo: syncing the notebook's vocabulary into the view");
  const result = spawnSync(UVX, [
    "--with", "marimo-studio",
    "--with", "marimo==0.25.2",
    "--with-editable", PROVIDER,
    "python", "-m", "marimo_doc", "sync",
    "--target", "analysis.py",
    "--view", "report",
  ], {cwd: DEMO, stdio: "inherit", env: ENV});
  if (result.status !== 0) fail("`marimo-doc sync` reported a problem", "fix the block it names, or run it by hand with --allow-missing");
}

/* ---- 3. serve -------------------------------------------------------------
   `marimo run` is the deployment the view was measured against: the notebook is in run mode,
   so the document gets a session, and Studio builds the view on the first request. */
function start() {
  const child = spawn(UVX, [
    "--with", "marimo-studio",
    "--with", "marimo==0.25.2",
    "--with-editable", PROVIDER,
    "marimo", "run", "analysis.py",
    "--no-token",
    "--headless",
    "--port", String(port),
  ], {cwd: DEMO, stdio: ["ignore", "pipe", "inherit"], env: ENV});

  let announced = false;
  child.stdout.on("data", (chunk) => {
    process.stdout.write(chunk);
    if (announced || !/URL:\s+http/.test(String(chunk))) return;
    announced = true;
    setTimeout(() => announce(`http://127.0.0.1:${port}/report/`), 1500);
  });
  child.on("exit", (code) => {
    if (code && code !== 0) fail(`marimo run exited with ${code}`);
  });
  const stop = () => child.kill("SIGINT");
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  function announce(url) {
    const rel = (file) => path.relative(ROOT, path.join(VIEW, file));
    const edit = mode === "view"
      ? `  edit this:   ${rel("doc.json")}  — or press "Edit prose", then "Save doc.json"`
      : mode === "edit"
        ? "  a draft: the editor is live; results stay live and paginate around what you type"
        : "  a review: comment mode over live results";
    console.log(`
  ── the document (${mode}${trusted ? ", trusted" : ""}) ────────────────────────────────
  ${url}

  ${rel("doc.json")}      prose + block order
  ${rel("library.html")}  one host per result (generated)
  ${rel("hosts.json")}    what the notebook can be asked for (generated)
  ${path.relative(ROOT, path.join(DEMO, "analysis.py"))}     the notebook
${edit}
${trusted ? "" : "\n  (framed by Studio: the picker is blocked, so Save downloads doc.json.\n   Add --trusted to make the page top-level and write it in place.)\n"}
  check it:   node demo/marimo/check.mjs --shots
  capture it: node demo/marimo/snapshot.mjs
`);
    if (open) spawnSync("open", [url], {stdio: "ignore"});
  }
}

refreshTemplate();
console.log(`demo:marimo: ${path.relative(ROOT, VIEW)} — ${mode} flavour`);
if (!args.includes("--no-sync")) sync();
if (!serve) process.exit(0);
start();
