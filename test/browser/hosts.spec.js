import { test, expect } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* A notebook result is one block of the document, and the document owns it.
 *
 * The five things a Studio view needs from the pager, asserted against the shipped
 * modules (not a model):
 *
 *   1. the host is *moved* into its slot, once, and a pagination pass leaves the same
 *      node in place — a clone is the one gesture Studio cannot survive;
 *   2. a host that grows re-cuts the pages without anyone calling refresh();
 *   3. undo across a paragraph beside the host leaves the host alive — the snapshot
 *      keeps the slot and drops the tenant, and restore re-attaches the same node;
 *   4. a save emits the authored empty host and none of the session's stamps;
 *   5. a block with no host in the library says so, in place.
 *
 * Studio itself is not needed: a host is an element whose `data-state` moves, and that
 * is the whole of the contract this side reads. lab/020 measured the other side.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fileUrl = "file://" + path.join(ROOT, "index.html");

const LINE = "A paragraph of the kind a report is mostly made of, long enough that the column takes a few lines and the page fills at a realistic rate. ";

/** Enough text that the fixture spans pages at every viewport the suite runs at. */
const blocks = (count) => Array.from({length: count}, (_, i) => ({tag: "p", text: `Paragraph ${i + 1}. ${LINE.repeat(2)}`}));

async function boot(page) {
  const problems = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  await page.goto(fileUrl);
  await page.waitForFunction(
    () => ["ready", "failed"].includes(globalThis.StandaloneDoc?.state),
    null,
    {timeout: 15_000},
  );
  expect(await page.evaluate(() => globalThis.StandaloneDoc.state), problems.join(" | ")).toBe("ready");
  return problems;
}

/**
 * A document with one slot in the middle, and the host the slot needs parked in the
 * library. `marimo-cell` is defined here: a custom element that reports the lifecycle
 * Studio's own hosts report, and can be told to grow.
 */
async function loadDoc(page, {slotKey = "cell:picker", hostName = "picker", paragraphs = 18} = {}) {
  return page.evaluate(({slotKey, hostName, paragraphs}) => {
    const content = document.getElementById("content");
    const library = document.getElementById("marimo-library");
    const pagination = globalThis.StandaloneDoc.modules.pagination;
    const editor = globalThis.StandaloneDoc.modules.editor;

    if (!globalThis.customElements.get("marimo-cell")) {
      globalThis.customElements.define("marimo-cell", class extends HTMLElement {
        connectedCallback() {
          if (this.dataset.state) return;
          this.dataset.state = "connecting";
          /* Studio's first tick, a frame or two later. */
          setTimeout(() => {
            this.dataset.state = "ready";
            this.dispatchEvent(new CustomEvent("marimo-cell-ready", {bubbles: true, composed: true, detail: {alias: this.getAttribute("name")}}));
          }, 60);
        }
      });
    }

    const make = (block) => {
      const el = document.createElement(block.tag);
      el.textContent = block.text;
      return el;
    };
    const paragraphsHtml = Array.from({length: paragraphs}, (_, i) => make({tag: "p", text: `Paragraph ${i + 1}. ${"A paragraph of the kind a report is mostly made of, long enough that the column takes a few lines and the page fills at a realistic rate. ".repeat(2)}`}));
    const slot = document.createElement("div");
    slot.setAttribute("data-marimo-slot", slotKey);
    content.replaceChildren(...paragraphsHtml.slice(0, 6), slot, ...paragraphsHtml.slice(6));
    library.innerHTML = `<marimo-cell name="${hostName}"></marimo-cell>`;

    pagination.refresh();
    editor.history.reset();
    return {pages: pagination.diagnostics().pages};
  }, {slotKey, hostName, paragraphs});
}

