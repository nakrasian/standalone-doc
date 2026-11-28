#!/usr/bin/env node
/* tools/demo-marimo.mjs — a StandaloneHtml document whose blocks are live marimo results.
 *
 *   npm run demo:marimo           generates the view project, serves it, prints the URL
 *   npm run demo:marimo -- --no-serve      write it and stop (inspect the tree)
 *   npm run demo:marimo -- --port 8140 --open
 *
 * What runs is the real thing, with no mocks:
 *
 *   demo/marimo/analysis.py          the notebook (five showable results)
 *   demo/marimo/doc.json             the authored body: prose, headings, slots
 *   demo/marimo/library.html         one empty host per result
 *   demo/marimo/provider/            the view provider, installed by entry point
 *   dist/viewer.html                 the shipped StandaloneHtml viewer, copied in as the page
 *
 * The generator writes the view project into .test-tmp/marimo-demo/ (a scratch tree, so the
 * committed demo stays sources only), then starts `marimo run` with the provider installed.
 * Studio builds the view from the template and stamps each host's site id; the page's own
 * runtime moves each host into its block, paginates, and states any failure in place.
 */
import fs from "node:fs";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "demo/marimo");
const RUN = path.join(ROOT, ".test-tmp/marimo-demo");
const VIEWER = path.join(ROOT, "dist/viewer.html");

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  if (at === -1) return fallback;
  const value = args[at + 1];
  return value && !value.startsWith("--") ? value : true;
};
const serve = !args.includes("--no-serve");
const open = args.includes("--open");
const port = Number(flag("port", 8149));

function fail(message, hint) {
  console.error(`demo:marimo: ${message}`);
  if (hint) console.error(`  ${hint}`);
  process.exit(1);
}

/* ---- 1. the page template -------------------------------------------------
   `dist/viewer.html` is the read-only flavour of this document: same pagination, same
   styles, no editor. It is a build output, so a stale or missing one is a rebuild, not a
   guess. */
function ensureViewer() {
  if (!fs.existsSync(VIEWER)) {
    fail("dist/viewer.html is missing", "run: npm run build");
  }
  const viewer = fs.readFileSync(VIEWER, "utf8");
  for (const marker of ['id="app-shell"', 'id="marimo-library"', 'id="hosts"', 'id="content"']) {
    if (!viewer.includes(marker)) {
      fail(`dist/viewer.html has no ${marker}`, "run: npm run build, then this again");
    }
  }
  return viewer;
}

/* ---- 2. the view project --------------------------------------------------
   A view is a folder with `view.toml` and the files its provider declared. Studio reads the
   entry point from the provider package and finds the view by name. */
function writeProject() {
  fs.rmSync(RUN, {recursive: true, force: true});
  const view = path.join(RUN, "studio/analysis/report");
  fs.mkdirSync(view, {recursive: true});

  fs.copyFileSync(path.join(SRC, "analysis.py"), path.join(RUN, "analysis.py"));
  for (const file of ["doc.json", "library.html"]) {
    fs.copyFileSync(path.join(SRC, file), path.join(view, file));
  }
  /* The page template travels as a build input; the provider assembles the entry from it. */
  fs.copyFileSync(VIEWER, path.join(view, "runtime.html"));

  fs.writeFileSync(path.join(view, "view.toml"), 'schema = 1\nprovider = "docview/doc"\n');
  fs.copyFileSync(path.join(SRC, "AGENTS.md"), path.join(view, "AGENTS.md"));

  /* The provider is a local package. `uv` needs the path source declared, and so does
     `marimo-studio view export` if you try that from this tree. */
  fs.cpSync(path.join(SRC, "provider"), path.join(RUN, "provider"), {recursive: true});
  fs.rmSync(path.join(RUN, "provider/docview.egg-info"), {recursive: true, force: true});
  fs.writeFileSync(
    path.join(RUN, "pyproject.toml"),
    `[project]
name = "marimo-demo"
version = "0.0.0"
requires-python = ">=3.10"
dependencies = ["marimo-studio>=0.4,<0.5", "docview"]

[tool.uv.sources]
docview = { path = "provider", editable = true }
`,
  );
  return view;
}

/* ---- 3. serve -------------------------------------------------------------
   `marimo run` is the deployment the view was measured against: the notebook is in run mode,
   so the document gets a session, and Studio builds the view on the first request. */
function start(view) {
  const uv = process.env.UVX || "uvx";
  const child = spawn(
    uv,
    [
      "--with", "marimo-studio",
      "--with", "marimo==0.25.2",
      "--with-editable", "./provider",
      "marimo", "run", "analysis.py",
      "--no-token",
      "--headless",
      "--port", String(port),
    ],
    {
      cwd: RUN,
      stdio: ["ignore", "pipe", "inherit"],
      env: {...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH}`},
    },
  );

  let ready = false;
  child.stdout.on("data", (chunk) => {
    const text = String(chunk);
    process.stdout.write(text);
    if (ready || !/URL:\s+http/.test(text)) return;
    ready = true;
    const url = `http://127.0.0.1:${port}/report/`;
    setTimeout(() => announce(url), 1500);
  });
  child.on("exit", (code) => {
    if (code && code !== 0) fail(`marimo run exited with ${code}`);
  });
  const stop = () => child.kill("SIGINT");
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  function announce(url) {
    console.log(`
  ── the document ────────────────────────────────────────────────────────────
  ${url}
  ${`http://127.0.0.1:${port}/`.padEnd(url.length + 2)}  (Studio's view wrapper, if you want it)

  ${path.relative(ROOT, path.join(view, "doc.json"))}   prose + block order
  ${path.relative(ROOT, path.join(view, "library.html"))}   one host per result
  ${path.relative(ROOT, path.join(RUN, "analysis.py"))}   the notebook
  ────────────────────────────────────────────────────────────────────────────

  Change the region control: the headline, chart, table and inline total all follow.
  Then stop this process, edit doc.json, and run it again — a build re-plans the pages.
`);
    if (open) spawnSync("open", [url], {stdio: "ignore"});
  }
}

ensureViewer();
const view = writeProject();
console.log(`demo:marimo: wrote ${path.relative(ROOT, RUN)} (view "report")`);
if (!serve) {
  console.log(`  next: cd ${path.relative(ROOT, RUN)} && marimo run analysis.py --port ${port}`);
  process.exit(0);
}
start(view);
