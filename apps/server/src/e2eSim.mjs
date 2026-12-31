// e2eSim.mjs <mode> <host> <ip> <port> <dir> <ws package>: Codex websocket stand-in. <dir>/cut cuts the reply, <dir>/back heals.
import http from "node:http"; import fs from "node:fs"; import cp from "node:child_process"; import { createRequire } from "node:module";
const [, , mode, host, ip, port, dir, wsdir] = process.argv; const { WebSocketServer } = createRequire(wsdir + "/package.json")(wsdir);
const t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1), ...a);
const sh = (c) => { const r = cp.spawnSync("bash", ["-c", c], { encoding: "utf8" }); log("sh", c.slice(0, 90), r.status, (r.stderr + r.stdout).trim().slice(0, 200)); };
const flush = "sudo -n dscacheutil -flushcache; sudo -n killall -HUP mDNSResponder";
let state = "up"; const socks = new Set(); const QUOTE = "error trying to connect: tcp connect error: Connection refused (os error 61)";
if (mode === "dns") sh(`echo "${ip} ${host}" | sudo -n tee -a /etc/hosts >/dev/null; ${flush}`);
if (mode === "unreach") sh(`sudo -n ifconfig lo0 alias ${ip}/32`);
const usage = { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 };
const fin = (ev, t) => { const item = { type: "message", id: "m1", role: "assistant", content: [{ type: "output_text", text: t }] }; ev({ type: "response.created", response: { id: "r1" } }); ev({ type: "response.output_item.done", output_index: 0, item }); ev({ type: "response.completed", response: { id: "r1", output: [item], usage } }); };
const GW = { gateway: QUOTE, bare: "Connection refused (os error 61)", bareio: "IO error: Connection refused (os error 61)" };
const failed = (ev) => { ev({ type: "response.created", response: { id: "r1" } }); ev({ type: "response.failed", response: { id: "r1", status: "failed", error: { code: "server_error", message: GW[mode] } } }); };
const DONE = "The harbor bell rang once, and the boats came home.";
const srv = http.createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { if (q.method !== "POST" || !/responses/.test(q.url)) { r.writeHead(404); return r.end("{}"); }
  log("http post", state); if (mode === "s503" && state === "cut") { r.writeHead(503, { "content-type": "text/plain" }); return r.end("Service unavailable"); } if (mode === "quote502" && state === "cut") { r.writeHead(502, { "content-type": "text/plain" }); return r.end(QUOTE); }
  r.writeHead(200, { "content-type": "text/event-stream" }); const ev = (o) => r.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`); if (mode === "flaky" && state === "cut") { ev({ type: "response.created", response: { id: "r1" } }); return setTimeout(() => q.socket.resetAndDestroy(), 400); } if (GW[mode] && /harbor/.test(b)) failed(ev); else fin(ev, DONE); r.end(); }); });
srv.on("connection", (s) => { s.on("error", () => {}); if ((mode === "reset" || mode === "sreset") && state === "cut") { log("reset a connection"); return s.resetAndDestroy(); } socks.add(s); s.on("close", () => socks.delete(s)); });
const wss = new WebSocketServer({ noServer: true });
srv.on("upgrade", (q, s, h) => { if (mode === "s503" && state === "cut") { log("503"); return s.end("HTTP/1.1 503 Service Unavailable\r\ncontent-type: text/plain\r\ncontent-length: 19\r\n\r\nService unavailable"); }
  if (mode === "quote502" && state === "cut") { log("502"); return s.end(`HTTP/1.1 502 Bad Gateway\r\ncontent-type: text/plain\r\ncontent-length: ${QUOTE.length}\r\n\r\n${QUOTE}`); }
  wss.handleUpgrade(q, s, h, (w) => { w.on("error", () => {}); const ev = (o) => w.readyState === 1 && w.send(JSON.stringify(o)); w.on("message", (m) => { const r = JSON.parse(m); log("ws request", r.generate === false ? "warmup" : "turn", state);
    if (r.generate === false) { ev({ type: "response.created", response: { id: "r0" } }); return ev({ type: "response.completed", response: { id: "r0", output: [], usage } }); }
    if (!/harbor/.test(JSON.stringify(r.input ?? ""))) return fin(ev, "Harbor bell"); if (GW[mode]) return setTimeout(() => failed(ev), 300); if (state === "back") return fin(ev, DONE);
    ev({ type: "response.created", response: { id: "r1" } }); ev({ type: "response.output_item.added", output_index: 0, item: { type: "message", id: "m1", role: "assistant", content: [] } });
    if (mode === "flaky" && state === "cut") { log("reset mid reply"); return setTimeout(() => w._socket.resetAndDestroy(), 400); } const say = () => { if (state === "up" && w.readyState === 1) ev({ type: "response.output_text.delta", item_id: "m1", output_index: 0, content_index: 0, delta: "The harbor bell " }); }; say(); const i = setInterval(() => (state === "up" ? say() : clearInterval(i)), 3000); }); }); });
const listen = () => srv.listen(+port, ip, () => log("listening"));
const drop = () => { for (const s of socks) s.resetAndDestroy(); };
listen();
setInterval(() => {
  if (state === "up" && fs.existsSync(dir + "/cut")) { state = "cut"; log("CUT");
    if (["refused", "stopped", "dns", "unreach"].includes(mode)) srv.close(); if (mode === "dns") sh(`sudo -n sed -i '' '/${host}/d' /etc/hosts; ${flush}`);
    drop(); if (mode === "unreach") sh(`sudo -n ifconfig lo0 -alias ${ip}; sudo -n route -n add -host ${ip} 127.0.0.1 -reject`); }
  if (state === "cut" && fs.existsSync(dir + "/back")) { state = "back"; log("BACK");
    if (mode === "dns") sh(`echo "${ip} ${host}" | sudo -n tee -a /etc/hosts >/dev/null; ${flush}`); if (mode === "unreach") sh(`sudo -n route -n delete -host ${ip}; sudo -n ifconfig lo0 alias ${ip}/32`);
    if (["refused", "dns", "unreach"].includes(mode)) listen(); }
}, 50);