async function settle(page) {
  await page.waitForFunction(() => {
    const slot = document.querySelector("[data-marimo-slot]");
    return slot && slot.getAttribute("data-marimo-state") === "live";
  }, null, {timeout: 10_000});
  /* Two frames: a fragmenting pass runs in the observer callback, before the next paint. */
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

const pages = (page) => page.evaluate(() => globalThis.StandaloneDoc.modules.pagination.diagnostics().pages);

test("a host is moved into its slot once, and a page pass leaves the same node", async ({page}) => {
  await boot(page);
  const before = await loadDoc(page);
  expect(before.pages).toBeGreaterThan(1);
  await settle(page);

  const state = await page.evaluate(() => {
    const slot = document.querySelector("[data-marimo-slot]");
    const host = slot.querySelector("[data-marimo-host]");
    return {
      tag: host?.localName,
      key: host?.getAttribute("data-marimo-host"),
      inSlot: Boolean(host) && host.parentElement === slot,
      stillInLibrary: document.querySelector("#marimo-library marimo-cell") === host,
      placeholder: document.querySelector("#marimo-library template[data-marimo-placeholder]")?.getAttribute("data-marimo-placeholder"),
      state: slot.getAttribute("data-marimo-state"),
      notices: slot.querySelectorAll("[data-marimo-notice]").length,
      frags: slot.querySelectorAll("[data-frag]").length,
    };
  });
  expect(state).toEqual({
    tag: "marimo-cell",
    key: "cell:picker",
    inSlot: true,
    stillInLibrary: false,
    placeholder: "cell:picker",
    state: "live",
    notices: 0,
    frags: 0,
  });

  /* The decisive one: another plan must not touch the host. */
  const identity = await page.evaluate(() => {
    const host = document.querySelector("[data-marimo-slot] [data-marimo-host]");
    globalThis.__host = host;
    globalThis.StandaloneDoc.modules.pagination.refresh();
    const after = document.querySelector("[data-marimo-slot] [data-marimo-host]");
    return {same: after === globalThis.__host, connected: after.isConnected, state: after.getAttribute("data-state")};
  });
  expect(identity).toEqual({same: true, connected: true, state: "ready"});
});

test("a growing host re-cuts the pages with no manual refresh", async ({page}) => {
  await boot(page);
  await loadDoc(page);
  await settle(page);

  const before = await page.evaluate(() => ({
    pages: globalThis.StandaloneDoc.modules.pagination.diagnostics().pages,
    starts: [...document.querySelectorAll("#content > [data-page-start]")].length,
    height: document.querySelector("[data-marimo-slot] [data-marimo-host]").getBoundingClientRect().height,
  }));

  /* A result that resolves into something tall: the planner hears about it from the
     host, not from the caller. Nothing below calls refresh() or schedule() — the loop
     only adds height, because how much height crosses a page boundary is the font's
     business (the same reason pagination.spec.js grows its fixture). */
  const grew = await page.evaluate(async (was) => {
    const host = document.querySelector("[data-marimo-slot] [data-marimo-host]");
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const filler = document.createElement("div");
      filler.style.blockSize = "240px";
      host.append(filler);
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (globalThis.StandaloneDoc.modules.pagination.diagnostics().pages !== was) return attempt + 1;
    }
    return 0;
  }, before.pages);
  expect(grew, "the plan never changed while the host grew").toBeGreaterThan(0);

  const after = await page.evaluate(() => ({
    pages: globalThis.StandaloneDoc.modules.pagination.diagnostics().pages,
    starts: [...document.querySelectorAll("#content > [data-page-start]")].length,
    height: document.querySelector("[data-marimo-slot] [data-marimo-host]").getBoundingClientRect().height,
    stillOne: document.querySelectorAll("[data-marimo-slot] [data-marimo-host]").length,
  }));
  expect(after.height).toBeGreaterThan(before.height + 200);
  expect(after.pages).not.toBe(before.pages);
  expect(after.stillOne).toBe(1);
});

test("undo across a paragraph beside the host leaves the same host node", async ({page}) => {
  await boot(page);
  await loadDoc(page);
  await settle(page);

  const hostIdentity = await page.evaluate(() => {
    globalThis.__host = document.querySelector("[data-marimo-slot] [data-marimo-host]");
    return Boolean(globalThis.__host);
  });
  expect(hostIdentity).toBe(true);

  /* Type in the paragraph after the slot, then undo. The caret has to be in the text,
     not on the block: a contenteditable at the end of a paragraph is where a writer is. */
  const target = page.locator("[data-marimo-slot] + p");
  await target.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Added by the author.");
  const typed = await target.textContent();
  expect(typed).toContain("Added by the author.");
  /* A typing burst is one undo step, recorded 400 ms after the last keystroke. */
  await page.waitForTimeout(600);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await target.textContent()) || "").not.toContain("Added by the author.");

  const after = await page.evaluate(() => {
    const host = document.querySelector("[data-marimo-slot] [data-marimo-host]");
    return {
      same: host === globalThis.__host,
      connected: Boolean(host?.isConnected),
      state: host?.getAttribute("data-state"),
      slotState: document.querySelector("[data-marimo-slot]").getAttribute("data-marimo-state"),
      copies: document.querySelectorAll("marimo-cell").length,
    };
  });
  /* One host, the same node: not restored from markup, not duplicated by a clone. */
  expect(after).toEqual({same: true, connected: true, state: "ready", slotState: "live", copies: 1});
});

