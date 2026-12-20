// One address for the whole demo: /api/v1 (HTTP and WebSocket) goes to the backend, everything else to the portal.
// Same origin means the faculty session cookie works without any cross-site settings.
import http from "node:http";
import net from "node:net";

const PORT = Number(process.env.PROXY_PORT ?? 5190);
const WEB = { host: "127.0.0.1", port: Number(process.env.WEB_PORT ?? 5191) };
const API = { host: "127.0.0.1", port: Number(process.env.API_PORT ?? 8010) };
const target = (url) => (url.startsWith("/api/v1/") || url === "/api/v1" ? API : WEB);

const server = http.createServer((req, res) => {
  const t = target(req.url ?? "/");
  const upstream = http.request({ ...t, method: req.method, path: req.url, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  upstream.on("error", () => { res.writeHead(502); res.end("Upstream is not running"); });
  req.pipe(upstream);
});

server.on("upgrade", (req, socket, head) => {
  const t = target(req.url ?? "/");
  const up = net.connect(t.port, t.host, () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n");
    if (head?.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
});

server.listen(PORT, "127.0.0.1", () => console.log(`demo proxy on ${PORT}`));
