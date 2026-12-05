/**
 * What a document must not carry out of the session that rendered it.
 *
 * Two save paths exist — the editor's `serialize()` and a viewer's bar — and they drifted
 * once in each direction (the viewer dropped the boot phase and closed dialogs, the editor
 * kept them), so the same document differed by which flavour saved it. One list, two
 * callers; `toolbar.validate()` checks the same ground on the output.
 *
 * **Removed** is what the session *built*: a sheet, an emoji menu, a plugin's panel, a page
 * spacer. **Reset** is what the file owns but whose state is the session's: a menu panel is
 * structural markup and belongs there hidden, a dialog's `open` is transient, the toolbar's
 * resize flag is mid-animation truth. Figures are `figures.prepareClone()`'s business.
 *
 * **Unwrapped** is pagination's split of one paragraph into two visual fragments: the span
 * is the session's, the paragraph is the author's, so the children move up and the wrapper
 * goes away. The gap on a page-start block is a margin (no node), and it is cleared here
 * for the same reason a spacer was removed: a saved file carries no page geometry.
 */
export function createSession(deps = {}) {
  const {env} = deps;
  const {document} = env;

  /** Strip one clone (`document.documentElement.cloneNode(true)`), in place. */
  function strip(clone) {
    clone.removeAttribute("data-boot-state");

    /* `[data-runtime="ephemeral"]` is the general form of "this node is the session's":
       the comment overlay is one, and anything else that must never reach a file opts in
       here rather than by earning its own selector. */
    clone.querySelectorAll("#sheets > *, .page-spacer, [data-emoji-menu], [data-plugin-ui], [data-runtime='ephemeral']")
      .forEach((node) => node.remove());

    /* A resolved notebook host is the session's, not the file's. The authored file
       carries an *empty* host per result inside `#marimo-library`; the live one was
       moved into a slot and Studio filled it. Writing the live node would ship a
       notebook's output as content, and its site id as a claim about a build that has
       not happened. So: drop the live host from the slot, restore the placeholder its
       library kept, and let the next build stamp identity again. The slot's own state
       (`data-marimo-state`, `data-marimo-live`) is session truth and goes with it. */
    clone.querySelectorAll("[data-marimo-host]").forEach((node) => node.remove());
    clone.querySelectorAll("[data-marimo-slot]").forEach((slot) => {
      slot.removeAttribute("data-marimo-state");
      slot.removeAttribute("data-marimo-live");
      /* The fallback is the session's reading of "this block has no answer": the authored
         body carries the capture, not the verdict about it. */
      slot.removeAttribute("data-marimo-fallback");
      /* The runtime keeps the caret out of a result with `contenteditable="false"`; the
         authored block says nothing about editing, and the next load sets it again. */
      slot.removeAttribute("contenteditable");
      /* Selection is an editing affordance, like a figure's outline. */
      slot.removeAttribute("data-selected");
    });
    clone.querySelectorAll("template[data-marimo-placeholder]").forEach((template) => {
      const authored = document.createDocumentFragment();
      authored.append(template.content.cloneNode(true));
      template.replaceWith(authored);
    });
    /* The library is a catalog, so it also holds hosts no block claimed. They were never
       moved and therefore were never restored from a placeholder: strip the site id the
       build stamped, the state the session wrote, and any rendered output. What is left is
       the authored empty host `sync` would write. */
    clone.querySelectorAll("#marimo-library marimo-cell, #marimo-library marimo-output, #marimo-library [mo-value]").forEach((host) => {
      for (const attribute of [...host.attributes]) {
        if (attribute.name.startsWith("data-")) host.removeAttribute(attribute.name);
      }
      host.replaceChildren();
    });

    /* Pagination never reaches the file. A fragment is a wrapper, not content: move its
       children out, then drop it, so pandoc and a reader see one paragraph. */
    clone.querySelectorAll("[data-frag]").forEach((frag) => {
      while (frag.firstChild) frag.parentNode.insertBefore(frag.firstChild, frag);
      frag.remove();
    });
    clone.querySelectorAll("[data-page-start]").forEach((node) => {
      node.removeAttribute("data-page-start");
      node.style.marginBlockStart = "";
      if (!node.getAttribute("style")) node.removeAttribute("style");
    });
    /* A list's item break is the same kind of session wrapper: the margin is the page
       push, and reopening the file plans it again (docs/EDITING-MODEL.md §5.3). */
    clone.querySelectorAll("[data-page-break]").forEach((node) => {
      node.removeAttribute("data-page-break");
      node.style.marginBlockStart = "";
      if (!node.getAttribute("style")) node.removeAttribute("style");
    });

    clone.querySelectorAll("[data-menu-panel], [data-doc-panel]").forEach((node) => node.setAttribute("hidden", ""));
    clone.querySelectorAll("[data-doc-settings]").forEach((node) => node.setAttribute("aria-expanded", "false"));
    clone.querySelectorAll("[data-submenu-trigger]").forEach((node) => node.setAttribute("aria-expanded", "false"));
    clone.querySelectorAll("dialog[open]").forEach((node) => node.removeAttribute("open"));
    clone.querySelectorAll(".menu").forEach((menu) => {
      menu.classList.remove("menu-flip");
      menu.removeAttribute("style");
    });
    clone.querySelector("#app-toolbar")?.classList.remove("is-resizing");
    clone.querySelector("#stage")?.removeAttribute("style");

    /* A viewer's bar can be tucked away while reading; the file keeps it. */
    const bar = clone.querySelector("#doc-bar");
    bar?.removeAttribute("data-session-hidden");
    clone.querySelector("[data-doc-restore]")?.setAttribute("hidden", "");

    /* `status.refresh()` sets a title as well as text, so resetting the text alone would
       make a second save differ from the first. */
    clone.querySelectorAll("[data-stats]").forEach((node) => {
      node.textContent = "—";
      node.removeAttribute("title");
    });
    clone.querySelectorAll("[data-dirty]").forEach((node) => {node.hidden = true;});
    /* A toast is a message about *this* session — "saved", "signed out". The element
       travels (it is shared chrome), the message does not; an error's dismiss button goes
       back to hidden with it. */
    clone.querySelectorAll("[data-toast]").forEach((node) => {
      node.hidden = true;
      node.removeAttribute("data-tone");
      node.setAttribute("role", "status");
      const text = node.querySelector("[data-toast-text]");
      if (text) text.textContent = "";
      node.querySelector("[data-toast-close]")?.setAttribute("hidden", "");
    });
    clone.querySelectorAll("[data-saved]").forEach((node) => {
      node.textContent = "";
      node.setAttribute("hidden", "");
    });
    /* The notice bar is a decision *this session* is in the middle of — a conflict, a retry
       countdown. The element travels with the document; the state does not. */
    clone.querySelectorAll("[data-notice]").forEach((node) => {
      node.hidden = true;
      node.removeAttribute("data-tone");
      node.querySelectorAll("[data-notice-text]").forEach((text) => {text.textContent = "";});
      node.querySelectorAll("[data-notice-primary], [data-notice-secondary]").forEach((button) => {
        button.setAttribute("hidden", "");
        button.textContent = "";
      });
    });

    return clone;
  }

  /** The same rules, checked against parsed output rather than a clone. */
  function problems(doc) {
    const found = [];
    if (doc.documentElement.hasAttribute("data-boot-state")) found.push("the boot phase leaked into the file");
    if (doc.querySelector("#sheets > *")) found.push("the sheet layer is not empty");
    if (doc.querySelector(".page-spacer")) found.push("a page spacer leaked into the file");
    if (doc.querySelector("[data-page-start]")) found.push("a page-start block leaked into the file");
    if (doc.querySelector("[data-frag]")) found.push("a pagination fragment leaked into the file");
    /* The margin travels with `data-page-start` (strip clears both), so the attribute is
       the marker. A generic `[style*=margin-block-start]` scan would call an author's own
       inline margin a leak. */
    if (doc.querySelector("[data-emoji-menu]")) found.push("an emoji menu leaked into the file");
    /* A resolved notebook host is a session fact: the file carries an empty one, and the
       build stamps its site id. Either leaking means the next build adopts this file's
       output as its own. */
    if (doc.querySelector("[data-marimo-host]")) found.push("a resolved notebook host leaked into the file");
    if (doc.querySelector("[data-marimo-studio-site]")) found.push("a Studio site id leaked into the file");
    if (doc.querySelector("[data-marimo-state], [data-marimo-live]")) found.push("a slot's condition leaked into the file");
    if (doc.querySelector("[data-marimo-fallback]")) found.push("a slot's fallback verdict leaked into the file");
    if (doc.querySelector("[data-marimo-slot][contenteditable]")) found.push("a slot's editing guard leaked into the file");
    if (doc.querySelector("#comment-layer")) found.push("the comment layer leaked into the file");
    if (doc.querySelector("dialog[open]")) found.push("a dialog was saved open");
    if (doc.querySelector("[data-menu-panel]:not([hidden])")) found.push("a menu panel was saved open");
    if ([...doc.querySelectorAll("[data-dirty]")].some((node) => !node.hidden)) found.push("the dirty dot was saved visible");
    if ([...doc.querySelectorAll("[data-toast]")].some((node) => !node.hidden)) found.push("a toast was saved visible");
    if ([...doc.querySelectorAll("[data-notice]")].some((node) => !node.hidden)) found.push("the notice bar was saved visible");
    return found;
  }

  return {strip, problems};
}