test("a save emits the authored host and none of the session's stamps", async ({page}) => {
  await boot(page);
  await loadDoc(page);
  await settle(page);

  const saved = await page.evaluate(() => {
    const session = globalThis.StandaloneDoc.modules.session;
    const clone = session.strip(document.documentElement.cloneNode(true));
    /* Assert on the tree, not on the bytes: page-styles.css legitimately *names* these
       attributes in its selectors, so a substring search on the file would fail on the
       document that documents the rule. */
    const host = clone.querySelector("#marimo-library marimo-cell");
    return {
      library: clone.querySelector("#marimo-library")?.innerHTML.trim(),
      hostAttributes: host ? [...host.attributes].map((a) => a.name) : null,
      hostsInSlots: clone.querySelectorAll("[data-marimo-slot] [data-marimo-host]").length,
      slotAttributes: [...(clone.querySelector("[data-marimo-slot]")?.attributes || [])].map((a) => a.name),
      problems: session.problems(new DOMParser().parseFromString(clone.outerHTML, "text/html")),
    };
  });
  expect(saved.library).toBe("<marimo-cell name=\"picker\"></marimo-cell>");
  expect(saved.hostAttributes).toEqual(["name"]);
  expect(saved.hostsInSlots).toBe(0);
  expect(saved.slotAttributes).toEqual(["data-marimo-slot"]);
  expect(saved.problems).toEqual([]);
});

test("a block whose host is not in the library says so, in place", async ({page}) => {
  await boot(page);
  await loadDoc(page, {slotKey: "cell:not_in_the_notebook", hostName: "picker"});
  await page.waitForFunction(() => Boolean(document.querySelector("[data-marimo-slot]")?.getAttribute("data-marimo-state")), null, {timeout: 5_000});
  const state = await page.evaluate(() => {
    const slot = document.querySelector("[data-marimo-slot]");
    const notice = slot.querySelector("[data-marimo-notice]");
    return {
      state: slot.getAttribute("data-marimo-state"),
      text: notice?.textContent || "",
      ephemeral: notice?.getAttribute("data-runtime"),
      host: slot.querySelectorAll("[data-marimo-host]").length,
    };
  });
  expect(state.state).toBe("missing");
  expect(state.text).toContain("no-host-in-library");
  /* The notice is the session's: a save never carries it. */
  expect(state.ephemeral).toBe("ephemeral");
  expect(state.host).toBe(0);
});

