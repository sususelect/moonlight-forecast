// 달빛예보 12-19 04:00 마지막 배포 — 한 번에 돈다.
//   node final-deploy.mjs          연습(기본): 기록 읽기 → 정적판 → 시험 → 올리기 준비 확인(안 올림) → 연습 영상
//   node final-deploy.mjs --go     실제: 위와 같고 Vercel 운영 주소에 직접 올린 뒤 영상(영상 폴더 mp4 덮어씀)
//   --force       (--go 때) 밤 21~23시 실제 기록이 비어도 올림
//   --skip-video  영상 건너뜀
// Vercel 토큰: 환경변수 VERCEL_TOKEN 또는 %USERPROFILE%\.vercel_token 파일(저장소 밖). 화면에 찍지 않음.
// 12-19 07:00(한국 시각) 뒤에는 --go 를 거부함(대회 규칙: 07:00 뒤 배포본 고치면 실격).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, "dist");
const LOG = path.join(ROOT, "final-run.log");
const VIDEO_SCRIPT = path.resolve(ROOT, "../../docs/공모전/서울야간경제_본선/영상/make_video.mjs");
const VIDEO_REAL = path.resolve(ROOT, "../../docs/공모전/서울야간경제_본선/영상/달빛예보_데모.mp4");
const VIDEO_PRACTICE = path.join(ROOT, "out", "달빛예보_데모.연습.mp4"); // 연습 영상은 앱 폴더 out/ (git 제외)
const VERCEL = { teamId: "team_o4ulLULSo2bnWdl0kbQfHktl", projectId: "prj_2MhaIC3sCeCw4k30KVACJ2inPmgq", name: "moonlight-forecast", site: "https://moonlight-forecast.vercel.app" };
const DEADLINE = "2026-12-19 07:00"; // 한국 시각

const args = new Set(process.argv.slice(2));
const GO = args.has("--go"), FORCE = args.has("--force"), SKIP_VIDEO = args.has("--skip-video");
const kst = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(0, 16);
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));

