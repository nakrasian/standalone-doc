/* Notebook hosts — the panel a view author needs, and the only plugin surface for it.
 *
 * A Studio view's page *parks* one host per result in a hidden library. The hosts that a
 * block names are moved into the document; the rest stay parked, live and invisible. That
 * catalog is what makes placement an authoring action:
 *
 *   - a queued result can be inserted (a block claims the parked host — no rebuild);
 *   - a placed block can be moved, because moving a node keeps the host alive;
 *   - a removed block unplaces its result, returning the host to the library.
 *
 * The one thing this cannot do is invent a result. A host the page creates has no
 * projection site; adding one is an edit to the view's source and a rebuild. Placement
 * only ever chooses among results the notebook already has.
 */

const STYLE_ID = "marimo-plugin-style";
const doc = globalThis.document;

const STYLE = `
.mp-lede { margin: 0 0 10px; font-size: 13px; line-height: 1.5; color: #52565e; }
.mp-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.mp-table th { text-align: left; font-weight: 600; color: #52565e; padding: 4px 6px; border-bottom: 1px solid #e6e8ec; }
.mp-table td { padding: 4px 6px; border-bottom: 1px solid #f0f1f4; vertical-align: top; }
.mp-key { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
.mp-state { white-space: nowrap; }
.mp-state[data-tone="live"] { color: #1a7f37; }
.mp-state[data-tone="pending"] { color: #9a6700; }
.mp-state[data-tone="missing"], .mp-state[data-tone="error"], .mp-state[data-tone="unavailable"] { color: #cf222e; }
.mp-row { display: flex; gap: 8px; align-items: center; margin-top: 12px; flex-wrap: wrap; }
.mp-note { margin: 10px 0 0; font-size: 12px; line-height: 1.5; color: #52565e; }
.mp-btn { font: inherit; font-size: 12px; height: 26px; padding: 0 10px; border-radius: 99px;
          border: 1px solid #dfe1e6; background: #fff; color: #1b1f24; cursor: pointer; }
.mp-btn:hover { background: #f6f7f9; }
.mp-btn[disabled] { opacity: .45; cursor: default; }
.mp-mini { height: 22px; padding: 0 7px; font-size: 11px; }
.mp-actions { display: flex; gap: 4px; white-space: nowrap; }
.mp-group { margin-top: 16px; }
.mp-group h3 { margin: 0 0 6px; font-size: 12px; letter-spacing: .04em; text-transform: uppercase; color: #52565e; }
.mp-empty { margin: 0; font-size: 13px; line-height: 1.5; color: #52565e; }
`;

const ESCAPES = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"};
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"]/g, (ch) => ESCAPES[ch]);

const TONE = {
  live: "live",
  ready: "live",
  pending: "pending",
  connecting: "pending",
  loading: "pending",
  stale: "pending",
  missing: "missing",
  error: "error",
  unavailable: "unavailable",
  unclaimed: "pending",
};

const PRETTY = (key) => {
  const target = key.includes(":") ? key.slice(key.indexOf(":") + 1) : key;
  return target.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
};