test("an inline value host survives a paragraph split", async ({page}) => {
  /* A value host is a span inside a sentence, and a sentence is exactly the thing the
     planner cuts. The slot (and its host) move into the continuation fragment; if the
     splitter ever copied the paragraph's children instead of moving them, the host would
     be duplicated and Studio would refuse the second one. */
  await boot(page);
  await page.evaluate(() => {
    const content = document.getElementById("content");
    const library = document.getElementById("marimo-library");
    const pagination = globalThis.StandaloneDoc.modules.pagination;
    const hosts = globalThis.StandaloneDoc.use("hosts");
    const filler = "A paragraph that has to be cut, because a page break has to fall somewhere and the interesting case is the one that splits a sentence. ";
    content.innerHTML = `<p>Intro. ${filler.repeat(2)}</p>`
      + `<p>${filler.repeat(3)}The region total is <span data-marimo-slot="value:totals.orders"></span> orders, and the sentence continues. ${filler.repeat(3)}</p>`
      + `<p>Closing paragraph.</p>`;
    /* A value host is not a custom element, so Studio is the only thing that ever sets its
       state; the fixture says what the session would. */
    library.innerHTML = '<span mo-value="totals.orders" data-state="ready"></span>';
    hosts.scan();
    pagination.setFragmenting(true);
    pagination.refresh();
  });

  /* Grow the paragraph until this platform's font metrics produce a cut. */
  const split = await page.evaluate(() => {
    const pagination = globalThis.StandaloneDoc.modules.pagination;
    const grow = " More text, because the fixture must have a cut on this platform too, and a platform's font metrics must not decide whether a cut exists.";
    for (let attempt = 0; attempt < 5 && !pagination.diagnostics().splits.length; attempt += 1) {
      /* The longest block is the one that will cross a page on this platform's metrics. */
      const longest = [...document.querySelectorAll("#content > p")]
        .reduce((a, b) => (b.textContent.length > a.textContent.length ? b : a));
      for (let i = 0; i < 8; i += 1) longest.append(grow);
      pagination.refresh();
    }
    return pagination.diagnostics().splits.length;
  });
  expect(split).toBeGreaterThan(0);

  const state = await page.evaluate(() => {
    const slots = [...document.querySelectorAll("[data-marimo-slot='value:totals.orders']")];
    const hosts = [...document.querySelectorAll("[mo-value='totals.orders']")];
    const host = hosts[0];
    return {
      slots: slots.length,
      hosts: hosts.length,
      inSlot: Boolean(host) && host.closest("[data-marimo-slot]") !== null,
      connected: Boolean(host?.isConnected),
      state: slots[0]?.getAttribute("data-marimo-state"),
      inFragment: Boolean(slots[0]?.closest("[data-frag]")),
      sentence: document.querySelectorAll("#content > p")[1]?.textContent?.includes("The region total is"),
      fragments: document.querySelectorAll("#content [data-frag]").length,
    };
  });
  /* One host, still inside its slot, wherever the planner put that slot. */
  expect(state.hosts).toBe(1);
  expect(state.slots).toBe(1);
  expect(state.inSlot).toBe(true);
  expect(state.connected).toBe(true);
  expect(state.state).toBe("live");
  expect(state.inFragment || state.fragments > 0).toBe(true);
  expect(state.sentence).toBe(true);
});

test("a block with a capture says what it is when nothing is running", async ({page}) => {
  /* The offline copy: the host is there, the session is not. The capture is the result, and
     the block says so in a caption rather than reporting a failure it cannot fix. */
  await boot(page);
  await page.evaluate(() => {
    const content = document.getElementById("content");
    const library = document.getElementById("marimo-library");
    const hosts = globalThis.StandaloneDoc.use("hosts");
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    content.innerHTML = `<p>Prose above.</p><div data-marimo-slot="cell:picker"><img data-marimo-snapshot src="${png}" alt=""></div><p>Prose below.</p>`;
    /* A host that never reports a state: the page is offline. */
    library.innerHTML = '<marimo-cell name="picker"></marimo-cell>';
    hosts.scan();
  });

  /* The silence window is the page's patience, not the test's. */
  await page.waitForFunction(
    () => document.querySelector("[data-marimo-slot]")?.getAttribute("data-marimo-state") === "unavailable",
    null,
    {timeout: 10_000},
  );
  const state = await page.evaluate(() => {
    const slot = document.querySelector("[data-marimo-slot]");
    const notice = slot.querySelector("[data-marimo-notice]");
    const image = slot.querySelector("[data-marimo-snapshot]");
    return {
      fallback: slot.getAttribute("data-marimo-fallback"),
      tone: notice?.getAttribute("data-marimo-tone"),
      text: notice?.textContent?.trim() ?? "",
      imageVisible: image.getBoundingClientRect().height > 0,
      hostsInSlot: slot.querySelectorAll("[data-marimo-host]").length,
    };
  });
  expect(state.fallback).toBe("snapshot");
  expect(state.tone).toBe("fallback");
  expect(state.text).toContain("Captured result");
  /* A live result replaces the capture; a missing session does not hide it. */
  expect(state.imageVisible).toBe(true);
  expect(state.hostsInSlot).toBe(1);
});

