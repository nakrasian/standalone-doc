import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {createDemoServer} from "../../tools/demo-server.mjs";

/* The demo's public port is a reverse proxy with exactly one route of its own. The route
   writes the view's body.html; everything else must reach Studio unchanged. No Studio and
   no notebook are involved: the upstream is a two-line HTTP server. */

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}

test("the demo server writes the body and proxies everything else", async (t) => {
  const view = fs.mkdtempSync(path.join(os.tmpdir(), "demo-server-"));
  t.after(() => fs.rmSync(view, {recursive: true, force: true}));

  const seen = {};
  const upstream = http.createServer((request, response) => {
    seen[request.url] = request.headers;
    if (request.url === "/report/") {
      response.writeHead(200, {"content-type": "text/html; charset=utf-8"});
      response.end("<html><body>the view</body></html>");
      return;
    }
    response.writeHead(404, {"content-type": "text/plain"});
    response.end(`no ${request.url}`);
  });
  const studioPort = await listen(upstream);
  t.after(() => new Promise((resolve) => upstream.close(resolve)));

  const saved = [];
  const demo = createDemoServer({
    port: 0,
    studioPort,
    view,
    mode: "edit",
    trusted: true,
    log: null,
    onSave: ({target, body}) => saved.push({target, body}),
  });
  const {port} = await demo.listen();
  t.after(() => demo.close());
  const base = `http://127.0.0.1:${port}`;

  const status = await fetch(`${base}/__demo/status`).then((response) => response.json());
  assert.equal(status.ok, true);
  assert.equal(status.view, view);

  const proxied = await fetch(`${base}/report/`, {headers: {origin: base}});
  assert.equal(proxied.status, 200);
  assert.match(await proxied.text(), /the view/);
  /* Transparent: Studio keys a view client by the host it was served under. Rewriting
     Host/Origin to the private Studio port makes a widget update look stale (409). */
  assert.equal(seen["/report/"].host, `127.0.0.1:${port}`);
  assert.equal(seen["/report/"].origin, base);

  const body = "<h1>Region</h1>\n<div data-marimo-slot=\"cell:chart\"></div>\n";
  const posted = await fetch(`${base}/__demo/body`, {
    method: "POST",
    headers: {"content-type": "text/html; charset=utf-8"},
    body,
  });
  assert.equal(posted.status, 200);
  const answer = await posted.json();
  assert.equal(answer.ok, true);
  assert.equal(answer.reload, true);
  assert.equal(fs.readFileSync(path.join(view, "body.html"), "utf8"), body);
  assert.equal(saved.length, 1);

  const wrongType = await fetch(`${base}/__demo/body`, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: "{}",
  });
  assert.equal(wrongType.status, 415);

  const empty = await fetch(`${base}/__demo/body`, {
    method: "POST",
    headers: {"content-type": "text/html"},
    body: "   ",
  });
  assert.equal(empty.status, 400);

  /* A GET is not the write route; it is Studio's business (and the upstream says 404). */
  const read = await fetch(`${base}/__demo/body`);
  assert.equal(read.status, 404);
});
