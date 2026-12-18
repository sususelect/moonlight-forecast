// 인터넷 정적판 만들기 — node build-static.mjs → dist/ (Vercel 등에 그대로 올림, 서버·로그인 없음)
// data/forecast.json·actuals.json 이 있으면 실제 값, 없으면 예시 값을 bundle.json 에 넣는다.
// 인증키·원본 응답(data/raw)·state.json 은 넣지 않는다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, "data");
const OUT = path.resolve(process.argv[2] || path.join(ROOT, "dist"));
const read = (f) => (fs.existsSync(path.join(DATA, f)) ? JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8")) : null);

export function makeBundle() {
  const real = read("forecast.json");
  const forecast = real || read("sample-forecast.json");
  const actuals = real ? read("actuals.json") || {} : read("sample-actuals.json") || {};
  const baseline = read("baseline.json");
  const preview = real ? read("preview.json") : read("sample-preview.json");
  return {
    builtAt: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }),
    cfg: JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8")),
    forecast, actuals, preview, seed: read("seed-stores.json"),
    baseline: baseline ? { madeFrom: baseline.madeFrom } : null, // 평소 값 표만 안 넣고 설명만(화면 표시용)
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, "lib"), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, "public"))) fs.copyFileSync(path.join(ROOT, "public", f), path.join(OUT, f));
  for (const f of ["core.mjs", "view.mjs"]) fs.copyFileSync(path.join(ROOT, "lib", f), path.join(OUT, "lib", f));
  const b = makeBundle();
  fs.writeFileSync(path.join(OUT, "bundle.json"), JSON.stringify(b));
  fs.writeFileSync(path.join(OUT, "vercel.json"), JSON.stringify({ headers: [{ source: "/(.*)", headers: [{ key: "cache-control", value: "no-cache" }] }] }, null, 2));
  console.log(`정적판: ${OUT} (${b.forecast?.sample ? "예시 데이터" : "실제 데이터 " + b.forecast?.madeAt}) · 만든 시각 ${b.builtAt}`);
}
