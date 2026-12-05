/* tools/demo-server.mjs — the demo's public server: one write route, everything else proxied.
 *
 * Studio owns the notebook, the session and the build. It does not own the demo's one
 * extra idea: "save the body back to the view". So the public port is a small reverse
 * proxy with one route in front:
 *
 *   POST /__demo/body   writes <view>/body.html (atomically), answers {ok, reload}
 *   GET  /__demo/status  what this demo is looking at (path, mode, studio)
 *   *                    proxied to Studio, including the WebSocket upgrade
 *
 * The page is top-level (trusted runtime), so the POST is same-origin. The body is what
 * the page's own serializer produced — the page never writes itself.
 */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";

const MAX_BODY = 4 * 1024 * 1024;

function json(response, status, value) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(value));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("body.html is too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createDemoServer({
  port = 8149,
  studioPort = port + 1,
  view,
  mode = "edit",
  trusted = true,
  onSave = () => {},
  log = console,
} = {}) {
  if (!view) throw new Error("createDemoServer needs the view directory");

  function sameOrigin(request) {
    const origin = request.headers.origin;
    if (!origin) return true; /* a non-browser client: no ambient credentials to borrow */
    try {
      const parsed = new URL(origin);
      const actual = server.address()?.port;
      return ["127.0.0.1", "localhost"].includes(parsed.hostname)
        && Number(parsed.port || 80) === actual;
    } catch {
      return false;
    }
  }

  async function ownRoute(request, response) {
    const url = new URL(request.url, "http://demo.invalid");
    if (url.pathname === "/__demo/status") {
      json(response, 200, {ok: true, view, mode, trusted, studio: `http://127.0.0.1:${studioPort}`});
      return true;
    }
    if (url.pathname === "/__demo/body" && request.method === "POST") {
      if (!sameOrigin(request)) {
        json(response, 403, {ok: false, error: "the save route is same-origin"});
        return true;
      }
      const type = String(request.headers["content-type"] || "");
      if (!/^text\/(html|plain)\b/.test(type)) {
        json(response, 415, {ok: false, error: "expected a text/html body"});
        return true;
      }
      let body;
      try {
        body = await readBody(request);
      } catch (error) {
        json(response, 413, {ok: false, error: error.message});
        return true;
      }
      if (!body.trim()) {
        json(response, 400, {ok: false, error: "the body is empty"});
        return true;
      }
      const target = path.join(view, "body.html");
      const temporary = `${target}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, body);
      fs.renameSync(temporary, target);
      onSave({target, body});
      /* Studio rebuilds the view on the next request. A reload is the honest way to show
         it: what is published is the build, not the file just written. */
      json(response, 200, {
        ok: true,
        reload: true,
        bytes: body.length,
        message: "Saved body.html — reloading the rebuilt view",
      });
      return true;
    }
    return false;
  }

  function proxy(request, response) {
    /* Keep the public Host/Origin. Studio's view runtime keys the client/revision by the
       host it is served under; rewriting them to the private port makes a widget update
       look like a stale client and Studio answers 409. The proxy is transparent. */
    const headers = {...request.headers};
    const upstream = http.request({
      host: "127.0.0.1",
      port: studioPort,
      path: request.url,
      method: request.method,
      headers,
    }, (answer) => {
      response.writeHead(answer.statusCode || 502, answer.headers);
      answer.pipe(response);
    });
    upstream.on("error", (error) => {
      if (!response.headersSent) response.writeHead(502, {"content-type": "text/plain; charset=utf-8"});
      response.end(`demo server proxy: ${error.message}`);
    });
    request.pipe(upstream);
  }

  const server = http.createServer((request, response) => {
    ownRoute(request, response)
      .then((handled) => { if (!handled) proxy(request, response); })
      .catch((error) => json(response, 500, {ok: false, error: error.message}));
  });

  /* Studio's session uses a WebSocket. A plain HTTP proxy would leave every host
     "unavailable", which is the one failure that looks like a bug in this repository. */
  server.on("upgrade", (request, socket, head) => {
    const upstream = net.connect(studioPort, "127.0.0.1", () => {
      const headers = {...request.headers};
      const lines = [`${request.method} ${request.url} HTTP/1.1`];
      for (const [name, value] of Object.entries(headers)) {
        if (Array.isArray(value)) for (const item of value) lines.push(`${name}: ${item}`);
        else if (value != null) lines.push(`${name}: ${value}`);
      }
      upstream.write(lines.join("\r\n") + "\r\n\r\n");
      if (head?.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });

  return {
    server,
    listen: () => new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      server.once("error", onError);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", onError);
        const address = server.address();
        if (log) log.log?.(`demo server: listening on http://127.0.0.1:${address.port}`);
        resolve(address);
      });
    }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