export function createMarimo() {
  return {
    async activate(host) {
      /* The capability travels with the document that built it. A viewer has the hosts;
         only a draft has the editor, so placement is offered exactly where it can work. */
      const hosts = host.can("hosts") ? host.use("hosts") : null;
      const editor = host.can("editor") ? host.use("editor") : null;
      /* Additive capabilities: an api-4 runtime from before the catalog has `hosts` but
         no `available`, and an editor without `moveBlock`. Say what is possible instead of
         throwing halfway through a click. */
      const canList = Boolean(hosts && typeof hosts.available === "function");
      const canMove = Boolean(editor && typeof editor.moveBlock === "function" && typeof editor.removeBlock === "function");

      function ensureStyle(doc) {
        if (doc.getElementById(STYLE_ID)) return;
        const style = doc.createElement("style");
        style.id = STYLE_ID;
        /* Document-level CSS that must survive a save: the panel is gone in a reader's copy,
           but the panel's rules are part of this plugin's presence in the file, not chrome
           the session invented. */
        style.setAttribute("data-plugin-style", "marimo");
        style.textContent = STYLE;
        doc.head.append(style);
      }

      function blockOf(slot) {
        /* A `value:` host is an inline span inside a sentence; only a top-level block can
           be moved or removed as one thing. */
        return slot && slot.parentElement && slot.parentElement.id === "content" ? slot : null;
      }

      function refresh(body) {
        /* The claim happens in the runtime's own MutationObserver. Two frames let the host
           move and the slot settle before the rows are rebuilt from `diagnostics()`. */
        (globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 0)))(() => render(body));
      }

      function place(key, body) {
        if (!editor) return;
        const slot = doc.createElement("div");
        slot.setAttribute("data-marimo-slot", key);
        /* Atomic at insert time, so the editor leaves a paragraph below it; the runtime
           sets the same guard when it claims the host, and a save strips it. */
        slot.setAttribute("contenteditable", "false");
        editor.insertBlock(slot);
        hosts.scan();
        refresh(body);
      }

      const keyKind = (key) => key.slice(0, key.indexOf(":"));

      function placeAtCaret(key, mode = "block") {
        if (!editor) return;
        if (mode === "inline") {
          const slot = doc.createElement("span");
          slot.setAttribute("data-marimo-slot", key);
          if (!editor.insertInline(slot)) {
            globalThis.StandaloneDoc?.toast?.("Place the caret in a sentence first", "warn");
            return;
          }
        } else {
          const slot = doc.createElement("div");
          slot.setAttribute("data-marimo-slot", key);
          slot.setAttribute("contenteditable", "false");
          editor.insertBlock(slot);
        }
        hosts.scan();
      }

      /**
       * The Insert menu's model. It is a function, not a declaration: which results are
       * still available, and which blocks are placed, is a fact about the open page.
       */
      function menuModel() {
        if (!canList) return {items: [], select: () => {}};
        const items = [];
        const available = hosts.available();
        const blocks = available.filter((item) => item.kind !== "value");
        const values = available.filter((item) => item.kind === "value");
        if (blocks.length) {
          items.push({type: "label", label: "Insert"});
          for (const item of blocks) items.push({id: item.key, label: PRETTY(item.key)});
        }
        if (values.length) {
          items.push({type: "label", label: "Values — block or inline"});
          for (const item of values) {
            items.push({id: `block:${item.key}`, label: `${PRETTY(item.key)} (block)`});
            items.push({id: `inline:${item.key}`, label: `${PRETTY(item.key)} (inline)`});
          }
        }
        return {items, select: selectMenu};
      }

      function selectMenu(choice) {
        if (!editor) return;
        const action = choice.startsWith("remove:") ? "remove"
          : choice.startsWith("up:") ? "up"
            : choice.startsWith("down:") ? "down"
              : "place";
        if (action === "place") {
          if (choice.startsWith("inline:")) placeAtCaret(choice.slice(7), "inline");
          else if (choice.startsWith("block:")) placeAtCaret(choice.slice(6), "block");
          else placeAtCaret(choice, "block");
          return;
        }
        const key = choice.slice(choice.indexOf(":") + 1);
        const row = hosts.diagnostics().find((candidate) => candidate.key === key);
        if (!row) return;
        if (action === "remove") {
          if (blockOf(row.slot)) editor.removeBlock(row.slot);
          else if (typeof editor.removeInline === "function") editor.removeInline(row.slot);
        } else {
          editor.moveBlock(row.slot, action === "up" ? -1 : 1);
        }
        hosts.scan();
      }

      function render(body) {
        const doc = body.ownerDocument;
        ensureStyle(doc);
        if (!hosts) {
          body.innerHTML = `<p class="mp-empty">This document has no notebook-host runtime: the view was built by an older editor.</p>`;
          return;
        }
        const rows = hosts.diagnostics();
        const available = canList ? hosts.available().filter((item) => item.kind !== "value") : [];
        const summary = hosts.usage();
        const placeable = available.length > 0;

        body.innerHTML = `
          <p class="mp-lede" data-mp-summary>${summary.slots} block${summary.slots === 1 ? "" : "s"} · ${summary.live} live${
            summary.pending ? ` · ${summary.pending} waiting` : ""
          }${summary.failed ? ` · ${summary.failed} not showing` : ""}${
            available.length ? ` · ${available.length} in the library` : ""
          }</p>
          ${rows.length ? `
          <table class="mp-table">
            <thead><tr><th>Block</th><th>Result</th><th>State</th><th></th></tr></thead>
            <tbody data-mp-rows>
              ${rows.map((row, index) => {
                const block = blockOf(row.slot);
                const inline = !block && row.slot && row.slot.parentElement
                  && row.slot.parentElement !== doc.getElementById("content")
                  && editor && typeof editor.removeInline === "function";
                return `
                <tr>
                  <td class="mp-key">${escapeHtml(row.key)}</td>
                  <td>${escapeHtml(PRETTY(row.key))}</td>
                  <td class="mp-state" data-tone="${TONE[row.state] || "pending"}">${escapeHtml(row.state)}${
                    row.code ? ` <span class="mp-key">${escapeHtml(row.code)}</span>` : ""
                  }</td>
                  <td class="mp-actions">
                    ${canMove && block ? `
                      <button type="button" class="mp-btn mp-mini" data-mp-action="up" data-mp-key="${escapeHtml(row.key)}" ${index === 0 ? "disabled" : ""} title="Move up">↑</button>
                      <button type="button" class="mp-btn mp-mini" data-mp-action="down" data-mp-key="${escapeHtml(row.key)}" ${index === rows.length - 1 ? "disabled" : ""} title="Move down">↓</button>
                      <button type="button" class="mp-btn mp-mini" data-mp-action="remove" data-mp-key="${escapeHtml(row.key)}" title="Remove this block (the result returns to the library)">Remove</button>
                    ` : inline ? `
                      <button type="button" class="mp-btn mp-mini" data-mp-action="remove-inline" data-mp-key="${escapeHtml(row.key)}" title="Remove this inline value (the host returns to the library)">Remove</button>
                    ` : ""}
                  </td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>` : `<p class="mp-empty">This document places no notebook results yet.</p>`}

          <div class="mp-group">
            <h3>Available in the library</h3>
            ${!canList ? `<p class="mp-empty">This runtime does not expose the hidden catalog.</p>` : available.length ? `
              <table class="mp-table">
                <thead><tr><th>Result</th><th>Key</th><th></th></tr></thead>
                <tbody>
                  ${available.map((item) => `
                    <tr>
                      <td>${escapeHtml(PRETTY(item.key))}</td>
                      <td class="mp-key">${escapeHtml(item.key)}</td>
                      <td class="mp-actions">
                        <button type="button" class="mp-btn mp-mini" data-mp-place="${escapeHtml(item.key)}" ${editor ? "" : "disabled"} title="${editor ? "Place this result as a block" : "Placement needs an editor (a draft)"}">Place</button>
                      </td>
                    </tr>`).join("")}
                </tbody>
              </table>
              <div class="mp-row">
                <button type="button" class="mp-btn" data-mp-place-all ${editor ? "" : "disabled"}>Place all</button>
              </div>
            ` : `<p class="mp-empty">Every catalogued result is already placed.</p>`}
            <p class="mp-note">Insert adds results at the caret or as a block; this panel reports state, removes placed results, and reorders blocks.</p>
          </div>

          <div class="mp-row">
            <button type="button" class="mp-btn" data-mp-rescan>Re-claim hosts</button>
          </div>
          <p class="mp-note">${editor
            ? "Placement, order and removal are edits to the document body. Save writes the body; the notebook supplies each result from the library."
            : "This flavour has no editor, so placement is read-only. Open a draft to move results into the page."}
          A result the notebook does not already have still needs a rebuild — a host the page invents has no projection site.</p>
        `;

        for (const button of body.querySelectorAll("[data-mp-action]")) {
          button.addEventListener("click", () => {
            const key = button.getAttribute("data-mp-key");
            const row = hosts.diagnostics().find((candidate) => candidate.key === key);
            if (!row || !editor) return;
            const action = button.getAttribute("data-mp-action");
            if (action === "remove-inline") editor.removeInline(row.slot);
            else if (action === "remove") editor.removeBlock(row.slot);
            else editor.moveBlock(row.slot, action === "up" ? -1 : 1);
            hosts.scan();
            refresh(body);
          });
        }
        for (const button of body.querySelectorAll("[data-mp-place]")) {
          button.addEventListener("click", () => place(button.getAttribute("data-mp-place"), body));
        }
        body.querySelector("[data-mp-place-all]")?.addEventListener("click", () => {
          for (const item of available) place(item.key, body);
        });
        body.querySelector("[data-mp-rescan]")?.addEventListener("click", () => {
          hosts.scan();
          refresh(body);
        });
      }

      return {
        menu: {results: menuModel},
        panel: {hosts: render},
        command: {
          rescan: () => {
            hosts?.scan?.();
          },
        },
        deactivate() {
          /* Nothing is created outside the panel: the host capability owns the DOM, and the
             stylesheet stays because a saved file's rules should outlive the plugin. */
        },
      };
    },
  };
}
