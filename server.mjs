// 달빛예보 시연 서버 — 추가 설치 없음(Node 18+). node server.mjs → http://localhost:4318
// 같은 와이파이의 휴대폰은 http://<노트북 IP>:4318 (켤 때 주소를 찍어 줌)
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeView, seedState, upsertStore, setPledge, setSales } from "./lib/view.mjs";
import { fcstAccuracy } from "./accuracy.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, "data");
const PORT = Number(process.env.PORT) || 4318;
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const STATE = path.join(DATA, "state.json");

function loadState() {
  return readJson(STATE, null) || seedState(readJson(path.join(DATA, "seed-stores.json"), { stores: [] }));
}
let state = loadState();
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2));

function forecast() {
  return readJson(path.join(DATA, "forecast.json"), null) || readJson(path.join(DATA, "sample-forecast.json"), null);
}
function actuals() {
  return readJson(path.join(DATA, "actuals.json"), null) || (forecast()?.sample ? readJson(path.join(DATA, "sample-actuals.json"), {}) : {});
}
function preview() {
  const fc = forecast();
  return readJson(path.join(DATA, "preview.json"), null) || (fc?.sample ? readJson(path.join(DATA, "sample-preview.json"), null) : null);
}
const fcstAcc = (() => { try { return fcstAccuracy(cfg); } catch { return null; } })(); // 켤 때 한 번 계산
const view = () => ({ ...makeView(cfg, forecast(), actuals(), state, readJson(path.join(DATA, "baseline.json"), null), preview()), fcstAcc });

function body(req) {
  return new Promise((ok, bad) => {
    let s = "";
    req.on("data", (c) => { s += c; if (s.length > 1e5) req.destroy(); });
    req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } });
  });
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (code, obj) => { res.writeHead(code, { "content-type": TYPES[".json"], "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
  try {
    if (url.pathname === "/api/state") return send(200, view());
    const ACT = { "/api/store": (b) => upsertStore(state, cfg, b), "/api/pledge": (b) => setPledge(state, b), "/api/sales": (b) => setSales(state, b) };
    if (req.method === "POST" && ACT[url.pathname]) {
      const r = ACT[url.pathname](await body(req));
      if (r.error) return send(r.error === "가게 없음" ? 404 : 400, { error: r.error });
      save();
      const v = view();
      return send(200, url.pathname === "/api/store" ? v.stores.find((x) => x.id === r.id) : v);
    }
    if (req.method === "POST" && url.pathname === "/api/reset") {
      fs.rmSync(STATE, { force: true });
      state = loadState();
      return send(200, view());
    }
    // 정적 파일
    let p = url.pathname === "/" ? "/index.html" : url.pathname;
    const base = p.startsWith("/lib/") ? ROOT : path.join(ROOT, "public");
    const file = path.normalize(path.join(base, decodeURIComponent(p)));
    if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("없음"); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    send(500, { error: e.message });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
  console.log(`달빛예보 시연: http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  휴대폰(같은 와이파이): http://${ip}:${PORT}`);
  if (forecast()?.sample) console.log("  지금은 예시 데이터 — 실제 예보는 node collect.mjs forecast");
});
