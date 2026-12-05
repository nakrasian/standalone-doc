#!/usr/bin/env node
/* demo/marimo/check.mjs — drive the demo document and assert what it promises.
 *
 *   npm run demo:marimo            (in one shell)
 *   node demo/marimo/check.mjs     (in another, with --shots for screenshots)
 *
 * The demo serves the page top-level (trusted) by default, but check.mjs still looks for the
 * frame that holds `#app-shell` so it also works against a framed Studio view.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {chromium} from "@playwright/test";

const base = (process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "http://127.0.0.1:8149/report/");
const shots = process.argv.includes("--shots");
const results = [];
const check = (name, pass, detail = "") => results.push({name, pass: Boolean(pass), detail});

const browser = await chromium.launch();
/* Tall enough for one whole sheet (8.5×11in at 96dpi ≈ 1056px) plus the reader's bar:
   a screenshot of "page 1" that is cut by the window is not a screenshot of page 1. */
const page = await browser.newPage({viewport: {width: 1100, height: 1180}});
const response = await page.goto(base, {waitUntil: "domcontentloaded"});
check("the view answers", response?.status() === 200, `HTTP ${response?.status()}`);

/* Studio's state is on the wrapper's <html> in framed mode, and on the view in trusted mode. */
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
check("the document mounts", Boolean(frame));
if (!frame) { report(); process.exit(1); }

const settled = () => frame.evaluate((expected) => {
  const slots = [...document.querySelectorAll("[data-marimo-slot]")];
  return slots.every((slot) => slot.getAttribute("data-marimo-state") === "live")
    && (expected === undefined || Number(document.querySelector("[mo-value='summary.orders']")?.marimoValue) === expected);
}, undefined);

await frame.waitForFunction(
  () => [...document.querySelectorAll("[data-marimo-slot]")].every((slot) => ["live", "missing", "error", "unavailable"].includes(slot.getAttribute("data-marimo-state") || "")),
  null,
  {timeout: 30_000},
).catch(() => {});

const doc = await frame.evaluate(() => {
  const pagination = globalThis.StandaloneDoc?.modules?.pagination;
  const slots = [...document.querySelectorAll("[data-marimo-slot]")];
  return {
    title: document.title,
    mode: document.documentElement.dataset.mode,
    shell: Boolean(document.getElementById("app-shell")),
    editable: document.getElementById("content")?.getAttribute("contenteditable"),
    hosts: [...document.querySelectorAll("marimo-cell, marimo-output, [mo-value]")].map((host) => ({
      key: host.getAttribute("name") || host.getAttribute("value") || host.getAttribute("mo-value"),
      state: host.dataset.state || null,
      moved: Boolean(host.closest("[data-marimo-slot]")),
    })),
    placed: [...document.querySelectorAll("marimo-cell, marimo-output, [mo-value]")].filter((host) => host.closest("[data-marimo-slot]")).length,
    parked: [...document.querySelectorAll("marimo-cell, marimo-output, [mo-value]")].filter((host) => !host.closest("[data-marimo-slot]")).length,
    available: globalThis.StandaloneDoc?.modules?.hosts?.available?.().length ?? null,
    endpoint: globalThis.DocEdit?.body?.()?.save?.url ?? null,
    blocks: slots.map((slot) => ({
      key: slot.getAttribute("data-marimo-slot"),
      state: slot.getAttribute("data-marimo-state"),
      notices: slot.querySelectorAll("[data-marimo-notice]").length,
      snapshot: slot.querySelectorAll("[data-marimo-snapshot]").length,
    })),
    pages: pagination?.pageCount?.() ?? document.querySelectorAll("#sheets > *").length,
    heading: document.querySelector("#content > h1")?.textContent?.trim() ?? "",
    firstParagraph: document.querySelector("#content > p")?.textContent?.trim() ?? "",
    inline: {
      orders: document.querySelector("[mo-value='summary.orders']")?.marimoValue ?? null,
      share: document.querySelector("[mo-value='summary.share_label']")?.marimoValue ?? null,
      inSentence: Boolean(document.querySelector("p [data-marimo-slot='value:summary.orders'] [mo-value='summary.orders']")),
      sentence: document.querySelector("p [data-marimo-slot='value:summary.orders']")?.closest("p")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
    },
    /* A rendered result, measured by what it is: text for the ones that are prose-shaped,
       and a length for the ones whose internals are a widget's business. */
    rendered: Object.fromEntries(["period_control", "region_control", "target_control", "kpis", "headline", "table", "verdict", "method"].map((name) => [
      name,
      {
        length: document.querySelector(`marimo-cell[name='${name}']`)?.innerHTML.length ?? 0,
        text: document.querySelector(`marimo-cell[name='${name}']`)?.textContent?.replace(/\s+/g, " ").trim().slice(0, 60) ?? "",
      },
    ])),
    docData: Boolean(document.getElementById("doc-data")),
    edit: document.documentElement.dataset.docEdit ?? null,
    modules: Object.keys(globalThis.StandaloneDoc.modules).sort(),
    commentLayer: Boolean(document.getElementById("comment-layer")),
    slotEditable: document.querySelector("#content > [data-marimo-slot]")?.getAttribute("contenteditable") ?? null,
    settings: JSON.parse(document.getElementById("doc-settings").textContent).mode,
  };
});

