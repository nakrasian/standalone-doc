/* tools/inject-plugin.mjs — put a repository plugin into a built page, inline.
 *
 * A plugin normally arrives from the Plugins sheet as a pinned `url` + `sha384`. The demo
 * and the browser specs need the same thing from the working tree, before a plugin tag is
 * published, and a view publishes exactly one document — so the plugin's bytes travel in
 * the page as an inline asset.
 *
 * This is the shape the sheet writes: one `manifest.assets` entry, one `manifest.plugins`
 * record, and the module registering its factory. Nothing else about the document moves.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_RE = /(<script id="asset-manifest" type="application\/json">)([\s\S]*?)(<\/script>)/;

export function injectPlugin(template, {dir = path.join(ROOT, "plugins/marimo")} = {}) {
  const descriptor = JSON.parse(fs.readFileSync(path.join(dir, "plugin.json"), "utf8"));
  const copy = (descriptor.copies || []).find((candidate) => candidate.kind === "js");
  if (!copy) throw new Error(`${dir}/plugin.json has no js copy`);
  const source = fs.readFileSync(path.join(ROOT, copy.file), "utf8");
  if (source.includes("</script")) throw new Error(`${copy.file} contains </script and cannot be inlined`);
  if (!source.includes(`function ${copy.factory}`)) {
    throw new Error(`${copy.file} does not export ${copy.factory}`);
  }

  const id = descriptor.id;
  const order = descriptor.orderBase ?? 900;
  const block = `<!-- @asset id="${id}" kind="js" order="${order}" -->
<script type="module" id="${id}">
  /*@compiled-from ${copy.file} — envelope is build-owned; edit the body or src/*/
${source}
  StandaloneDoc.register("${id}", ${copy.factory});
</script>
<!-- /@asset -->
`;

  const match = MANIFEST_RE.exec(template);
  if (!match) throw new Error("the view template carries no #asset-manifest");
  const manifest = JSON.parse(match[2]);
  manifest.assets = (manifest.assets || []).filter((asset) => asset.id !== id);
  manifest.assets.push({
    id,
    kind: "js",
    role: "module",
    order,
    mode: "inline",
    category: "plugin",
    plugin: id,
    requiredBy: ["*"],
    bytes: Buffer.byteLength(source),
    factory: copy.factory,
    label: descriptor.label,
  });
  manifest.plugins = manifest.plugins || {};
  manifest.plugins[id] = {
    label: descriptor.label,
    version: descriptor.version,
    island: descriptor.island || "sealed",
    enabled: true,
    entry: descriptor.entry || id,
    assets: [id],
    api: descriptor.api ?? 1,
    contributes: descriptor.contributes || {},
  };

  let out = template.replace(MANIFEST_RE, (_, head, _json, close) => head + JSON.stringify(manifest) + close);
  const anchor = out.indexOf('<!-- @asset id="bootstrap"');
  if (anchor >= 0) out = out.slice(0, anchor) + block + out.slice(anchor);
  else out = out.replace("</body>", block + "</body>");
  return out;
}