const results = [];
function log(line) {
  console.log(line);
  fs.appendFileSync(LOG, line + "\n");
}
function step(name, status, note = "") {
  results.push({ name, status, note });
  log(`[${kst()}] ${status === "ok" ? "통과" : status === "warn" ? "주의" : status === "skip" ? "건너뜀" : "실패"} · ${name}${note ? " — " + note : ""}`);
  if (status === "fail") throw new Stop();
}
function finish(code) {
  log(`\n== 결과 (${GO ? "실제 배포" : "연습"}, ${kst()}) ==`);
  for (const r of results) log(`- ${r.status.padEnd(4)} ${r.name}${r.note ? " — " + r.note : ""}`);
  log(code ? "멈춤: 위 실패 줄을 고친 뒤 다시 돌리세요." : GO ? "끝. 07:00 뒤엔 손대지 않음." : "연습 끝(올리지 않음).");
  // process.exit 를 부르면 Windows 에서 fetch 연결이 닫히는 중에 Node 가 'Assertion failed … async.c' 를 찍음 → 종료 코드만 정하고 저절로 끝나게
  process.exitCode = code;
}
function run(label, file, argv, opts = {}) {
  const r = spawnSync(process.execPath, [file, ...argv], { cwd: opts.cwd || ROOT, encoding: "utf8", timeout: opts.timeout || 10 * 60 * 1000 });
  const out = (r.stdout || "") + (r.stderr || "");
  fs.appendFileSync(LOG, `--- ${label} 출력 ---\n${out}\n`);
  return { ok: r.status === 0, out };
}
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
function token() {
  if (process.env.VERCEL_TOKEN) return process.env.VERCEL_TOKEN.trim();
  const f = path.join(os.homedir(), ".vercel_token");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : null;
}
function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [{ file: path.relative(base, p).split(path.sep).join("/"), abs: p }];
  });
}
async function api(method, url, tok, body, headers = {}) {
  const sep = url.includes("?") ? "&" : "?";
  const res = await fetch(`https://api.vercel.com${url}${sep}teamId=${VERCEL.teamId}`, {
    method, body, headers: { authorization: `Bearer ${tok}`, ...headers },
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${url.split("?")[0]} → ${res.status} ${json?.error?.message || text.slice(0, 200)}`);
  return json;
}

class Stop extends Error {}
async function main() {
log(`\n===== 달빛예보 마지막 배포 ${GO ? "실제" : "연습"} 시작 ${kst()} (밤 ${cfg.night}) =====`);

// 0. 시각 확인
if (GO && kst() >= DEADLINE) step("시각 확인", "fail", `지금 ${kst()} — ${DEADLINE} 뒤 배포는 실격이라 거부`);
step("시각 확인", "ok", GO ? `지금 ${kst()}, 마감 ${DEADLINE}` : "연습이라 시각 제한 없음");

// 1. 기록 → 세 파일
{
  const r = run("from-log", "collect.mjs", ["from-log"]);
  if (!r.ok) step("기록 읽기(from-log)", "fail", r.out.trim().split("\n").pop());
  if (/기록 없음/.test(r.out)) step("기록 읽기(from-log)", "fail", "수집 기록 폴더(~/seoul_citydata)에서 전날·당일 15시 기록을 못 찾음 — 수집 예약이 멈췄는지 확인");
  step("기록 읽기(from-log)", "ok", r.out.trim().split("\n").filter((l) => /전날|당일|실제/.test(l)).join(" / "));
}

// 1-2. 공휴일(특일 정보 API) — 키가 없거나 실패해도 멈추지 않고 지금 파일로 감
{
  const h = run("holidays", "holidays_fetch.mjs", []);
  step("공휴일 받기(특일 정보 API)", h.ok ? "ok" : "warn", h.out.trim().split("\n").pop() || "-");
}

// 2. 정적판
{
  const r = run("build-static", "build-static.mjs", []);
  if (!r.ok) step("정적판 만들기(build-static)", "fail", r.out.trim().split("\n").pop());
  step("정적판 만들기(build-static)", "ok", r.out.trim().split("\n").pop());
}

// 3. 시험 — 코드 시험 + 정적판 내용 검사
{
  const r = run("node --test", "--test", ["test.mjs", "e2e.mjs"]);
  const pass = r.out.match(/(?:#|ℹ) pass (\d+)/)?.[1], fail = r.out.match(/(?:#|ℹ) fail (\d+)/)?.[1];
  if (!r.ok) step("코드 시험", "fail", `통과 ${pass} · 실패 ${fail} (자세한 건 final-run.log)`);
  step("코드 시험", "ok", `${pass}개 통과`);
}
{
  const b = readJson(path.join(DIST, "bundle.json"));
  const prevDay = new Date(Date.parse(cfg.night) - 864e5).toISOString().slice(0, 10);
  if (!b.forecast || b.forecast.sample) step("정적판: 실제 데이터", "fail", "bundle 에 예시 데이터가 들어감 (당일 15시 기록 없음)");
  if (!String(b.forecast.madeAt).startsWith(cfg.night)) step("정적판: 실제 데이터", "fail", `당일 재확인 시각 ${b.forecast.madeAt} ≠ ${cfg.night}`);
  if (!b.preview || !String(b.preview.madeAt).startsWith(prevDay)) step("정적판: 실제 데이터", "fail", `전날 예보 시각 ${b.preview?.madeAt} ≠ ${prevDay}`);
  step("정적판: 실제 데이터", "ok", `전날 예보 ${b.preview.madeAt} · 당일 재확인 ${b.forecast.madeAt}`);

  if (b.fcstAcc) step("정적판: 예측 정확도", "ok", `${b.fcstAcc.from} ~ ${b.fcstAcc.to}, ` + Object.values(b.fcstAcc.areas).map((a) => `${a.label} 1·12시간 앞 ${a.leads[1]?.err}%·${a.leads[12]?.err}%`).join(" / "));
  else step("정적판: 예측 정확도", "warn", "수집 기록이 없어 정확도 표가 빠짐");
  const night = [21, 22, 23];
  const missing = [];
  for (const a of cfg.areas) {
    const hrs = b.actuals?.[a.id]?.hours || {};
    for (const h of night) if (hrs[h]?.index == null) missing.push(`${a.label} ${h}시`);
  }
  // 12-18 17시 지시로 새벽 3시까지(config.hours 24~26 = 다음 날 0~2시) — 이 칸은 비어도 멈추지 않고 주의만
  const late = (cfg.hours || []).filter((h) => h >= 24);
  const lateMissing = [];
  for (const a of cfg.areas) for (const h of late) if (b.actuals?.[a.id]?.hours?.[h]?.index == null) lateMissing.push(`${a.label} ${h - 24}시`);
  if (late.length) step("정적판: 새벽 실제 기록", lateMissing.length ? "warn" : "ok", lateMissing.length ? `빈칸 ${lateMissing.length}칸 (${lateMissing.slice(0, 3).join(", ")}…) — 멈추지는 않음` : `두 상권 ${late.map((h) => h - 24).join("·")}시 모두 있음`);
  if (!missing.length) step("정적판: 밤 실제 기록", "ok", "두 상권 21·22·23시 모두 있음");
  else if (GO && !FORCE) step("정적판: 밤 실제 기록", "fail", `빈칸 ${missing.join(", ")} — 그래도 올리려면 --go --force`);
  else step("정적판: 밤 실제 기록", "warn", `빈칸 ${missing.length}칸 (${missing.slice(0, 3).join(", ")}…)${GO ? " — --force 로 올림" : " — 연습이라 계속, 04:00엔 채워져 있어야 함"}`);

  const files = listFiles(DIST);
  const bad = files.filter((f) => /(^|\/)(state\.json|raw\/|\.env|.*key.*|\.vercel_token)/i.test(f.file) || !/\.(html|js|mjs|css|json|jpg)$/.test(f.file)); // jpg = 12-19 06:1x 첫 화면 사진(hero.jpg)
  if (bad.length) step("정적판: 올리면 안 되는 파일", "fail", bad.map((f) => f.file).join(", "));
  for (const need of ["index.html", "app.js", "bundle.json", "calendar.json", "style.css", "lib/core.mjs", "lib/view.mjs"])
    if (!files.some((f) => f.file === need)) step("정적판: 필요한 파일", "fail", `${need} 없음`);
  step("정적판: 파일 목록", "ok", `${files.length}개 (${files.map((f) => f.file).join(", ")}), 비밀·원본 없음`);
}

// 4. Vercel 직접 올리기 (깃 연결 없음, dist 파일만)
let deployed = false;
{
  const tok = token();
  const files = listFiles(DIST).map((f) => {
    const buf = fs.readFileSync(f.abs);
    return { ...f, buf, sha: crypto.createHash("sha1").update(buf).digest("hex"), size: buf.length };
  });
  if (!tok) {
    step("Vercel 올리기", GO ? "fail" : "warn", "토큰 없음 — VERCEL_TOKEN 환경변수나 %USERPROFILE%\\.vercel_token 파일 필요");
  } else if (!GO) {
    try {
      const p = await api("GET", `/v9/projects/${VERCEL.projectId}`, tok);
      step("Vercel 올리기", "skip", `연습이라 안 올림 · 토큰 확인됨, 프로젝트 ${p.name} 접근 OK, 올릴 파일 ${files.length}개 ${files.reduce((s, f) => s + f.size, 0)}바이트`);
    } catch (e) {
      step("Vercel 올리기", "warn", `토큰 확인 실패: ${e.message}`);
    }
  } else {
    try {
      if (kst() >= DEADLINE) throw new Error(`${DEADLINE} 지남 — 올리지 않음`);
      for (const f of files)
        await api("POST", "/v2/files", tok, f.buf, { "content-type": "application/octet-stream", "x-vercel-digest": f.sha, "content-length": String(f.size) });
      const d = await api("POST", "/v13/deployments?skipAutoDetectionConfirmation=1", tok, JSON.stringify({
        name: VERCEL.name, project: VERCEL.projectId, target: "production",
        files: files.map((f) => ({ file: f.file, sha: f.sha, size: f.size })),
        projectSettings: { framework: null, buildCommand: null, installCommand: null, outputDirectory: null },
        meta: { note: "12-19 04:00 final (final-deploy.mjs)" },
      }), { "content-type": "application/json" });
      log(`  배포 ${d.id} 만듦, 준비 기다림…`);
      let state = d.readyState;
      for (let i = 0; i < 60 && !["READY", "ERROR", "CANCELED"].includes(state); i++) {
        await new Promise((r) => setTimeout(r, 3000));
        state = (await api("GET", `/v13/deployments/${d.id}`, tok)).readyState;
      }
      if (state !== "READY") throw new Error(`배포 상태 ${state}`);
      // 운영 주소가 새 판을 주는지: bundle.json 만든 시각 대조
      const local = readJson(path.join(DIST, "bundle.json")).builtAt;
      let live = null;
      for (let i = 0; i < 20; i++) {
        try { live = (await (await fetch(`${VERCEL.site}/bundle.json?t=${Date.now()}`, { cache: "no-store" })).json()).builtAt; } catch {}
        if (live === local) break;
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (live !== local) throw new Error(`운영 주소 bundle 시각 ${live} ≠ 로컬 ${local}`);
      deployed = true;
      step("Vercel 올리기", "ok", `${d.id} READY · ${VERCEL.site} 가 새 판(${local}) 보여 줌`);
    } catch (e) {
      step("Vercel 올리기", "fail", e.message);
    }
  }
}

// 5. 데모 영상 (지금 dist 로 녹화)
if (SKIP_VIDEO) step("데모 영상", "skip", "--skip-video");
else {
  const out = GO ? VIDEO_REAL : VIDEO_PRACTICE;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = run("make_video", VIDEO_SCRIPT, [DIST, out], { cwd: path.dirname(VIDEO_SCRIPT), timeout: 5 * 60 * 1000 });
  if (!r.ok || !fs.existsSync(out)) step("데모 영상", deployed ? "warn" : "fail", (r.out.trim().split("\n").pop() || "실패") + (deployed ? " — 배포는 끝났음, 영상만 다시: node make_video.mjs" : ""));
  else step("데모 영상", "ok", `${out} (${(fs.statSync(out).size / 1e6).toFixed(1)}MB)`);
}
}

try {
  await main();
  finish(0);
} catch (e) {
  if (!(e instanceof Stop)) log(`예상 못 한 오류: ${e.message}`);
  finish(1);
}
