// node --test e2e.mjs — 시연 서버를 띄워 가게 넣기 → 본전선 → 약속 성립 → 매출 → 처음으로 를 한 바퀴 돈다
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4399;

function call(p, data) {
  return new Promise((ok, bad) => {
    const body = data ? JSON.stringify(data) : null;
    const req = http.request({ host: "127.0.0.1", port: PORT, path: p, method: body ? "POST" : "GET", headers: body ? { "content-type": "application/json" } : {} }, (res) => {
      let s = ""; res.on("data", (c) => (s += c)); res.on("end", () => { let j = s; try { j = JSON.parse(s); } catch {} ok({ status: res.statusCode, body: j }); });
    });
    req.on("error", bad); if (body) req.write(body); req.end();
  });
}

test("시연 한 바퀴", async (t) => {
  const stateFile = path.join(ROOT, "data", "state.json");
  const backup = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
  fs.rmSync(stateFile, { force: true });
  const srv = spawn(process.execPath, ["server.mjs"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) } });
  t.after(() => { srv.kill(); fs.rmSync(stateFile, { force: true }); if (backup) fs.writeFileSync(stateFile, backup); });
  await new Promise((r) => srv.stdout.once("data", r));

  let v = (await call("/api/state")).body;
  const cafe = () => v.areas.find((a) => a.id === "POI068");
  assert.equal(v.stores.length, 11);
  assert.equal(cafe().pledge.count, 4);
  assert.equal(cafe().pledge.formed, false);

  const bad = await call("/api/store", { name: "", area: "POI068" });
  assert.equal(bad.status, 400);

  const s = (await call("/api/store", { name: "심사위원 가게", area: "POI068", kind: "식당", lastHourSales: 120000, costRate: 35, hourCost: 26000, usualClose: 21 })).body;
  assert.ok(s.id);
  assert.equal(s.be.recommend, true);
  assert.ok(s.be.until >= 22);

  v = (await call("/api/pledge", { id: s.id, pledged: true, until: s.be.until })).body;
  assert.equal(cafe().pledge.count, 5);
  assert.equal(cafe().pledge.formed, true);

  v = (await call("/api/sales", { id: s.id, sales: 300000 })).body;
  assert.equal(v.stores.find((x) => x.id === s.id).salesAfter, 300000);
  // 실제 데이터인데 채점하는 밤 기록(21시 이후)이 아직 없으면(12-18 15시~21시 사이) 판정할 칸이 0이 맞음 — 18~20시 기록만 있어도 0
  const actualsFile = path.join(ROOT, "data", "actuals.json");
  const realNoNight = fs.existsSync(path.join(ROOT, "data", "forecast.json")) && !Object.values(fs.existsSync(actualsFile) ? JSON.parse(fs.readFileSync(actualsFile, "utf8")) : {}).some((a) => Object.keys(a.hours || {}).some((h) => Number(h) >= 21));
  if (realNoNight) assert.equal(cafe().report.judged, 0);
  else assert.ok(cafe().report.judged > 0);
  assert.ok(cafe().preview, "전날 예보(예시)가 화면 자료에 들어감");

  for (const p of ["/", "/app.js", "/style.css", "/lib/core.mjs"]) assert.equal((await call(p)).status, 200, p);
  assert.equal((await call("/../server.mjs")).status, 404);
  assert.equal((await call("/%2e%2e/config.json")).status, 404);

  v = (await call("/api/reset", {})).body;
  assert.equal(v.stores.length, 11);
  assert.equal(cafe().pledge.formed, false);
});
