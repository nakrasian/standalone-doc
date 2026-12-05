/* Notebook projection hosts — the page side of a marimo Studio view.
 *
 * A Studio view's page names results; it does not contain them. The authored file
 * carries an empty host per result (`<marimo-cell name="…">`, `<marimo-output
 * value="…">`, or an element with `mo-value`), parked in `#marimo-library` inside
 * `#app-shell`. Studio's runtime resolves each host from the notebook session and
 * fills it in place. This module owns the *document* half of that contract:
 *
 *   1. a block in `#content` is a **slot** — `<div data-marimo-slot="cell:name">`;
 *   2. the slot receives the one host for that key, **moved once** — never cloned,
 *      never re-created, never removed (Studio re-queries hosts by site id, so a
 *      clone silently keeps working and then stacks output on the next update);
 *   3. the host's size changes re-plan the pages, because a resolved result is a
 *      block of unknown height until it resolves;
 *   4. a block states its own failure — `connecting`, `missing`, `error`, or
 *      "there is no notebook here" — in place, at the size it will occupy.
 *
 * What this module deliberately does not do (v1 is read-only): insert, delete, undo,
 * or save. A slot is an ordinary atomic block to the planner, so adding one is an
 * authoring change and a rebuild — see the AGENTS.md beside the view.
 *
 * Save: nothing here is serialized. `session.strip()` hands the *authored* file back
 * because each moved host leaves an empty `<template data-marimo-placeholder>` in the
 * library, and every live host carries `data-marimo-host`. A resolved host never
 * reaches the file, and neither do Studio's stamps.
 */

