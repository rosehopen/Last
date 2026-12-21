import http from "node:http";
import net from "node:net";
import { WebSocketServer, createWebSocketStream } from "ws";

// Relais déjà configuré pour le VPS CONTROLS. La variable VPS_HOST reste prioritaire pour les tests ou un déménagement.
// Ne publiez jamais cette adresse dans une page HTML ou dans le code d'une application cliente.
const VPS_HOST = (process.env.VPS_HOST || "77.216.215.223").trim();
const VLESS_PORT = Number(process.env.VLESS_PORT || "8081");
const PORT = Number(process.env.PORT || "3000");

if (!VPS_HOST || VPS_HOST === "REMPLACER_PAR_IP_DU_VPS" || /[\s/]/.test(VPS_HOST)) {
  throw new Error("Réglez VPS_HOST avec l'adresse du VPS CONTROLS.");
}
for (const [name, value] of [["VLESS_PORT", VLESS_PORT], ["PORT", PORT]]) {
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${name} doit être un port TCP valide.`);
  }
}

const server = http.createServer((req, res) => {
  let pathname = "/";
  try {
    pathname = new URL(req.url || "/", "http://localhost").pathname;
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }

  // Aucun tableau de bord, aucune configuration et aucune adresse du VPS ne sont exposés.
  if (pathname === "/" || pathname === "/healthz") {
    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end("OK");
    return;
  }
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not Found");
});

const wss = new WebSocketServer({
  noServer: true,
  perMessageDeflate: false,
  maxPayload: 16 * 1024 * 1024,
});

server.on("upgrade", (req, socket, head) => {
  socket.setNoDelay(true);
  socket.on("error", () => socket.destroy());

  let pathname = "";
  try {
    pathname = new URL(req.url || "/", "http://localhost").pathname;
  } catch {
    // La réponse 400 ci-dessous est volontairement identique pour toute mauvaise route.
  }
  if (pathname !== "/vless") {
    socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    const duplex = createWebSocketStream(ws, { highWaterMark: 524288 });
    const upstream = net.connect({ host: VPS_HOST, port: VLESS_PORT });
    let closed = false;

    const closeAll = () => {
      if (closed) return;
      closed = true;
      duplex.destroy();
      upstream.destroy();
      ws.terminate();
    };

    upstream.setNoDelay(true);
    upstream.setKeepAlive(true, 60000);
    upstream.setTimeout(15000);
    upstream.once("connect", () => upstream.setTimeout(0));
    upstream.on("timeout", closeAll);
    upstream.on("error", closeAll);
    upstream.on("close", closeAll);
    duplex.on("error", closeAll);
    duplex.on("close", closeAll);

    duplex.pipe(upstream);
    upstream.pipe(duplex);
  });
});

server.on("clientError", (_error, socket) => {
  socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
});

server.listen(PORT, "0.0.0.0", () => {
  // Ne jamais journaliser l'adresse du VPS, les UUID ou le contenu du trafic.
  console.log(`Relay listening on port ${server.address().port}`);
});
