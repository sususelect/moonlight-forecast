// 달빛예보 수집기 — 서울 실시간 도시데이터로 오늘 밤 예보와 실제 기록을 만든다(추가 설치 없음, Node 18+)
//   node collect.mjs forecast          15시에 한 번: 예보 → data/forecast.json
//   node collect.mjs actual            지금 인구 한 번 기록 → data/actuals.json
//   node collect.mjs actual --loop     18시~24시 30분까지 10분마다 기록(본선 밤에 켜 둠)
//   node collect.mjs fixture <파일>     인터넷 없이 저장해 둔 응답으로 시험(예: data/raw/…json)
//   node collect.mjs preview           전날 15시에 한 번: 내일 밤 예보 → data/preview.json
//   node collect.mjs from-log [폴더]    10분 수집기 기록(기본 ~/seoul_citydata/*.jsonl)으로 세 파일을 한 번에 만듦
//                                      전날 15시 기록 → preview.json, 당일 15시 기록 → forecast.json, 당일 18~23시 기록 → actuals.json
// 인증키: 환경변수 SEOUL_KEY 또는 사용자 폴더 .seoul_opendata_key (저장소·이 폴더에 넣지 않음)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mid, guestIndex, adjust, previewIndex, nightKey } from "./lib/core.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, "data");
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));

function key() {
  if (process.env.SEOUL_KEY) return process.env.SEOUL_KEY.trim();
  const f = path.join(os.homedir(), ".seoul_opendata_key");
  if (fs.existsSync(f)) return fs.readFileSync(f, "utf8").trim();
  throw new Error("인증키 없음: SEOUL_KEY 환경변수나 사용자 폴더의 .seoul_opendata_key 파일에 키를 넣으세요");
}

const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : d);
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(" ", "T");

async function fetchCity(areaName) {
  const url = `http://openapi.seoul.go.kr:8088/${encodeURIComponent(key())}/json/citydata/1/5/${encodeURIComponent(areaName)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${areaName}: HTTP ${res.status}`);
  const body = await res.json();
  const raw = path.join(DATA, "raw", `${stamp().replace(/[:]/g, "")}_${areaName}.json`);
  writeJson(raw, body);
  return body;
}

// 응답 구조가 조금 달라도 읽히게(대문자 칸 이름, 배열·객체 둘 다)
export function parseCity(body) {
  const c = body.CITYDATA || body["SeoulRtd.citydata"]?.[0] || body;
  const one = (v) => (Array.isArray(v) ? v[0] : v) || {};
  const live = one(c.LIVE_PPLTN_STTS);
  const now = mid(live.AREA_PPLTN_MIN, live.AREA_PPLTN_MAX);
  const fc = {};
  for (const f of [].concat(live.FCST_PPLTN || [])) {
    const t = String(f.FCST_TIME || "");
    const m = t.match(/(\d{4}-\d{2}-\d{2})[ T](\d{2})/);
    if (m) fc[`${m[1]} ${m[2]}`] = mid(f.FCST_PPLTN_MIN, f.FCST_PPLTN_MAX);
  }
  const weather = one(c.WEATHER_STTS);
  const rain = {};
  for (const w of [].concat(weather.FCST24HOURS || [])) {
    const m = String(w.FCST_DT || "").match(/^(\d{8})(\d{2})/);
    if (m) rain[`${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6)} ${m[2]}`] = Number(w.RAIN_CHANCE) || 0;
  }
  const events = [].concat(c.EVENT_STTS || []).filter(Boolean).map((e) => ({
    name: e.EVENT_NM, period: e.EVENT_PERIOD, place: e.EVENT_PLACE, url: e.URL,
  }));
  return { at: live.PPLTN_TIME || null, congest: live.AREA_CONGEST_LVL || null, now, fc, rain, events };
}

