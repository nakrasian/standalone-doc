/* Notebook hosts — the panel a view author needs, and the only plugin action possible.
 *
 * A Studio view's page names results; the notebook decides what the names mean. That
 * splits the plugin's surface into two, and only one of them is code:
 *
 *   - what a document *places* is authored at build time. `insert` cannot create a host:
 *     a host the page invents has no projection site, and Studio answers
 *     `projection-site-not-found`. Adding a result is an edit to the view's source and a
 *     rebuild — so this plugin declares no `insert` contribution, on purpose.
 *   - what a document *says about* its hosts is a read: which keys are claimed, which
 *     host answers each, what the session reports. That is `host.use("hosts")`, and it is
 *     what this panel shows.
 *
 * The panel is a diagnostic, not an editor: it is how an author finds out that a cell
 * was renamed (the block renders `missing`), that a host is not in the library
 * (`no-host-in-library`), or that nothing has answered at all (a page with no kernel).
 */

const STYLE_ID = "marimo-plugin-style";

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
.mp-row { display: flex; gap: 8px; align-items: center; margin-top: 12px; }
.mp-note { margin: 10px 0 0; font-size: 12px; line-height: 1.5; color: #52565e; }
.mp-btn { font: inherit; font-size: 12px; height: 26px; padding: 0 10px; border-radius: 99px;
          border: 1px solid #dfe1e6; background: #fff; color: #1b1f24; cursor: pointer; }
.mp-btn:hover { background: #f6f7f9; }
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

export function createMarimo() {
  return {
    async activate(host) {
      /* The capability travels with the document that built it. A viewer has it; an older
         runtime does not, and then this plugin has nothing to show — `api: 4` is what stops
         it being installed there in the first place. */
      const hosts = host.can("hosts") ? host.use("hosts") : null;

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

      function render(body) {
        const doc = body.ownerDocument;
        ensureStyle(doc);
        if (!hosts) {
          body.innerHTML = `<p class="mp-empty">This document has no notebook-host runtime: the view was built by an older editor.</p>`;
          return;
        }
        const rows = hosts.diagnostics();
        const summary = hosts.usage();
        body.innerHTML = `
          <p class="mp-lede" data-mp-summary>${summary.slots} block${summary.slots === 1 ? "" : "s"} · ${summary.live} live${
            summary.pending ? ` · ${summary.pending} waiting` : ""
          }${summary.failed ? ` · ${summary.failed} not showing` : ""}</p>
          ${rows.length ? `
          <table class="mp-table">
            <thead><tr><th>Block</th><th>Result</th><th>State</th></tr></thead>
            <tbody data-mp-rows>
              ${rows.map((row) => `
                <tr>
                  <td class="mp-key">${escapeHtml(row.key)}</td>
                  <td>${escapeHtml(row.host || "—")}</td>
                  <td class="mp-state" data-tone="${TONE[row.state] || "pending"}">${escapeHtml(row.state)}${
                    row.code ? ` <span class="mp-key">${escapeHtml(row.code)}</span>` : ""
                  }</td>
                </tr>`).join("")}
            </tbody>
          </table>` : `<p class="mp-empty">This document places no notebook results yet.</p>`}
          <div class="mp-row">
            <button type="button" class="mp-btn" data-mp-rescan>Re-claim hosts</button>
          </div>
          <p class="mp-note">A block's result is a name in the notebook. Adding one is an edit to the view's source and a rebuild — a host the page invents is rejected by the notebook's runtime.</p>
        `;
        body.querySelector("[data-mp-rescan]")?.addEventListener("click", () => {
          hosts.scan();
          render(body);
        });
      }

      return {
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