check("it is a document of a known flavour", ["view", "edit", "comment"].includes(doc.mode), `mode=${doc.mode}`);
check("the shell is there", doc.shell);
check("the title comes from doc.json", /quarterly review/i.test(doc.title), doc.title);
check("every result is live", doc.hosts.length >= 9 && doc.hosts.every((host) => host.state === "ready"),
  doc.hosts.map((host) => `${host.key}=${host.state}`).join(" "));
check("every placed result was moved into a block", doc.placed === doc.blocks.length && doc.blocks.length >= 9,
  `${doc.placed} placed, ${doc.blocks.length} blocks`);
check("the hidden library keeps the unplaced catalog", doc.parked >= 1 && doc.available === doc.parked,
  `${doc.parked} parked, ${doc.available} available`);
check("every block is live, with no notice", doc.blocks.every((block) => block.state === "live" && block.notices === 0),
  doc.blocks.map((block) => `${block.key}=${block.state}`).join(" "));
check("the prose is the author's", doc.heading === "Regional orders" && doc.firstParagraph.startsWith("A quarterly review"),
  `${doc.heading} · ${doc.firstParagraph.slice(0, 40)}…`);
check("it paginates", doc.pages > 2, `${doc.pages} pages`);
check("the inline totals are the notebook's", Number(doc.inline.orders) === 730 && doc.inline.share !== null,
  `${doc.inline.orders} · ${doc.inline.share}`);
check("an inline value is in its sentence", doc.inline.inSentence && /total is 730 orders/.test(doc.inline.sentence),
  doc.inline.sentence.slice(0, 56));
/* A result is not text, in any mode: the caret may not enter one. */
check("a result is never editable", doc.slotEditable === "false", `slot contenteditable=${doc.slotEditable}`);
check("the template's flavour is the document's mode", doc.settings === doc.mode, `settings=${doc.settings} mode=${doc.mode}`);

/* The notebook's UI survived the move: every result rendered something, and the shapes
   that are not text — a callout, an accordion, a table — are present as their own content.
   `document.querySelectorAll` sees light DOM only, so a locator is what proves a widget. */
const rendered = Object.entries(doc.rendered);
check("every result rendered something", rendered.every(([, info]) => info.length > 40),
  rendered.map(([name, info]) => `${name}:${info.length}`).join(" "));
const widgetCounts = {
  dropdown: await frame.locator("marimo-dropdown select").count(),
  text: await frame.locator("marimo-cell[name='period_control'] input").count(),
  slider: await frame.locator("marimo-cell[name='target_control'] [role=slider]").count(),
  table: await frame.locator("marimo-cell[name='table'] table, marimo-cell[name='table'] [role=grid]").count(),
};
check("the controls are controls", Object.values(widgetCounts).every((count) => count > 0),
  Object.entries(widgetCounts).map(([name, count]) => `${name}:${count}`).join(" "));
/* A renderer's internals live in its own shadow root, so the assertion goes through a
   locator (which pierces) rather than through `textContent` (which does not). */
