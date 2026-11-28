/* doc-edit.js — edit the prose of an assembled notebook document, and save `doc.json`.
 *
 * The page is a build artifact: `doc.json` in the view project is the source, and the
 * provider assembles the page from it. So "editing the document" means editing *prose* and
 * saving that one file; the notebook is untouched, and the structure (which blocks, in what
 * order, showing which results) stays what the provider built.
 *
 * This is the v1 write path, and it is deliberately not an editor:
 *
 *   - prose and headings are editable; a notebook result is `contenteditable=false`, so the
 *     caret cannot get inside a widget;
 *   - `Save` writes `doc.json` through the File System Access API, remembering the handle in
 *     IndexedDB, and falls back to a download where the picker is unavailable;
 *   - nothing here runs in a copy that did not ask for it: `assemble()` sets
 *     `<html data-doc-edit="on">` only when the body says `"edit": true`.
 *
 * Studio rebuilds on the next request after a build input changes, so the page says
 * "reload to see it" — the same honest reload-per-save the handoff measured.
 */

const STATUS_ID = "doc-edit-status";
const DB_NAME = "doc-edit";

const doc = globalThis.document;

if (doc.documentElement.dataset.docEdit === "on") start();

function start() {
  const content = doc.getElementById("content");
  if (!content) return;

  let editing = false;
  let original = readBody();

  const bar = doc.createElement("div");
  bar.setAttribute("data-doc-edit-bar", "");
  bar.innerHTML = `
    <button type="button" data-doc-edit-toggle>Edit prose</button>
    <button type="button" data-doc-edit-save hidden>Save doc.json</button>
    <output id="${STATUS_ID}" role="status"></output>
  `;
  bar.style.cssText = "position:fixed;inset:auto 0 0 0;display:flex;gap:.5rem;align-items:center;"
    + "padding:.5rem .75rem;background:#fff;border-top:1px solid #dfe1e6;z-index:2147483646;"
    + "font:12px/1.4 system-ui,-apple-system,sans-serif;color:#1b1f24";
  bar.querySelector("button").style.cssText = buttonStyle();
  bar.querySelectorAll("button").forEach((button) => { button.style.cssText = buttonStyle(); });
  bar.querySelector(`#${STATUS_ID}`).style.cssText = "color:#52565e;flex:1;text-align:right";
  doc.body.append(bar);

  const toggle = bar.querySelector("[data-doc-edit-toggle]");
  const save = bar.querySelector("[data-doc-edit-save]");
  const status = bar.querySelector(`#${STATUS_ID}`);

  toggle.addEventListener("click", () => setEditing(!editing));
  save.addEventListener("click", () => write());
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
    /* A result is not prose: the caret must not enter one, or a keystroke would end up
       inside a widget's shadow DOM and vanish on the next update. */
    for (const slot of content.querySelectorAll("[data-marimo-slot]")) {
      slot.setAttribute("contenteditable", editing ? "false" : "inherit");
    }
    toggle.textContent = editing ? "Done" : "Edit prose";
    save.hidden = !editing;
    if (editing) {
      content.focus();
      status.textContent = "Editing prose — the results stay live";
    } else {
      status.textContent = "";
    }
  }

  async function write() {
    const body = { ...original, blocks: serialize(content) };
    const text = JSON.stringify(body, null, 2) + "\n";
    try {
      const handle = await picker();
      if (!handle) {
        download(text);
        status.textContent = "Downloaded doc.json — replace the view's file with it";
        return;
      }
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      status.textContent = "Saved doc.json — reload to pick up the rebuild";
      original = body;
    } catch (error) {
      /* `SecurityError: Sandboxed document` is the framed Studio view: a cross-origin frame
         may not open a file picker. Say which mode would work rather than failing quietly. */
      if (error && error.name === "SecurityError") {
        download(text);
        status.textContent = "This frame blocks the file picker — downloaded doc.json instead "
          + "(MARIMO_STUDIO_TRUSTED_SERVER_RUNTIME=1 makes the page top-level)";
        return;
      }
      if (error && error.name === "AbortError") return;
      status.textContent = `Could not save: ${error && error.message ? error.message : error}`;
    }
  }

  /* ---- the page ⇄ doc.json ---- */

  /* A pure function of the DOM, exported so a test can assert the round trip without a file
     system. Host blocks keep whatever the original body said about them (`capture`,
     `snapshot`, and any field a later version adds), matched by slot key. */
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
    const handle = await globalThis.showSaveFilePicker({
      suggestedName: "doc.json",
      types: [{ description: "Document body", accept: { "application/json": [".json"] } }],
    });
    await keep(handle);
    return handle;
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
      const request = indexedDB.open(DB_NAME, 1);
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
    db.transaction("handles", "readwrite").objectStore("handles").put(handle, location.pathname);
  }

  function readBody() {
    try {
      return JSON.parse(doc.getElementById("doc-data")?.textContent || "{}");
    } catch {
      return {};
    }
  }

  /* A test drives the round trip with no picker and no file. */
  globalThis.DocEdit = { serialize: () => serialize(content), body: readBody, setEditing, textOf };
}

function buttonStyle() {
  return "font:inherit;font-size:12px;height:26px;padding:0 10px;border-radius:99px;"
    + "border:1px solid #dfe1e6;background:#fff;color:#1b1f24;cursor:pointer";
}
