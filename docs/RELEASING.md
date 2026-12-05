# Releasing

A release is a tag, and a tag is a promise: these bytes, at this address, forever. Everything
below exists to keep that sentence true — and to say plainly where the promise stops, because
there are three different places a release has to be *adopted* after it is published, and only
one of them is this repository.

`node build.mjs release x.y.z` does the mechanical half. The rest is a sequence, and the order
matters more than the commands.

```
feature → CHANGELOG section → release → tag → push → purge → verify → catalog date → the
library's template pin
```

---

## 1. The change, and its CHANGELOG section

Each release gets one `## vX.Y.Z — <date>` section at the top of `CHANGELOG.md`, newest
first. Long-lived branches may accumulate `## Unreleased — <title>` sections first; at release
time the header is renamed and dated, and nothing else about the prose changes.

The section has to be **in the tag's tree**. `release` refuses a version with no matching
section, because the tag is the only copy of that file a reader can find later.

## 2. The mechanical half

```sh
node build.mjs release 0.15.0          # add --dry-run to see the plan, write nothing
```

It refuses anything it cannot do safely — no tags in the clone, a tag that already exists, a
version that is not newer than the newest, a dirty tree, a missing CHANGELOG section — then
performs only what a script should:

- `manifest.json`'s `cdnBase` → `@v0.15.0` (the version fact a document pins), and
  `package.json`'s `version`;
- `combine → build → catalog → report --baseline → check`.

Commit the result on its own: `chore(release): v0.15.0`.

The `check` in that chain is the gate that matters. It proves `src/` reproduces `index.html`
byte for byte, that every asset is a block the build knows, that `dist/` is current for all
three flavours, that the catalog is published as authored, and that `dist/cdn` is the tag its
documents pin. A release that fails `check` is not tagged — the version bump stays in place,
the reason is printed, and the fix is a normal commit.

## 3. Tag, push

```sh
git tag -a v0.15.0 -m "v0.15.0 — <one line>"
git push origin main && git push origin v0.15.0
```

Annotated, never lightweight: the message is the one line a reader sees in the tag list.
Never retag. A published tag is immutable; if it is wrong, release the next one.

## 4. Purge, verify

```sh
node build.mjs purge v0.15.0     # the tag's paths, plus the two mutable @main files
node build.mjs verify-cdn --tag=v0.15.0
```

Purge is a **cache** operation, not a correctness check: the endpoint answers `finished` even
for a path that does not exist. `verify-cdn` is the correctness check — it fetches every
published asset at the tag and compares the bytes with the hash a document verifies on open.

The `@main` files (`dist/runtime.json`, `dist/registry.json`, `dist/plugins/index.json`) are
the ones that can lag, because jsDelivr caches branch refs (`s-maxage` measured at 43200 s —
12 hours). Purging is how a release becomes *discoverable* sooner; it is not instant and not
guaranteed. Three things are worth knowing before chasing it:

- **One purge is not always enough.** On v0.14.1, two accepted purges left production on the
  previous index; a third flipped `cdn.jsdelivr.net` within thirty seconds. Re-run it.
- **Providers cache separately.** At the same moment `cdn.jsdelivr.net` had the new index,
  `fastly.jsdelivr.net` still served the old one. A stale report from one reader can be that
  provider's edge and nothing else.
- **The origin is checkable without the CDN's cooperation.** For v0.14.1, jsDelivr's package
  metadata already hashed `@main/dist/runtime.json` to the new bytes and
  `testingcf.jsdelivr.net` served them, while the production providers still served the
  previous file. Metadata fresh + `testingcf` fresh + production stale is a cache lag, not a
  push that failed.

So if a reader or a library reports the previous release as newest, that is this cache and
not the code — and if it persists for longer than a day, the thing to check is whether
`@main` was purged at all.

## 5. The catalog's date

```sh
npm run catalog
git commit -am "chore(catalog): v0.15.0's entry now carries its date" && git push
```

`dist/runtime.json` is generated from the tags themselves, so the entry for a release that was
being prepared has `"date": null` until its tag exists. One small commit fills it in. This is
the file a document's *Check for updates* reads, and the only path in the release that stays
mutable at `@main`.

## 6. Adoption: three audiences, three mechanisms

A published release changes nothing for anyone until it is adopted. These are not degrees of
the same step, and confusing them is how a release gets called "shipped" while nothing new
reaches a reader.

| audience | what moves | how | automatic? |
|---|---|---|---|
| a **saved document** | the loader and assets it runs | the document re-pins, on purpose, from its own UI or the library's re-pin | no — a saved file never changes under its reader |
| the **library's catalog** | `latest`, the audit's "behind" warnings, re-pin offers | reads `…@main/dist/runtime.json` at request time | yes, once jsDelivr's `@main` cache turns over (§4) |
| the **library's template** | the runtime every *new* document is created from | `npm run vendor -- --tag vX.Y.Z` in `nakrasian/standalone-site` | **no — and nothing else does it** |

### The library's template pin

This is the step easiest to forget, because the release looks complete without it: the CDN
serves the new tag, `verify-cdn` is green, the catalog lists it — and the shelf keeps stamping
new documents from the previous release's `dist/slim.html`.

```sh
cd ../standalone-site
npm run vendor -- --tag v0.14.1     # fetch → verify → stamp → lock
npm run ci                          # lint + lock↔artifact + tests
git add -A && git commit -m "chore(vendor): pin v0.14.1"
git push origin main
npm run deploy                      # the moment new documents change
```

- `vendor` refuses a tag whose `cdnBase` is not that same tag — the failure that once let a
  document pin bytes nobody served.
- The pin is `template.lock.json`; `public/_new.html` is the artifact it describes. Both are
  committed, and the site's pre-commit hook refuses one without the other.
- **There is no deploy on push** and no scheduled pin move. `pin.yml` in that repository only
  verifies that the lock's tag still serves the recorded bytes, and can pre-flight a candidate
  tag read-only. Moving the pin is a decision, because it changes what every future document
  is born from.
- Do it *after* §4. `vendor` fetches the tag from jsDelivr, and the tag's own files are
  immutable, so it is correct at any point after the push — but a release that fails
  `verify-cdn` should never become the template.

Existing documents are re-pinned, not vendored (§6, row 1) — and re-pinning an inline loader
needs the document's consent. That is the library's rule, not this repository's.

---

## The short version

```sh
# here
node build.mjs release 0.15.0 && git commit -am "chore(release): v0.15.0"
git tag -a v0.15.0 -m "v0.15.0 — <one line>" && git push origin main && git push origin v0.15.0
node build.mjs purge v0.15.0 && node build.mjs verify-cdn --tag=v0.15.0
npm run catalog && git commit -am "chore(catalog): v0.15.0's entry now carries its date" && git push

# there
cd ../standalone-site && npm run vendor -- --tag v0.15.0 && npm run ci
git commit -am "chore(vendor): pin v0.15.0" && git push origin main && npm run deploy
```

The first block publishes a release. The second block is what makes the library *use* it, and
no part of it runs by itself.