const calloutText = await frame.locator("marimo-cell[name='verdict']").getByText(/the target/).first().textContent().catch(() => "");
const accordionText = await frame.locator("marimo-cell[name='method']").getByText(/Where do these numbers come from/).first().textContent().catch(() => "");
check("the callout and the accordion are their own content", Boolean(calloutText) && Boolean(accordionText),
  `${calloutText} · ${accordionText.slice(0, 40)}`);

/* One editing surface, chosen by the flavour:
     view    — the prose layer and the body it would rewrite
     edit    — the real editor: toolbar, undo, headings; no second bar
     comment — comments, and prose that is not yours to change */
if (doc.mode === "view") {
  check("a view ships the prose layer and its body", doc.edit === "on" && doc.docData, `data-doc-edit=${doc.edit}`);
  check("a view is not editable until you say so", doc.editable === "false", `contenteditable=${doc.editable}`);
} else if (doc.mode === "edit") {
  check("a draft is the real editor", doc.modules.includes("editor") && doc.modules.includes("toolbar")
    && doc.editable === "true", `modules=${doc.modules.length}, contenteditable=${doc.editable}`);
  /* No second bar — but the body travels, because the editor's Save writes it. */
  check("a draft carries its body and no second bar", doc.edit === null && doc.docData,
    `data-doc-edit=${doc.edit} doc-data=${doc.docData}`);
} else {
  check("a review is comments over live results", doc.modules.includes("comments") && Boolean(doc.commentLayer)
    && doc.editable === "false", `modules=${doc.modules.length}, contenteditable=${doc.editable}`);
  check("a review carries its body and no prose bar", doc.edit === null && doc.docData,
    `data-doc-edit=${doc.edit} doc-data=${doc.docData}`);
}

async function shoot(name, sheetIndex = 0) {
  await frame.evaluate((index) => {
    const sheets = [...document.querySelectorAll(".sheet")];
    const sheet = sheets[Math.min(index, sheets.length - 1)];
    if (sheet) sheet.scrollIntoView({block: "start"});
  }, sheetIndex);
  await page.waitForTimeout(350);
  await page.screenshot({path: `demo/marimo/shots/${name}.png`});
}

if (shots) {
  /* A numbered set is the reader's document; the other flavours get one picture each, so a
     later run of a different mode cannot overwrite them. */
  if (doc.mode === "view") {
    await shoot("01-document", 0);
    await shoot("02-chart-and-table", 1);
    await shoot("03-controls-and-verdict", 2);
    await shoot("04-last-page", 99);
  } else {
    await shoot(`${doc.mode}-mode`, 0);
  }
}

/* ---- a control in the document drives the session ---- */

async function selectRegion(value, expected) {
  await frame.locator("marimo-dropdown select").first().selectOption(value);
  /* A rerun passes through `stale`; wait for the value the control implies, not for a
     liveness state that was true before the click. */
  await frame.waitForFunction((want) => Number(document.querySelector("[mo-value='summary.orders']")?.marimoValue) === want,
    expected, {timeout: 20_000}).catch(() => {});
}

await selectRegion("East", 885);
/* The value settles first; the chart and table are separate results. Wait for every
   placed slot to report live before reading the document, or a `pending` block is read as
   a stale one. */
await frame.waitForFunction(
  () => [...document.querySelectorAll("[data-marimo-slot]")].every((slot) => slot.getAttribute("data-marimo-state") === "live"),
  null, {timeout: 25_000}).catch(() => {});
await frame.waitForFunction(
  () => document.querySelector("marimo-output[value='chart'] svg rect[fill='#2f6fed']")?.getAttribute("x") !== "0",
  null, {timeout: 10_000}).catch(() => {});
const east = await frame.evaluate(() => ({
  orders: Number(document.querySelector("[mo-value='summary.orders']")?.marimoValue),
  headline: document.querySelector("marimo-cell[name='headline']")?.textContent?.trim() ?? "",
  chart: document.querySelector("marimo-output[value='chart'] svg rect[fill='#2f6fed']")?.getAttribute("x") ?? null,
  blocks: [...document.querySelectorAll("[data-marimo-slot]")].map((slot) => slot.getAttribute("data-marimo-state")),
  copies: document.querySelectorAll("marimo-cell[name='headline']").length,
}));
check("the inline value follows the control", east.orders === 885, String(east.orders));
check("the headline follows", /East/.test(east.headline) && /885/.test(east.headline), east.headline);
check("the chart follows", east.chart !== null && east.chart !== "0", `blue bar x=${east.chart}`);
check("no block was re-created by the update", east.copies === 1 && east.blocks.every((state) => state === "live"),
  `${east.copies} headline host(s), ${east.blocks.join(",")}`);

