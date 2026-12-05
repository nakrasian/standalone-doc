/* doc-edit.js — the document *body*'s writer.
 *
 * A view provider assembles this page from `body.html`, so the page is an artifact: the body
 * is the source. This module owns the body in every flavour.
 *
 *   reader (`view`)      a bar with "Edit prose" → "Save body.html"
 *   draft (`edit`)       no bar of its own: the editor's Save reaches the `body` capability
 *   review (`comment`)   the same, from the review bar
 *
 * The body **is the page's `#content`** — the same bytes the provider inserted at build time.
 * It is not projected into a second model, so everything the editor can author survives a
 * round trip: prose, headings, lists, tables, links, figures, and a notebook result as its
 * slot. There is one serializer, and it is the document's own: `session.strip()` (what the
 * session built: sheets, page geometry, a resolved host, a notice, a toast) plus
 * `figures.prepareClone()` (a figure's authored shell, without the frame). Nothing here
 * re-implements either rule.
 *
 * The page carries the body in `#doc-data`, which is what a save compares against and what an
 * exported copy keeps — so a copy of the document is never a dead end: it can be re-assembled,
 * or saved, from the file alone.
 *
 * A notebook result is never editable: `src/hosts.js` keeps `contenteditable="false"` on a
 * slot, because a keystroke inside a widget would be overwritten by the next update.
 */

const doc = globalThis.document;

if (doc.documentElement.dataset.docData === "on" || doc.getElementById("doc-data")) start();

