/* doc-edit.js — the document *body*'s writer.
 *
 * A view provider assembles this page from `doc.json`, so the page is an artifact: the body
 * is the source. This module owns the body in every flavour.
 *
 *   reader (`view`)      a bar with "Edit prose" → "Save doc.json"
 *   draft (`edit`)       no bar of its own: the editor's Save reaches the `body` capability
 *   review (`comment`)   the same, from the review bar
 *
 * The page carries the body in `#doc-data`, which is what a save rewrites and what an
 * exported copy keeps — so a copy of the document is never a dead end: it can be
 * re-assembled, or saved, from the file alone.
 *
 * A notebook result is never editable: `src/hosts.js` keeps `contenteditable="false"` on a
 * slot, because a keystroke inside a widget would be overwritten by the next update.
 */

const doc = globalThis.document;

if (doc.documentElement.dataset.docData === "on" || doc.getElementById("doc-data")) start();

function start() {
  const content = doc.getElementById("content");
  const registry = globalThis.StandaloneDoc || null;
  /* The editor's own "saved" indicator, if this flavour has one: a body save is a save, and
     leaving the dirty dot on would say otherwise. */
  const status = () => registry?.modules?.status || null;

  let original = readBody();
  let editing = false;
  /* The prose bar belongs to a reader. A draft has the editor, a review has comments; both
     still need the *body* to be the thing that saves, which is the capability below. */
  const withBar = doc.documentElement.dataset.docEdit === "on";

  const bar = withBar ? buildBar() : null;

  /* A reader's bar says "Save a copy" because a copy is what a bar could write. In a
     body-backed page Save is the source, so the button says so: a label that promises a
     copy while the click writes the body is the kind of lie that costs an afternoon. */
  for (const button of doc.querySelectorAll("#doc-bar [data-save]")) {
    button.textContent = "Save body";
    button.title = "Save the document body (doc.json)";
  }

  function buildBar() {
    if (!content) return null;
    const element = doc.createElement("div");
    element.setAttribute("data-doc-edit-bar", "");
    element.innerHTML = `
      <button type="button" data-doc-edit-toggle>Edit prose</button>
      <button type="button" data-doc-edit-save hidden>Save doc.json</button>
      <output id="doc-edit-status" role="status"></output>
    `;
    element.style.cssText = "position:fixed;inset:auto 0 0 0;display:flex;gap:.5rem;align-items:center;"
      + "padding:.5rem .75rem;background:#fff;border-top:1px solid #dfe1e6;z-index:2147483646;"
      + "font:12px/1.4 system-ui,-apple-system,sans-serif;color:#1b1f24";
    for (const button of element.querySelectorAll("button")) button.style.cssText = buttonStyle();
    element.querySelector("output").style.cssText = "color:#52565e;flex:1;text-align:right";
    doc.body.append(element);

    element.querySelector("[data-doc-edit-toggle]").addEventListener("click", () => setEditing(!editing));
    element.querySelector("[data-doc-edit-save]").addEventListener("click", () => write());
    return element;
  }

  const toggle = bar?.querySelector("[data-doc-edit-toggle]");
  const saveButton = bar?.querySelector("[data-doc-edit-save]");
  const statusLine = bar?.querySelector("output");

  doc.addEventListener("keydown", (event) => {
    if (!editing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      write();
    }
  });

  function setEditing(next) {
    editing = next;
    doc.documentElement.dataset.docEditing = editing ? "on" : "off";
    content.setAttribute("contenteditable", editing ? "true" : "false");
    if (toggle) toggle.textContent = editing ? "Done" : "Edit prose";
    if (saveButton) saveButton.hidden = !editing;
    if (editing) {
      content.focus();
      say("Editing prose — the results stay live");
    } else {
      say("");
    }
  }

  /* One voice for both flavours: a bar's status line where there is one, the document's own
     toast where there is not (a draft's Save button is in the toolbar). */
  function say(message, tone = "ok") {
    if (statusLine) {
      statusLine.textContent = message;
      return;
    }
    if (message && typeof registry?.toast === "function") registry.toast(message, tone);
    if (message) console.info("doc.json:", message);
  }

  async function write() {
    const body = { ...original, blocks: serialize(content) };
    const text = JSON.stringify(body, null, 2) + "\n";
    try {
      const handle = await picker();
      if (!handle) {
        download(text);
        say("Downloaded doc.json — replace the view's file with it");
        return;
      }
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      original = body;
      /* Remembering the handle is a convenience, and a browser may refuse to store one (or
         to clone it). It must never be able to fail a save that already happened. */
      keep(handle).catch(() => {});
      /* The document is saved, and the editor's own indicator should say so rather than
         keeping a dirty dot for a page nobody can write. */
      status()?.save?.(text.length);
      say("Saved doc.json — checking what the server serves…");
      verify(text);
    } catch (error) {
      /* `SecurityError: Sandboxed document` is the framed Studio view: a cross-origin frame
         may not open a file picker. Say which mode would work rather than failing quietly. */
      if (error && error.name === "SecurityError") {
        download(text);
        say("This frame blocks the file picker — downloaded doc.json instead "
          + "(MARIMO_STUDIO_TRUSTED_SERVER_RUNTIME=1 makes the page top-level)", "warn");
        return;
      }
      if (error && error.name === "AbortError") return;
      say(`Could not save: ${error && error.message ? error.message : error}`, "error");
    }
  }

  /* A receipt, not a promise: ask the server for this page and compare the body it serves
     with the one just written. The two ways this goes wrong are both silent to an author —
     the picker wrote a copy somewhere else, or the build has not caught up — and both look
     like "my edit vanished on reload". */
  async function verify(text) {
    let served = null;
    try {
      /* `location.pathname` is the *view*; the page's `<base href>` points at the build
         artifact, so a relative fetch would go to the wrong place (lab/019 measured it). */
      const response = await fetch(location.origin + location.pathname, { cache: "no-store" });
      if (response.ok) served = await response.text();
    } catch {
      served = null;
    }
    if (served == null) {
      say("Saved doc.json — reload to pick up the rebuild");
      return;
    }
    const match = /<script id="doc-data" type="application\/json">([\s\S]*?)<\/script>/.exec(served);
    if (!match) {
      say("Saved doc.json — the served page carries no body to compare; reload to see");
      return;
    }
    const blocks = (json) => {
      try { return JSON.parse(json).blocks || []; } catch { return []; }
    };
    const mine = blocks(text);
    const theirs = blocks(match[1]);
    const same = mine.length === theirs.length
      && mine.every((block, index) => (block.text ?? block.slot) === (theirs[index]?.text ?? theirs[index]?.slot));
    say(same
      ? "Saved — the served page already has this body. Reload to read it."
      : "Saved, but the served page still has the OLD body — save over the view's doc.json, not a copy.",
      same ? "ok" : "warn");
  }

  /* ---- the page ⇄ doc.json ---- */

  /* A pure function of the DOM, exposed so a test can assert the round trip without a file
     system. Host blocks keep whatever the original body said about them (`snapshot`, and any
     field a later version adds), matched by slot key. */
  function serialize(root) {
    const known = new Map((original.blocks || [])
      .filter((block) => block && block.type === "host")
      .map((block) => [block.slot, block]));
    const blocks = [];
    for (const node of root.children) {
      const tag = node.localName;
      if (node.hasAttribute("data-marimo-slot")) {
        const slot = node.getAttribute("data-marimo-slot");
        blocks.push({ ...(known.get(slot) || {}), type: "host", slot });
        continue;
      }
      if (tag === "blockquote") {
        blocks.push({ type: "quote", text: textOf(node.querySelector("p") || node) });
        continue;
      }
      if (tag === "p") {
        blocks.push({ type: "prose", text: textOf(node) });
        continue;
      }
      if (/^h[1-6]$/.test(tag)) {
        blocks.push({ type: "heading", level: Number(tag.slice(1)), text: textOf(node) });
        continue;
      }
    }
    return blocks;
  }

  /* The text of a block, with an inline slot back in its authored form. `[data-frag]` spans
     are the pager's own wrapper and read through; nothing else is a text block. */
  function textOf(node) {
    let text = "";
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) { text += child.nodeValue; continue; }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      if (child.hasAttribute("data-marimo-slot")) {
        text += `{{${child.getAttribute("data-marimo-slot")}}}`;
        continue;
      }
      if (child.hasAttribute("data-frag") || child.hasAttribute("data-page-start")) {
        text += textOf(child);
        continue;
      }
      text += child.textContent || "";
    }
    return text.replace(/[ \t]+\n/g, "\n").trim();
  }

  /* ---- the file ---- */

  async function picker() {
    if (typeof globalThis.showSaveFilePicker !== "function") return null;
    const saved = await remember();
    if (saved) {
      const permission = await saved.queryPermission({ mode: "readwrite" }).catch(() => "prompt");
      if (permission === "granted") return saved;
    }
    return globalThis.showSaveFilePicker({
      suggestedName: "doc.json",
      types: [{ description: "Document body", accept: { "application/json": [".json"] } }],
    });
  }

  function download(text) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const anchor = doc.createElement("a");
    anchor.href = url;
    anchor.download = "doc.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openDb() {
    return new Promise((resolve) => {
      if (!globalThis.indexedDB) return resolve(null);
      const request = indexedDB.open("doc-edit", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("handles");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
  }

  async function remember() {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      const request = db.transaction("handles", "readonly").objectStore("handles").get(location.pathname);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
  }

  async function keep(handle) {
    const db = await openDb();
    if (!db) return;
    try {
      db.transaction("handles", "readwrite").objectStore("handles").put(handle, location.pathname);
    } catch {
      /* Not a storeable handle: the picker will ask next time, which is the same as new. */
    }
  }

  function readBody() {
    try {
      return JSON.parse(doc.getElementById("doc-data")?.textContent || "{}");
    } catch {
      return {};
    }
  }

  const api = {
    serialize: () => serialize(content),
    body: readBody,
    write,
    setEditing,
    textOf,
    get editing() { return editing; },
  };
  globalThis.DocEdit = api;

  /* The save seam. `toolbar.save()` and the review bar ask for this capability first: a page
     whose body is the source saves the body, and a document that declares none is unchanged. */
  if (registry && typeof registry.provide === "function") {
    registry.provide("body", {save: write, serialize: api.serialize, body: readBody});
  }
}

function buttonStyle() {
  return "font:inherit;font-size:12px;height:26px;padding:0 10px;border-radius:99px;"
    + "border:1px solid #dfe1e6;background:#fff;color:#1b1f24;cursor:pointer";
}