function eventsTonight(events, night) {
  return events.filter((e) => {
    const m = String(e.period || "").match(/(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] <= night && night <= m[2] : true;
  }).length;
}

// 자정(0시) 보정 [사장님 말 12-18 "12시 예측이 높게 내는 건 잘못된 거잖아 … 수정해"]
// 12-16·17 밤 실측: 서울시 12시간 예측은 0시를 23시의 -13%로 내는데 실제 기록은 -37%(성수) → 0시 칸만 '평소보다 많다'(170)로 튐.
// 1시 이후 예측은 실제와 맞으므로, 0시 칸은 23시·1시 칸의 중간값으로 둔다(E). 원래 값은 apiPop·apiIndex에 남겨 성적표에서 대조.
export function midnightFix(hours) {
  const a = hours[23], m = hours[24], b = hours[25];
  if (!a || !m || !b || a.rawIndex == null || b.rawIndex == null || m.rawIndex == null) return hours;
  const mid = (x, y) => (x == null || y == null ? null : Math.round((x + y) / 2));
  const rawIndex = mid(a.rawIndex, b.rawIndex);
  hours[24] = {
    ...m,
    apiPop: m.pop, apiIndex: m.rawIndex,
    pop: mid(a.pop, b.pop) ?? m.pop,
    rawIndex,
    index: adjust(rawIndex, { eventsEndingNear: 0, rainChance: m.rain ?? 0 }),
    corrected: "midnight",
  };
  return hours;
}

export function buildForecast(parsedByArea, baseline, conf = cfg) {
  const out = { night: conf.night, madeAt: stamp(), sample: false, source: "서울시 실시간 도시데이터(12시간 인구 예측·날씨·행사) · 기준값: 서울 생활인구", areas: {} };
  for (const a of conf.areas) {
    const p = parsedByArea[a.id];
    if (!p) continue;
    const base = baseline?.[a.id] || {};
    const evN = eventsTonight(p.events, conf.night);
    const hours = {};
    for (const h of conf.hours) {
      const k = nightKey(conf.night, h); // 자정 넘은 24~26시는 다음 날 0~2시 자료
      const raw = guestIndex(p.fc[k], p.now, base[h], base[conf.nowHour]);
      hours[h] = {
        pop: p.fc[k] ?? null,
        rain: p.rain[k] ?? 0,
        index: adjust(raw, { eventsEndingNear: h >= 21 && h <= 22 ? evN : 0, rainChance: p.rain[k] ?? 0 }),
        rawIndex: raw,
      };
    }
    midnightFix(hours);
    out.areas[a.id] = { label: a.label, nowPop: p.now, nowAt: p.at, congest: p.congest, events: p.events, eventsTonight: evN, hours };
  }
  return out;
}

export function addActual(actuals, forecast, parsedByArea, baseline, hour, conf = cfg) {
  const next = structuredClone(actuals || {});
  for (const a of conf.areas) {
    const p = parsedByArea[a.id];
    if (!p || p.now == null) continue;
    const base = baseline?.[a.id] || {};
    const nowPop = forecast?.areas?.[a.id]?.nowPop;
    const rec = (next[a.id] ||= { samples: [], hours: {} });
    rec.samples.push({ at: p.at || stamp(), pop: p.now, congest: p.congest });
    const sameHour = rec.samples.filter((s) => Number(String(s.at).slice(11, 13)) === hour % 24).map((s) => s.pop);
    const avg = sameHour.reduce((x, y) => x + y, 0) / sameHour.length;
    rec.hours[hour] = { pop: Math.round(avg), index: guestIndex(avg, nowPop, base[hour], base[conf.nowHour]) };
  }
  return next;
}

const pad = (h) => String(h).padStart(2, "0");
// 자료 시각 → 밤 시각: 그날 18~23시 = 18~23, 다음 날 0~2시 = 24~26, 그 밖은 null
export function nightHourOf(t, night) {
  const day = String(t).slice(0, 10), h = Number(String(t).slice(11, 13));
  if (day === night) return h;
  const n = new Date(night + "T12:00:00Z"); n.setUTCDate(n.getUTCDate() + 1);
  return day === n.toISOString().slice(0, 10) && h < 3 ? h + 24 : null;
}
function dayBefore(night) {
  const d = new Date(night + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// 전날 15시 내일 밤 예보(본선기획안 4-2 1단계): 서울시 12시간 예측은 내일 밤까지 닿지 않으므로
// 평소 같은 요일·시간대(=100)에 전날 알 수 있는 행사·강수만 보정. 강수 확률이 내일 밤까지 없으면 보정 안 함(rain: null)
export function buildPreview(parsedByArea, conf = cfg) {
  const out = { night: conf.night, kind: "preview", madeAt: stamp(), sample: false,
                source: "평소 같은 요일·시간대(=100) + 서울시 실시간 도시데이터의 행사·강수 예보 보정", areas: {} };
  for (const a of conf.areas) {
    const p = parsedByArea[a.id];
    if (!p) continue;
    const evN = eventsTonight(p.events, conf.night);
    const hours = {};
    for (const h of conf.hours) {
      const rain = p.rain[nightKey(conf.night, h)] ?? null;
      hours[h] = { rain, index: previewIndex({ eventsEndingNear: h >= 21 && h <= 22 ? evN : 0, rainChance: rain }) };
    }
    out.areas[a.id] = { label: a.label, events: p.events, eventsTonight: evN, rainKnown: Object.values(hours).some((x) => x.rain != null), hours };
  }
  return out;
}

// 10분 수집기(hq/tools/seoul_citydata_collect.py) jsonl 한 줄 → citydata 응답 모양(parseCity 가 그대로 읽게)
export function rowToCity(row) {
  return { CITYDATA: { LIVE_PPLTN_STTS: [{ AREA_PPLTN_MIN: row.ppl_min, AREA_PPLTN_MAX: row.ppl_max, PPLTN_TIME: row.time, FCST_PPLTN: row.fcst || [] }],
                       WEATHER_STTS: row.weather || [], EVENT_STTS: row.event || [] } };
}
const toMin = (s) => {
  const m = String(s || "").match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : null;
};
function nearest(rows, target, within = 90) {
  const t = toMin(target);
  let best = null;
  for (const r of rows) {
    const m = toMin(r.time);
    if (m == null) continue;
    const d = Math.abs(m - t);
    if (d <= within && (!best || d < best.d)) best = { r, d };
  }
  return best?.r || null;
}

// rowsByArea: { 장소id: [jsonl 줄…] } → { preview, forecast, actuals } (없는 것은 null·{})
export function fromLog(rowsByArea, baseline, conf = cfg) {
  const pv = {}, rc = {};
  let pvAt = null, rcAt = null;
  for (const a of conf.areas) {
    const rows = rowsByArea[a.id] || [];
    const r1 = nearest(rows, `${dayBefore(conf.night)} ${pad(conf.nowHour)}:00`);
    if (r1) { pv[a.id] = parseCity(rowToCity(r1)); pvAt ||= r1.time; }
    const r2 = nearest(rows, `${conf.night} ${pad(conf.nowHour)}:00`);
    if (r2) { rc[a.id] = parseCity(rowToCity(r2)); rcAt ||= r2.time; }
  }
  const preview = Object.keys(pv).length ? { ...buildPreview(pv, conf), madeAt: pvAt } : null;
  const forecast = Object.keys(rc).length ? { ...buildForecast(rc, baseline, conf), madeAt: rcAt } : null;
  let actuals = {};
  if (forecast) {
    for (const a of conf.areas) {
      const seen = new Set();
      for (const r of rowsByArea[a.id] || []) {
        const t = String(r.time || "");
        const h = nightHourOf(t, conf.night);
        if (h == null || !conf.hours.includes(h) || seen.has(t)) continue; // 같은 자료 시각은 한 번만
        seen.add(t);
        actuals = addActual(actuals, forecast, { [a.id]: parseCity(rowToCity(r)) }, baseline, h, { ...conf, areas: [a] });
      }
    }
  }
  return { preview, forecast, actuals };
}

function readLog(dir, conf = cfg) {
  const next = new Date(conf.night + "T12:00:00Z"); next.setUTCDate(next.getUTCDate() + 1);
  const months = [...new Set([dayBefore(conf.night), conf.night, next.toISOString().slice(0, 10)].map((d) => d.slice(0, 7)))];
  const out = {};
  for (const a of conf.areas) {
    out[a.id] = months.flatMap((m) => {
      const f = path.join(dir, `${m}_${a.name}.jsonl`);
      if (!fs.existsSync(f)) return [];
      return fs.readFileSync(f, "utf8").split(/\r?\n/).filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    });
  }
  return out;
}

async function collectAll(fixture) {
  const parsed = {};
  for (const a of cfg.areas) {
    const body = fixture ? readJson(fixture, {}) : await fetchCity(a.name);
    parsed[a.id] = parseCity(body);
  }
  return parsed;
}

async function main() {
  const [mode, arg] = process.argv.slice(2);
  const baseline = readJson(path.join(DATA, "baseline.json"), null);
  if (!baseline) console.warn("주의: data/baseline.json 없음 → 지수 빈칸. node baseline.mjs <생활인구 csv…> 로 먼저 만드세요");
  if (mode === "forecast" || mode === "fixture") {
    const parsed = await collectAll(mode === "fixture" ? arg : null);
    const fc = buildForecast(parsed, baseline);
    writeJson(path.join(DATA, "forecast.json"), fc);
    console.log("예보 저장:", path.join(DATA, "forecast.json"));
    for (const [id, a] of Object.entries(fc.areas)) console.log(id, a.label, Object.entries(a.hours).map(([h, v]) => `${h}시 ${v.index ?? "-"}`).join(" · "));
    return;
  }
  if (mode === "preview") {
    const pv = buildPreview(await collectAll(null));
    writeJson(path.join(DATA, "preview.json"), pv);
    console.log("내일 밤 예보 저장:", path.join(DATA, "preview.json"));
    for (const [id, a] of Object.entries(pv.areas)) console.log(id, a.label, Object.entries(a.hours).map(([h, v]) => `${h}시 ${v.index}`).join(" · "), a.rainKnown ? "" : "(내일 밤 강수 정보 없음 → 보정 안 함)");
    return;
  }
  if (mode === "from-log") {
    const dir = arg || path.join(os.homedir(), "seoul_citydata");
    const r = fromLog(readLog(dir), baseline);
    if (r.preview) writeJson(path.join(DATA, "preview.json"), r.preview);
    if (r.forecast) writeJson(path.join(DATA, "forecast.json"), r.forecast);
    if (r.forecast) writeJson(path.join(DATA, "actuals.json"), r.actuals);
    console.log(`기록 폴더 ${dir}`);
    console.log("전날 예보:", r.preview ? `${r.preview.madeAt} 기록 → preview.json` : "전날 15시 앞뒤 90분 기록 없음");
    console.log("당일 재확인:", r.forecast ? `${r.forecast.madeAt} 기록 → forecast.json` : "당일 15시 앞뒤 90분 기록 없음");
    for (const [id, a] of Object.entries(r.actuals)) console.log("실제", id, Object.entries(a.hours).map(([h, v]) => `${h}시 ${v.index ?? "-"}`).join(" · "), `(${a.samples.length}건)`);
    return;
  }
  if (mode === "actual") {
    const once = async () => {
      const forecast = readJson(path.join(DATA, "forecast.json"), null);
      const parsed = await collectAll(null);
      const h0 = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", hour12: false }));
      const hour = h0 < 3 ? h0 + 24 : h0; // 새벽 0~2시 = 24~26
      const f = path.join(DATA, "actuals.json");
      writeJson(f, addActual(readJson(f, {}), forecast, parsed, baseline, hour));
      console.log(stamp(), "실제 기록", hour + "시");
    };
    if (arg !== "--loop") return once();
    for (;;) {
      const h = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", hour12: false }));
      if (h >= 3 && h < 17) { console.log("기록 시간(18시~새벽 3시) 끝"); return; }
      try { await once(); } catch (e) { console.error("기록 실패(다음 판 계속):", e.message); }
      await new Promise((r) => setTimeout(r, 10 * 60 * 1000));
    }
  }
  console.log("쓰는 법: node collect.mjs preview | forecast | actual [--loop] | from-log [폴더] | fixture <저장한 응답 json>");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("실패:", e.message); process.exit(1); });
}