function start() {
  const content = doc.getElementById("content");
  const registryOf = () => globalThis.StandaloneDoc || null;
  /* The editor's own "saved" indicator, if this flavour has one: a body save is a save, and
     leaving the dirty dot on would say otherwise. */
  const status = () => registryOf()?.modules?.status || null;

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
    button.title = "Save the document body (body.html)";
  }

  function buildBar() {
    if (!content) return null;
    const element = doc.createElement("div");
    element.setAttribute("data-doc-edit-bar", "");
    element.innerHTML = `
      <button type="button" data-doc-edit-toggle>Edit prose</button>
      <button type="button" data-doc-edit-save hidden>Save body.html</button>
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
    content?.setAttribute("contenteditable", editing ? "true" : "false");
    if (toggle) toggle.textContent = editing ? "Done" : "Edit prose";
    if (saveButton) saveButton.hidden = !editing;
    if (editing) {
      content?.focus();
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
    if (message && typeof registryOf()?.toast === "function") registryOf().toast(message, tone);
    if (message) console.info("body.html:", message);
  }

  /* ---- the one serializer -------------------------------------------------
   * The body is `#content`. The file's rules for "this node is the session's" are
   * `session.strip()`'s; a figure's authored shell is `figures.prepareClone()`'s. Called
   * lazily, because this module is a build input that may run before boot finishes.
   *
   * One block per line: the provider writes `body.html` that way, and the planner reads
   * `#content.children`, so the whitespace between blocks is a diff's, not the document's.
   */
  function serialize() {
    const modules = registryOf()?.modules;
    const session = modules?.session;
    if (!session?.strip) {
      throw new Error("this page has no session module, so it cannot serialize its body");
    }
    const clone = doc.documentElement.cloneNode(true);
    session.strip(clone);
    modules?.figures?.prepareClone?.(clone);
    /* A standalone copy inlines a capture as a data URL to stay one file. The authored
       body carries its path, so a save restores it rather than baking the base64 in. */
    for (const image of clone.querySelectorAll("[data-doc-src]")) {
      image.setAttribute("src", image.getAttribute("data-doc-src"));
      image.removeAttribute("data-doc-src");
    }
    const restored = clone.querySelector("#content");
    if (!restored) return "";
    const blocks = [...restored.children].map((node) => node.outerHTML);
    return blocks.join("\n") + (blocks.length ? "\n" : "");
  }

  async function write() {
    let html;
    try {
      html = serialize();
    } catch (error) {
      say(`Could not serialize the body: ${error && error.message ? error.message : error}`, "error");
      return;
    }
    /* A page served by a host may carry a write endpoint (the demo's proxy does). It is
       the same save, addressed to the view's source rather than to a file picker: the
       page is an artifact, so the body is what is written either way. */
    const endpoint = readBody()?.save;
    if (endpoint && endpoint.url) {
      await post(endpoint, html);
      return;
    }
    try {
      const handle = await picker();
      if (!handle) {
        download(html);
        say("Downloaded body.html — replace the view's file with it");
        return;
      }
      const writable = await handle.createWritable();
      await writable.write(html);
      await writable.close();
      original = { ...original, content: html };
      /* Remembering the handle is a convenience, and a browser may refuse to store one (or
         to clone it). It must never be able to fail a save that already happened. */
      keep(handle).catch(() => {});
      /* The document is saved, and the editor's own indicator should say so rather than
         keeping a dirty dot for a page nobody can write. */
      status()?.save?.(html.length);
      say("Saved body.html — checking what the server serves…");
      verify(html);
    } catch (error) {
      /* `SecurityError: Sandboxed document` is the framed Studio view: a cross-origin frame
         may not open a file picker. Say which mode would work rather than failing quietly. */
      if (error && error.name === "SecurityError") {
        download(html);
        say("This frame blocks the file picker — downloaded body.html instead "
          + "(MARIMO_STUDIO_TRUSTED_SERVER_RUNTIME=1 makes the page top-level)", "warn");
        return;
      }
      if (error && error.name === "AbortError") return;
      say(`Could not save: ${error && error.message ? error.message : error}`, "error");
    }
  }

  /** POST the body to the view's own endpoint; reload when the server says it rebuilt. */
  async function post(endpoint, html) {
    say("Saving body.html…");
    let response;
    try {
      response = await fetch(endpoint.url, {
        method: endpoint.method || "POST",
        headers: {"content-type": "text/html; charset=utf-8"},
        body: html,
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch (error) {
      say(`Could not save: ${error && error.message ? error.message : error}`, "error");
      return;
    }
    let result = {};
    try { result = await response.json(); } catch { /* a server with no JSON is still a save */ }
    if (!response.ok || result.ok === false) {
      say(`Could not save: ${result.error || `HTTP ${response.status}`}`, "error");
      return;
    }
    original = { ...original, content: html };
    status()?.save?.(html.length);
    say(result.message || "Saved body.html");
    /* The server knows whether the build has caught up. Reloading here is what makes
       "save → see the change" one gesture; a read-only host can leave it to the reader. */
    if (result.reload) setTimeout(() => location.reload(), 350);
  }

  /* A receipt, not a promise: ask the server for this page and compare the body it serves
     with the one just written. The two ways this goes wrong are both silent to an author —
     the picker wrote a copy somewhere else, or the build has not caught up — and both look
     like "my edit vanished on reload". */
  async function verify(html) {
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
      say("Saved body.html — reload to pick up the rebuild");
      return;
    }
    const match = /<script id="doc-data" type="application\/json">([\s\S]*?)<\/script>/.exec(served);
    if (!match) {
      say("Saved body.html — the served page carries no body to compare; reload to see");
      return;
    }
    let theirs = "";
    try { theirs = JSON.parse(match[1]).content || ""; } catch { theirs = ""; }
    const same = normalize(theirs) === normalize(html);
    say(same
      ? "Saved — the served page already has this body. Reload to read it."
      : "Saved, but the served page still has the OLD body — save over the view's body.html, not a copy.",
      same ? "ok" : "warn");
  }

  const normalize = (value) => String(value ?? "").replace(/\r\n/g, "\n").trim();

  /* ---- the page ⇄ body.html ---- */

  function readBody() {
    try {
      return JSON.parse(doc.getElementById("doc-data")?.textContent || "{}");
    } catch {
      return {};
    }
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
      suggestedName: "body.html",
      types: [{ description: "Document body", accept: { "text/html": [".html"] } }],
    });
  }

  function download(text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/html" }));
    const anchor = doc.createElement("a");
    anchor.href = url;
    anchor.download = "body.html";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openDb() {
    return new Promise((resolve) => {
      if (!globalThis.indexedDB) return resolve(null);
      const request = indexedDB.open("doc-edit", 2);
      request.onupgradeneeded = (event) => {
        /* v1 stored the handle for a `doc.json`; v2 is the same handle keyed by the view
           path, and the old store is kept so a remembered pick still works. */
        const db = event.target.result;
        if (!db.objectStoreNames.contains("handles")) db.createObjectStore("handles");
        if (!db.objectStoreNames.contains("bodies")) db.createObjectStore("bodies");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
  }

  const store = (db) => (db.objectStoreNames.contains("bodies") ? "bodies" : "handles");

  async function remember() {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      const request = db.transaction(store(db), "readonly").objectStore(store(db)).get(location.pathname);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
  }

  async function keep(handle) {
    const db = await openDb();
    if (!db) return;
    try {
      db.transaction(store(db), "readwrite").objectStore(store(db)).put(handle, location.pathname);
    } catch {
      /* Not a storeable handle: the picker will ask next time, which is the same as new. */
    }
  }

  const api = {
    serialize,
    body: readBody,
    write,
    setEditing,
    get editing() { return editing; },
  };
  globalThis.DocEdit = api;

  /* The save seam. `toolbar.save()` and the review bar ask for this capability first: a page
     whose body is the source saves the body, and a document that declares none is unchanged. */
  const registry = registryOf();
  if (registry && typeof registry.provide === "function") {
    registry.provide("body", { save: write, serialize, body: readBody });
  }
}

function buttonStyle() {
  return "font:inherit;font-size:12px;height:26px;padding:0 10px;border-radius:99px;"
    + "border:1px solid #dfe1e6;background:#fff;color:#1b1f24;cursor:pointer";
}