test("a catalogued result can be placed, moved and returned", async ({page}) => {
  /* The hidden library is a catalog: hosts no block claims stay parked and live. Placing
     one is a DOM move, reordering keeps the same node, and removing the block parks it
     again — the three authoring gestures a view provider's panel needs. */
  await boot(page);
  await loadDoc(page, {slotKey: "cell:a", hostName: "a", paragraphs: 10});
  await page.evaluate(() => {
    const library = document.getElementById("marimo-library");
    library.insertAdjacentHTML("beforeend", '<marimo-cell name="b"></marimo-cell>');
    globalThis.__b = library.querySelector('marimo-cell[name="b"]');
  });
  await page.waitForFunction(() => document.querySelector("#marimo-library marimo-cell[name='b']")?.dataset.state === "ready", null, {timeout: 10_000});

  const available = await page.evaluate(() => globalThis.StandaloneDoc.modules.hosts.available().map((row) => row.key));
  expect(available).toContain("cell:b");
  expect(available).not.toContain("cell:a");
  /* The authored library is every host, including the one no block claims. */
  const markup = await page.evaluate(() => globalThis.StandaloneDoc.use("hosts").libraryMarkup());
  expect(markup).toContain('<marimo-cell name="b"></marimo-cell>');
  expect(markup).toContain('<marimo-cell name="a"></marimo-cell>');
  expect(markup).not.toMatch(/data-marimo/);

  await page.evaluate(() => {
    const editor = globalThis.StandaloneDoc.modules.editor;
    const hosts = globalThis.StandaloneDoc.modules.hosts;
    const slot = document.createElement("div");
    slot.setAttribute("data-marimo-slot", "cell:b");
    editor.insertBlock(slot);
    hosts.scan();
  });
  await page.waitForFunction(() => document.querySelector('[data-marimo-slot="cell:b"]')?.getAttribute("data-marimo-state") === "live", null, {timeout: 10_000});
  const placed = await page.evaluate(() => ({
    same: document.querySelector('[data-marimo-slot="cell:b"] [data-marimo-host]') === globalThis.__b,
    slots: document.querySelectorAll("[data-marimo-slot]").length,
  }));
  expect(placed.same).toBe(true);
  expect(placed.slots).toBe(2);

  const moved = await page.evaluate(() => {
    const editor = globalThis.StandaloneDoc.modules.editor;
    const slot = document.querySelector('[data-marimo-slot="cell:b"]');
    const previous = slot.previousElementSibling;
    editor.moveBlock(slot, -1);
    return {
      moved: slot.previousElementSibling !== previous,
      same: slot.querySelector("[data-marimo-host]") === globalThis.__b,
    };
  });
  expect(moved.moved).toBe(true);
  expect(moved.same).toBe(true);

  const removed = await page.evaluate(() => {
    const editor = globalThis.StandaloneDoc.modules.editor;
    const hosts = globalThis.StandaloneDoc.modules.hosts;
    editor.removeBlock(document.querySelector('[data-marimo-slot="cell:b"]'));
    return {
      gone: !document.querySelector('[data-marimo-slot="cell:b"]'),
      parked: document.querySelector("#marimo-library marimo-cell[name='b']") === globalThis.__b,
      available: hosts.available().map((row) => row.key),
    };
  });
  expect(removed.gone).toBe(true);
  expect(removed.parked).toBe(true);
  expect(removed.available).toContain("cell:b");
});

test("a save cleans a parked catalog host too", async ({page}) => {
  /* A catalog host is never claimed, so it was never moved into `#content` and has no
     placeholder: the build's site id, the session's state and the rendered output are all
     still on it. A full-document save must leave the authored empty host. */
  await boot(page);
  await loadDoc(page);
  await settle(page);
  const saved = await page.evaluate(() => {
    document.getElementById("marimo-library").insertAdjacentHTML(
      "beforeend",
      '<marimo-cell name="extra" data-state="ready" data-marimo-studio-site="site-1"><div>rendered</div></marimo-cell>',
    );
    const session = globalThis.StandaloneDoc.modules.session;
    const clone = session.strip(document.documentElement.cloneNode(true));
    const host = [...clone.querySelectorAll("#marimo-library marimo-cell")].find((node) => node.getAttribute("name") === "extra");
    return {
      html: host?.outerHTML ?? null,
      text: host?.textContent ?? null,
      problems: session.problems(new DOMParser().parseFromString(clone.outerHTML, "text/html")),
    };
  });
  expect(saved.html).toBe('<marimo-cell name="extra"></marimo-cell>');
  expect(saved.text).toBe("");
  expect(saved.problems).toEqual([]);
});