export function createHosts(deps = {}) {
  const {signals, pagination, env = globalThis} = deps;
  /** Host tags, and the attribute each kind matches on. */
  const HOST_KINDS = {
    cell: {tags: ["marimo-cell"], attribute: "name"},
    output: {tags: ["marimo-output"], attribute: "value"},
    value: {tags: ["*"], attribute: "mo-value"},
  };

  const HOST_TAGS = "marimo-cell, marimo-output, [mo-value]";

  /* A host with nothing to say yet gets this long before the page calls it absent. Studio
     sets `data-state=connecting` on its own first tick; only a page with no runtime at all
     stays silent, which is the case a `file://` reader is in. */
  const SILENCE_MS = 3000;
  const status = () => (deps.optional ? deps.optional("status")() : null);
  const {document} = env;

  /** key → the one host that serves it, and where it currently sits. */
  const claims = new Map();
  const timers = new Map();
  /* One caption per document, not per block: eight copies of "this is a capture" is a
     typographic failure, and a reader who has read it once has read it. */
  let explainedCapture = false;
  let observer = null;
  let scanScheduled = false;

  const library = () => document.getElementById("marimo-library");
  const slots = () => [...document.querySelectorAll("[data-marimo-slot]")];

  /* ---- keys ---------------------------------------------------------
     `cell:<name>` · `output:<variable>` · `value:<selector>`, the same vocabulary
     Studio uses. Split at the first colon only: `value:summary.total` has no further
     structure here. */
  function splitKey(key) {
    const at = key.indexOf(":");
    if (at < 1) return null;
    const kind = key.slice(0, at);
    return HOST_KINDS[kind] ? {kind, value: key.slice(at + 1)} : null;
  }

  function hostMatches(node, kind, value) {
    if (kind === "value") return node.hasAttribute("mo-value") && node.getAttribute("mo-value") === value;
    const spec = HOST_KINDS[kind];
    return node.localName === spec.tags[0] && node.getAttribute(spec.attribute) === value;
  }

  /** The document key a host element names: `cell:x`, `output:y`, `value:z`. */
  function keyOf(node) {
    if (!node || node.nodeType !== 1) return null;
    if (node.localName === "marimo-cell" && node.hasAttribute("name")) {
      return `cell:${node.getAttribute("name")}`;
    }
    if (node.localName === "marimo-output" && node.hasAttribute("value")) {
      return `output:${node.getAttribute("value")}`;
    }
    if (node.hasAttribute("mo-value")) return `value:${node.getAttribute("mo-value")}`;
    return null;
  }

  /** The host in the library that answers `key`, or null. A claimed host lives in a slot. */
  function hostFor(key, {claimable = false} = {}) {
    const parsed = splitKey(key);
    if (!parsed) return null;
    const root = library();
    const claimed = claims.get(key);
    if (claimed && !claimable) return claimed.node;
    if (!root) return null;
    for (const node of root.querySelectorAll(HOST_TAGS)) {
      if (hostMatches(node, parsed.kind, parsed.value)) return node;
    }
    return null;
  }

  /* ---- the library keeps a placeholder for every moved host ----------
     An empty `<template>` holding a host with no state and no site id: inert to the
     document (a template's contents are not in the tree, so Studio never sees a second
     host for the target) and exactly what the source file should carry. */
  function placeholderFor(host, key) {
    const template = document.createElement("template");
    template.setAttribute("data-marimo-placeholder", key);
    const empty = document.createElement(host.localName);
    for (const {name, value} of host.attributes) {
      if (name.startsWith("data-marimo-")) continue;
      if (name === "data-state") continue;
      empty.setAttribute(name, value);
    }
    template.content.append(empty);
    return template;
  }

  function placeholder(key) {
    return library()?.querySelector(`template[data-marimo-placeholder="${attrValue(key)}"]`) || null;
  }

  /* A key may contain quotes or brackets (`value:rows["x"]`), so it never becomes part
     of a selector. */
  function attrValue(value) {
    return value.replace(/["\\]/g, "\\$&");
  }

  /* ---- state -------------------------------------------------------- */

  const CONDITION = {
    connecting: "pending",
    loading: "pending",
    stale: "pending",
    ready: "live",
    missing: "missing",
    error: "error",
  };

  const WORD = {
    pending: "Waiting for the notebook…",
    missing: "This result is no longer in the notebook.",
    error: "This result could not be shown.",
    unavailable: "This block needs a running notebook.",
  };

  function noticeFor(slot) {
    let notice = slot.querySelector("[data-marimo-notice]");
    if (!notice) {
      /* The notice is the slot's own kind of box: a `<p>` inside a paragraph would end the
         sentence it is reporting on. */
      notice = document.createElement(slot.localName === "span" ? "span" : "p");
      notice.setAttribute("data-marimo-notice", "");
      /* The general "this node is the session's" rule: a notice never reaches a file. */
      notice.setAttribute("data-runtime", "ephemeral");
      notice.setAttribute("role", "status");
      slot.append(notice);
    }
    return notice;
  }

  function setState(slot, state, detail = {}) {
    if (slot.getAttribute("data-marimo-state") === state && !detail.code) return;
    slot.setAttribute("data-marimo-state", state);
    const notice = noticeFor(slot);
    if (state === "live") {
      notice.remove();
      return;
    }
    /* A block with a capture and no session is not a failure: the reader is looking at the
       authored fallback, and the honest thing to say is what it is, quietly. Everything
       else — a renamed cell, an error, a silent page with nothing to show — is loud. */
    const captured = state === "unavailable" ? slot.querySelector("[data-marimo-snapshot]") : null;
    if (captured) {
      slot.setAttribute("data-marimo-fallback", "snapshot");
      notice.textContent = explainedCapture
        ? ""
        : "Captured results — open this document with its notebook for the live version.";
      notice.hidden = explainedCapture;
      notice.setAttribute("data-marimo-tone", "fallback");
      explainedCapture = true;
      return;
    }
    slot.removeAttribute("data-marimo-fallback");
    /* An inline slot is a number inside a sentence. A sentence cannot hold "This block
       needs a running notebook", so it holds a placeholder and keeps its grammar. */
    if (slot.localName === "span") {
      notice.textContent = state === "error" ? "!" : state === "live" ? "" : "—";
      notice.title = detail.message || WORD[state] || "";
      notice.setAttribute("data-marimo-tone", state === "error" ? "error" : "fallback");
      /* The rule targets the notice, the attribute on the slot is for the page's readers
         (and for a test): it says this block is showing a placeholder, not a result. */
      notice.setAttribute("data-marimo-fallback", "inline");
      slot.setAttribute("data-marimo-fallback", "inline");
      return;
    }
    const why = detail.message || WORD[state] || "";
    const code = detail.code ? ` (${detail.code})` : "";
    notice.textContent = `${why}${code}`.trim();
    notice.setAttribute("data-marimo-tone", state);
  }

  function stateOf(host) {
    const raw = host.getAttribute("data-state");
    if (raw) return CONDITION[raw] || "pending";
    return null;
  }

  function codeOf(host) {
    return host.getAttribute("data-marimo-diagnostic-code")
      || host.getAttribute("data-marimo-studio-error-code")
      || null;
  }

  /* ---- claiming ----------------------------------------------------- */

  let resizer = null;
  function resizeWatcher() {
    if (resizer || typeof env.ResizeObserver !== "function") return resizer;
    /* One observer for every host: a resolved result changes height when its content
       arrives, when a control is used, and when a table is paged. Each of those is a
       page plan that no longer describes the document. */
    resizer = new env.ResizeObserver(() => {
      pagination?.schedule?.();
      signals.emit("layout");
    });
    return resizer;
  }

  function watch(host, slot) {
    const resize = resizeWatcher();
    resize?.observe(host);
    if (typeof env.MutationObserver === "function") {
      const mutation = new env.MutationObserver(() => {
        sync(slot, host);
        pagination?.schedule?.();
      });
      mutation.observe(host, {
        attributes: true,
        attributeFilter: [
          "data-state",
          "data-marimo-diagnostic-code",
          "data-marimo-studio-error-code",
        ],
      });
    }
    for (const event of ["marimo-cell-error", "marimo-output-error", "marimo-value-error"]) {
      host.addEventListener(event, (detail) => {
        const data = detail?.detail || {};
        setState(slot, "error", {code: data.code, message: data.message});
        pagination?.schedule?.();
      });
    }
    for (const event of ["marimo-cell-ready", "marimo-cell-updated", "marimo-output-ready", "marimo-output-updated", "marimo-value-updated"]) {
      host.addEventListener(event, () => {
        clearSilence(host);
        sync(slot, host);
        pagination?.schedule?.();
      });
    }
    sync(slot, host);
    /* Nothing has spoken yet. A page with no runtime stays silent forever; Studio's
       first tick says `connecting`. */
    if (!host.hasAttribute("data-state")) {
      clearSilence(host);
      timers.set(host, setTimeout(() => {
        if (!host.hasAttribute("data-state")) setState(slot, "unavailable");
      }, SILENCE_MS));
    }
  }

  function clearSilence(host) {
    const timer = timers.get(host);
    if (timer) clearTimeout(timer);
    timers.delete(host);
  }

  function sync(slot, host = claims.get(slot.getAttribute("data-marimo-slot"))?.node) {
    if (!host) {
      if (!slot.querySelector("[data-marimo-host]")) setState(slot, "missing");
      return;
    }
    const state = stateOf(host);
    if (!state) return; /* connecting: Studio has not answered yet */
    setState(slot, state, {code: codeOf(host)});
  }

  function claim(slot) {
    const key = slot.getAttribute("data-marimo-slot") || "";
    const parsed = splitKey(key);
    if (!parsed) {
      setState(slot, "error", {code: "slot-key-invalid", message: `"${key}" is not a host key.`});
      return null;
    }
    const current = claims.get(key);
    if (current && current.slot === slot && slot.contains(current.node)) return current.node;

    const host = hostFor(key, {claimable: true});
    if (!host) {
      setState(slot, "missing", {
        code: "no-host-in-library",
        message: `No host in #marimo-library answers "${key}".`,
      });
      return null;
    }

    /* A host belongs to one slot. Moving it again is safe; building it again is not. */
    const previous = claims.get(key);
    if (previous && previous.node !== host) park(previous.node, key);

    /* The authored file keeps an empty host where the live one came from. */
    if (!placeholder(key)) library()?.append(placeholderFor(host, key));

    slot.setAttribute("data-marimo-live", "");
    /* A result is not text: the caret may not enter one, in an editor or in a prose layer.
       The editor's own `insertBlock` makes the same promise for an atomic block. */
    slot.setAttribute("contenteditable", "false");
    slot.append(host);
    host.setAttribute("data-marimo-host", key);
    claims.set(key, {node: host, slot});
    watch(host, slot);
    return host;
  }

  /** Move a host back to the library. Never `remove()`: a detached host is a lost one. */
  function park(node, key = node?.getAttribute("data-marimo-host")) {
    if (!node) return;
    const root = library();
    if (root && node.parentElement !== root) root.append(node);
    node.removeAttribute("data-marimo-host");
    resizeWatcher()?.unobserve(node);
    clearSilence(node);
    const slot = claims.get(key)?.slot;
    if (slot) {
      slot.removeAttribute("data-marimo-live");
      slot.removeAttribute("data-marimo-state");
      slot.querySelector("[data-marimo-notice]")?.remove();
    }
    if (key) claims.delete(key);
  }

  /** Return every host to the library. Used before a subtree is replaced (undo). */
  function parkAll() {
    for (const [key, {node}] of [...claims]) park(node, key);
  }

  /** Claim every slot, park every claim whose slot is gone, drop stale placeholders. */
  function scan() {
    scanScheduled = false;
    const live = new Set();
    for (const slot of slots()) {
      const key = slot.getAttribute("data-marimo-slot");
      const host = claim(slot);
      if (host) live.add(key);
    }
    for (const [key, claim] of [...claims]) {
      if (live.has(key) && claim.slot.isConnected) continue;
      park(claim.node, key);
    }
    /* A placeholder with no claim and no host means the author removed the block. */
    for (const template of library()?.querySelectorAll("template[data-marimo-placeholder]") || []) {
      const key = template.getAttribute("data-marimo-placeholder");
      if (claims.has(key)) continue;
      const host = hostFor(key, {claimable: true});
      if (host) park(host, key);
      template.remove();
    }
    pagination?.schedule?.();
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    (env.requestAnimationFrame || requestAnimationFrame)(() => scan());
  }

  /* ---- what a caller may ask ---------------------------------------- */

  function usage() {
    const rows = diagnostics();
    return {
      slots: rows.length,
      live: rows.filter((row) => row.state === "live").length,
      pending: rows.filter((row) => row.state === "pending").length,
      failed: rows.filter((row) => row.state === "error" || row.state === "missing" || row.state === "unavailable").length,
    };
  }

  function diagnostics() {
    return slots().map((slot) => {
      const key = slot.getAttribute("data-marimo-slot") || "";
      const host = claims.get(key)?.node || null;
      return {
        key,
        state: slot.getAttribute("data-marimo-state") || "unclaimed",
        code: host ? codeOf(host) : null,
        host: host?.localName || null,
        slot,
      };
    });
  }

  /**
   * Hosts still in the library, i.e. results this document *could* show but does not.
   *
   * The catalog is ordinary authored markup: a host that no block claims stays parked and
   * keeps its projection site, so placing it later is a DOM move rather than a build. A
   * `value:` host is an inline span, not a block — a caller lists it but cannot place it.
   */
  function available() {
    const root = library();
    if (!root) return [];
    const rows = [];
    for (const node of root.querySelectorAll(HOST_TAGS)) {
      const key = keyOf(node);
      const parsed = key ? splitKey(key) : null;
      if (!key || !parsed) continue;
      const claim = claims.get(key);
      if (claim && claim.node === node) continue;
      rows.push({key, kind: parsed.kind, target: parsed.value, node});
    }
    return rows;
  }

  /** The authored library: every host, empty and without the build's/session's stamps. */
  function libraryMarkup() {
    const root = library();
    if (!root) return "";
    const markup = (node) => {
      const empty = node.cloneNode(false);
      for (const attribute of [...empty.attributes]) {
        if (attribute.name.startsWith("data-")) empty.removeAttribute(attribute.name);
      }
      return empty.outerHTML;
    };
    const lines = [];
    for (const child of root.children) {
      if (child.matches("template[data-marimo-placeholder]")) {
        const hosted = child.content.firstElementChild;
        if (hosted) lines.push(markup(hosted));
      } else if (child.matches(HOST_TAGS)) {
        lines.push(markup(child));
      }
    }
    return lines.join("\n");
  }

  /* ---- wiring -------------------------------------------------------- */

  if (typeof env.MutationObserver === "function") {
    observer = new env.MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches?.("[data-marimo-slot]") || node.querySelector?.("[data-marimo-slot]")) {
            scheduleScan();
            return;
          }
        }
      }
    });
    const content = document.getElementById("content");
    if (content) observer.observe(content, {childList: true, subtree: true});
  }

  signals.on("layout", () => {
    /* A re-plan measures the hosts as they now are; a slot whose host is still pending
       keeps its placeholder height. Nothing to do but keep the two in step. */
    for (const [key, {node, slot}] of claims) {
      if (!node.isConnected) park(node, key);
      else if (!slot.isConnected) park(node, key);
      else sync(slot, node);
    }
  });

  scan();
  status()?.refresh?.();

  const api = {scan, claim, park, parkAll, usage, diagnostics, available, libraryMarkup, get claims() {return claims;}};
  const registry = env && env.StandaloneDoc;
  if (registry && typeof registry.provide === "function") {
    registry.provide("hosts", {scan, usage, diagnostics, available, libraryMarkup});
  }
  return api;
}