/* A text input is a cell too: the headline reads the period, so typing moves it. */
const periodInput = frame.locator("marimo-cell[name='period_control'] input").first();
if (await periodInput.count()) {
  /* marimo's text input commits on blur/Enter, not on every keystroke: fill alone leaves
     the notebook believing the old value. */
  await periodInput.click();
  await periodInput.fill("Q4");
  await periodInput.press("Tab");
  await frame.waitForFunction(() => /Q4/.test(document.querySelector("marimo-cell[name='headline']")?.textContent || ""), null, {timeout: 15_000}).catch(() => {});
  const headline = await frame.evaluate(() => document.querySelector("marimo-cell[name='headline']")?.textContent?.trim() ?? "");
  check("a text input drives the page", /Q4/.test(headline), headline);
}

/* A slider that crosses the target flips the callout's kind — a computed block, not a
   styled one. */
const slider = frame.locator("marimo-cell[name='target_control'] input[type=range]").first();
if (await slider.count()) {
  await slider.fill("900").catch(async () => {
    await slider.evaluate((node) => {
      node.value = "900";
      node.dispatchEvent(new Event("input", {bubbles: true}));
      node.dispatchEvent(new Event("change", {bubbles: true}));
    });
  });
  await frame.waitForFunction(
    () => [...document.querySelectorAll("[data-marimo-slot]")].every((slot) => slot.getAttribute("data-marimo-state") === "live"),
    null, {timeout: 20_000}).catch(() => {});
  const verdict = await frame.evaluate(() => document.querySelector("marimo-cell[name='verdict']")?.textContent?.trim() ?? "");
  check("the slider changes the verdict", /short of the target/.test(verdict), verdict.slice(0, 60));
}

/* ---- the write path (a view's) ---- */
if (doc.mode === "view") {

const roundTrip = await frame.evaluate(() => {
  if (!globalThis.DocEdit) return null;
  const original = globalThis.DocEdit.body().content;
  const serialized = globalThis.DocEdit.serialize();
  return {
    lines: serialized.trim().split("\n").length,
    same: serialized.trim() === String(original).trim(),
    slots: (serialized.match(/data-marimo-slot=/g) || []).length,
    snapshots: (serialized.match(/data-marimo-snapshot/g) || []).length,
    session: (serialized.match(/data-marimo-host|data-marimo-state|data-marimo-fallback|data-page-start/g) || []).length,
    firstParagraph: serialized.split("\n").find((line) => line.startsWith("<p>"))?.replace(/<[^>]+>/g, "").slice(0, 30),
  };
});
check("the page serializes back to its body, one serializer",
  roundTrip && roundTrip.same && roundTrip.slots > 8 && roundTrip.snapshots > 6 && roundTrip.session === 0,
  roundTrip ? `${roundTrip.lines} lines, ${roundTrip.slots} slots, ${roundTrip.snapshots} captures, first: ${roundTrip.firstParagraph}…` : "no DocEdit");

const edited = await frame.evaluate(() => {
  globalThis.DocEdit.setEditing(true);
  const first = document.querySelector("#content > p");
  first.focus();
  const range = document.createRange();
  range.selectNodeContents(first);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  document.execCommand("insertText", false, " EDITED.");
  const content = globalThis.DocEdit.serialize();
  globalThis.DocEdit.setEditing(false);
  return content.split("\n").find((line) => line.startsWith("<p>"))?.slice(-24) ?? "";
});
check("an edit lands in the serialized body", /EDITED\.<\/p>$/.test(edited), edited);

}

/* ---- save: the body, whichever flavour owns the button ---- */
/* The picker is replaced by a recorder, but a framed view cannot open one at all: then the
   page *downloads* body.html. Both are the same promise — the bytes are the body, never the
   page — so the check accepts either and reads what actually moved. */
async function bodySave(selector) {
  const files = [];
  const onDownload = (download) => {
    const target = path.join(os.tmpdir(), `marimo-check-${process.pid}-${files.length}-${download.suggestedFilename()}`);
    files.push({name: download.suggestedFilename(), read: download.saveAs(target).then(() => fs.readFileSync(target, "utf8"))});
  };
  page.on("download", onDownload);
  await frame.evaluate(() => {
    globalThis.__written = null;
    globalThis.__picker = null;
    window.showSaveFilePicker = async (options) => {
      globalThis.__picker = options;
      return {
        createWritable: async () => ({ write: async (text) => { globalThis.__written = text; }, close: async () => {} }),
        queryPermission: async () => "granted",
      };
    };
  });
  const button = frame.locator(selector).first();
  if (!(await button.count())) return {missing: true};
  await button.click();
  await frame.waitForFunction(() => globalThis.__written !== null, null, {timeout: 8_000}).catch(() => {});
  await page.waitForTimeout(800);
  page.off("download", onDownload);

  const inPage = await frame.evaluate(() => globalThis.__written);
  const name = await frame.evaluate(() => globalThis.__picker?.suggestedName ?? "");
  const text = inPage ?? (files.length ? await files[0].read : null);
  return {
    wrote: Boolean(text),
    name,
    isFragment: !/^\s*<!doctype|<html/i.test(text || "") && !/^\s*\{/.test(text || ""),
    slots: (text?.match(/data-marimo-slot=/g) || []).length,
    firstProse: text?.split("\n").find((line) => line.startsWith("<p>"))?.replace(/<[^>]+>/g, "").slice(0, 32) ?? "",
    downloads: files.map((file) => file.name),
  };
}

/* A reader's Save is behind "Edit prose"; the editor's is on the toolbar. */
if (doc.endpoint) {
  /* The demo's host owns a write route. This is the same body a button would post; it
     does not reload, so the rest of the checks keep their page. */
  const routed = await frame.evaluate(async () => {
    const body = globalThis.DocEdit.serialize();
    const response = await fetch(globalThis.DocEdit.body().save.url, {
      method: "POST",
      headers: {"content-type": "text/html; charset=utf-8"},
      body,
    });
    let answer = null;
    try { answer = await response.json(); } catch { /* no JSON */ }
    return {
      status: response.status,
      ok: answer?.ok,
      bytes: answer?.bytes,
      slots: (body.match(/data-marimo-slot=/g) || []).length,
    };
  });
  check("the save route writes the body (body.html)", routed.status === 200 && routed.ok && routed.slots === 11,
    `HTTP ${routed.status}, ${routed.bytes} bytes, ${routed.slots} slots`);
} else {
  if (doc.mode === "view") await frame.locator("[data-doc-edit-toggle]").click();
  const saved = await bodySave(doc.mode === "view" ? "[data-doc-edit-save]" : "[data-save]:visible");
  check(`${doc.mode === "view" ? "a view's prose bar" : `a ${doc.mode}'s Save button`} writes the body (body.html), not the page`,
    saved.wrote && saved.isFragment && saved.slots === 11 && /^A quarterly review/.test(saved.firstProse)
      && (saved.name === "body.html" || saved.downloads.includes("body.html")),
    `name "${saved.name}", ${saved.slots} slots, ${saved.firstProse}…, downloads ${saved.downloads.join(",") || "none"}`);
}

/* An exported copy is not a dead end: it carries the body it was built from, and none of the
   session's stamps. This is the pipeline "Save as… → HTML" runs (`session.strip`). */
const exported = await frame.evaluate(() => {
  const bytes = "<!doctype html>\n" + globalThis.StandaloneDoc.modules.session
    .strip(document.documentElement.cloneNode(true)).outerHTML;
  const parsed = new DOMParser().parseFromString(bytes, "text/html");
  return {
    body: Boolean(parsed.getElementById("doc-data")),
    slots: parsed.querySelectorAll("[data-marimo-slot]").length,
    hosts: parsed.querySelectorAll("[data-marimo-host]").length,
    live: parsed.querySelectorAll("[data-marimo-live]").length,
    notices: parsed.querySelectorAll("[data-marimo-notice]").length,
  };
});
check("an exported copy carries the body, not the session",
  exported.body && exported.slots > 8 && exported.hosts === 0 && exported.live === 0,
  `body=${exported.body} slots=${exported.slots} hosts=${exported.hosts} notices=${exported.notices}`);

/* ---- the editor's own promise, in a draft: undo keeps the notebook result ---- */
if (doc.mode === "edit") {
  const identity = await frame.evaluate(() => {
    globalThis.__host = document.querySelector("#content > [data-marimo-slot] [data-marimo-host]");
    const target = document.querySelector("#content > p");
    target.focus();
    const range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return Boolean(globalThis.__host);
  });
  check("the draft has a host to keep", identity);
  await page.keyboard.type(" typed in the draft");
  await page.waitForTimeout(700);
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForTimeout(900);
  const afterUndo = await frame.evaluate(() => {
    const host = document.querySelector("#content > [data-marimo-slot] [data-marimo-host]");
    return {
      same: host === globalThis.__host,
      connected: Boolean(host?.isConnected),
      state: host?.getAttribute("data-state"),
      copies: document.querySelectorAll("marimo-cell, marimo-output, [mo-value]").length,
    };
  });
  check("undo in a draft keeps the same host", afterUndo.same && afterUndo.connected && afterUndo.ready !== false && afterUndo.copies === doc.hosts.length,
    `same=${afterUndo.same} copies=${afterUndo.copies}/${doc.hosts.length} state=${afterUndo.state}`);
}

/* ---- the catalog, the plugin and the route: place → save → reload ---- */
if (doc.mode === "edit" && doc.endpoint) {
  const menu = await frame.evaluate(() => {
    const insert = [...document.querySelectorAll("#app-toolbar [data-menu]")]
      .find((button) => /Insert/.test(button.textContent) && button.offsetParent);
    insert?.click();
    const trigger = [...document.querySelectorAll("[data-submenu-trigger]")]
      .find((button) => /Notebook results/.test(button.textContent) && button.offsetParent);
    trigger?.click();
    return {
      insert: Boolean(insert),
      trigger: Boolean(trigger),
      choices: [...document.querySelectorAll("[data-plugin-menu-run]")]
        .filter((button) => button.offsetParent)
        .map((button) => button.dataset.pluginChoice),
    };
  });
  const key = "cell:chart";
  check("the catalog is in the Insert menu",
    menu.insert && menu.trigger && menu.choices.includes(key),
    `${menu.choices.length} choices: ${menu.choices.slice(0, 3).join(", ")}…`);

  if (menu.insert && menu.choices.includes(key)) {
    const originalBody = await frame.evaluate(() => globalThis.DocEdit.serialize());
    await frame.locator(`[data-plugin-choice="${key}"]:visible`).click();
    await frame.waitForFunction(
      (wanted) => document.querySelector(`[data-marimo-slot="${wanted}"]`)?.getAttribute("data-marimo-state") === "live",
      key, {timeout: 20_000});
    const placed = await frame.evaluate((wanted) => ({
      slots: document.querySelectorAll("[data-marimo-slot]").length,
      present: Boolean(document.querySelector(`[data-marimo-slot="${wanted}"]`)),
    }), key);
    check("Insert places a catalogued result", placed.present && placed.slots === doc.blocks.length + 1,
      `${placed.slots} slots, ${key}`);

    /* Save is the page's own writer: with a route it posts the body, and the page reloads
       into the rebuilt view. The result is not re-created — it was already parked. */
    const answered = page.waitForResponse(
      (response) => response.url().includes("/__demo/body") && response.request().method() === "POST",
      {timeout: 15_000});
    const reloaded = page.waitForEvent("load", {timeout: 30_000});
    await frame.evaluate(() => globalThis.DocEdit.write()).catch(() => {});
    const response = await answered;
    await reloaded.catch(() => {});
    check("the saved body is accepted and the page reloads", response.status() === 200,
      `HTTP ${response.status()}`);

    frame = page.mainFrame();
    await frame.waitForFunction(
      () => document.querySelector("#app-shell") && globalThis.StandaloneDoc?.state === "ready",
      null, {timeout: 30_000});
    await frame.waitForFunction(
      (key) => document.querySelector(`[data-marimo-slot="${key}"]`)?.getAttribute("data-marimo-state") === "live",
      key, {timeout: 30_000});
    const kept = await frame.evaluate((key) => ({
      present: Boolean(document.querySelector(`[data-marimo-slot="${key}"]`)),
      state: document.querySelector(`[data-marimo-slot="${key}"]`)?.getAttribute("data-marimo-state") || null,
      parked: [...document.querySelectorAll("marimo-cell, marimo-output, [mo-value]")].filter((host) => !host.closest("[data-marimo-slot]")).length,
    }), key);
    check("the saved placement survives reload and rebuild", kept.present && kept.state === "live",
      `${key}=${kept.state}, ${kept.parked} still parked`);

    /* The demo is disposable, but the check should be repeatable: put the body back. */
    const restored = await frame.evaluate(async (body) => {
      const response = await fetch(globalThis.DocEdit.body().save.url, {
        method: "POST",
        headers: {"content-type": "text/html; charset=utf-8"},
        body,
      });
      return response.status;
    }, originalBody);
    check("the check restores the body for the next run", restored === 200, `HTTP ${restored}`);

    /* The restore was a source write; reload into the rebuilt view before touching a
       widget, or the page keeps the session of the body it no longer serves. */
    await page.reload({waitUntil: "domcontentloaded"});
    frame = page.mainFrame();
    await frame.waitForFunction(
      () => document.querySelector("#app-shell") && globalThis.StandaloneDoc?.state === "ready",
      null, {timeout: 30_000});

    /* ---- the interactive cells live in the catalog, not the body ---- */
    const widgets = ["cell:pulse", "cell:pulse_count", "cell:feedback", "cell:feedback_summary",
      "cell:region_filter", "cell:filtered_orders"];
    const beforeWidgets = await frame.evaluate(() => globalThis.DocEdit.serialize());
    for (const widget of widgets) {
      await frame.evaluate(() => {
        const insert = [...document.querySelectorAll("#app-toolbar [data-menu]")]
          .find((button) => /Insert/.test(button.textContent) && button.offsetParent);
        insert?.click();
        const trigger = [...document.querySelectorAll("[data-submenu-trigger]")]
          .find((button) => /Notebook results/.test(button.textContent) && button.offsetParent);
        trigger?.click();
      });
      await frame.locator(`[data-plugin-choice="${widget}"]:visible`).click();
      await frame.waitForFunction(
        (key) => document.querySelector(`[data-marimo-slot="${key}"]`)?.getAttribute("data-marimo-state") === "live",
        widget, {timeout: 25_000});
    }
    await frame.locator('marimo-cell[name="pulse"] button').first().click();
    await frame.waitForFunction(
      () => /1 pulse/.test(document.querySelector('marimo-cell[name="pulse_count"]')?.textContent || ""),
      null, {timeout: 10_000}).catch(() => {});
    const pulse = await frame.evaluate(() => document.querySelector('marimo-cell[name="pulse_count"]')?.textContent?.trim() || "");
    check("a button reruns the notebook", /1 pulse/.test(pulse), pulse);

    const note = frame.locator('marimo-cell[name="feedback"] textarea').first();
    if (await note.count()) await note.fill("Spotted in the demo");
    const submit = frame.locator('marimo-cell[name="feedback"] button', {hasText: "Add note"}).first();
    if (await submit.count()) await submit.click();
    const submitted = frame.locator('marimo-cell[name="feedback_summary"]').getByText(/Spotted in the demo/).first();
    await submitted.waitFor({timeout: 10_000}).catch(() => {});
    const summaryText = await submitted.textContent().catch(() => "");
    check("a form submits a value", Boolean(summaryText), (summaryText || "").slice(0, 80));

    /* Put the body back so the demo is clean for the next run. */
    await frame.evaluate(async (body) => {
      await fetch(globalThis.DocEdit.body().save.url, {
        method: "POST",
        headers: {"content-type": "text/html; charset=utf-8"},
        body,
      });
    }, beforeWidgets);
  }
}

function report() {
  const width = Math.max(...results.map((row) => row.name.length));
  for (const row of results) {
    console.log(`${row.pass ? "PASS" : "FAIL"}  ${row.name.padEnd(width)}  ${row.detail}`);
  }
  const failed = results.filter((row) => !row.pass).length;
  console.log(`\n${results.length - failed}/${results.length} pass`);
  if (failed) process.exitCode = 1;
}

report();
await browser.close();
