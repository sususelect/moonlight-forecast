// 평소 기준값 만들기 — 서울 생활인구(행정동) → data/baseline.json
//   node baseline.mjs LOCAL_PEOPLE_DONG_202611.csv
//     config.json 의 baseMonth(기본 "202611")가 있으면 그 달의 같은 요일(금) 전부 × 시간대 평균(결정 12-16: '26.11. 월별 파일)
//     baseMonth 를 지우면 예전처럼 최근 8주 평균
//   node baseline.mjs --raw <baseline_raw.json>   예비: 12-15 API로 받아 둔 6~7월 8주(여름 모양) — 11월 파일을 못 받았을 때만
// 칸 이름(기준일ID·시간대구분·행정동코드·총생활인구수)으로 찾음. UTF-8이 아니면 EUC-KR로 다시 읽음.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));
const WD = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function readCsv(file) {
  const buf = fs.readFileSync(file);
  let text = new TextDecoder("utf-8").decode(buf);
  if (!/기준일|시간대|일자/.test(text.slice(0, 500))) text = new TextDecoder("euc-kr").decode(buf);
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter(Boolean);
  // '26.11. 파일: 머리글은 쉼표, 내용 줄은 세미콜론
  const split = (l) => l.split(/[,;]/).map((s) => s.replace(/^"|"$/g, "").trim());
  const head = split(lines[0]);
  const col = (re) => head.findIndex((h) => re.test(h));
  const ix = { day: col(/기준일|일자/), hour: col(/시간/), adm: col(/행정동코드/), pop: col(/총생활인구|생활인구합계/) };
  if (Object.values(ix).some((v) => v < 0)) throw new Error(`${file}: 칸을 못 찾음 (머리글: ${head.slice(0, 6).join(", ")})`);
  return lines.slice(1).map(split).map((r) => ({ day: r[ix.day], hour: Number(r[ix.hour]), adm: r[ix.adm], pop: Number(r[ix.pop]) }));
}

export function buildBaseline(rows, conf = cfg, weeks = 8) {
  const night = new Date(conf.night + "T00:00:00");
  const from = new Date(night); from.setDate(from.getDate() - weeks * 7);
  const want = WD[conf.weekday];
  const month = conf.baseMonth ? String(conf.baseMonth) : null;
  const out = { madeFrom: month ? "" : "서울 생활인구(행정동) 같은 요일·시간대 최근 " + weeks + "주 평균", days: {} };
  for (const a of conf.areas) {
    const per = {}; // day -> hour -> 합
    for (const r of rows) {
      if (!a.admCodes.includes(r.adm) || !Number.isFinite(r.pop)) continue;
      const d = new Date(`${r.day.slice(0, 4)}-${r.day.slice(4, 6)}-${r.day.slice(6, 8)}T00:00:00`);
      if (d.getDay() !== want || d >= night) continue;
      if (month ? !r.day.startsWith(month) : d < from) continue;
      ((per[r.day] ||= {})[r.hour] ||= 0);
      per[r.day][r.hour] += r.pop;
    }
    const days = Object.keys(per).sort();
    out.days[a.id] = days;
    const avg = {};
    for (let h = 0; h < 24; h++) {
      const v = days.map((d) => per[d][h]).filter(Number.isFinite);
      if (v.length) avg[h] = Math.round(v.reduce((x, y) => x + y, 0) / v.length);
    }
    out[a.id] = avg;
  }
  if (month) {
    const all = [...new Set(Object.values(out.days).flat())].sort();
    const kor = { sun: "일", mon: "월", tue: "화", wed: "수", thu: "목", fri: "금", sat: "토" }[conf.weekday];
    out.madeFrom = `서울 생활인구(행정동) '${month.slice(2, 4)}.${Number(month.slice(4, 6))}. ${kor}요일 ${all.length}일(${all.map((d) => d.slice(4, 6) + "-" + d.slice(6)).join("·")}) 같은 시간대 평균`;
  }
  return out;
}

// 섞은 기준값(사장님 12-18 "바꾸기"): 생활인구는 주민까지 세서 밤 모양이 실시간 도시데이터(방문객 위주)와 다름
// → 평소 밤 모양 = 직접 수집한 실시간 기록(본선 밤 전날까지)의 h시÷15시, 요일 차이만 생활인구(목표 요일 ÷ 그 기록 요일)로 맞춤
//   기준값(h) = 생활인구 목표요일 15시 × 평균_d[ 기록_d(h)/기록_d(15) × (생활T(h)/생활T(15)) ÷ (생활W_d(h)/생활W_d(15)) ]
export function readLogDays(logDir, area, beforeDay) {
  const file = fs.readdirSync(logDir).filter((f) => f.endsWith(`_${area.name}.jsonl`)).sort();
  const per = {}; // 날짜 -> 시 -> [값]
  for (const f of file) for (const line of fs.readFileSync(path.join(logDir, f), "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    const day = r.time?.slice(0, 10), h = Number(r.time?.slice(11, 13));
    const v = (Number(r.ppl_min) + Number(r.ppl_max)) / 2;
    if (!day || day >= beforeDay || !Number.isFinite(v)) continue;
    ((per[day] ||= {})[h] ||= []).push(v);
  }
  const out = {};
  for (const [day, hs] of Object.entries(per)) {
    const avg = {}; for (const [h, v] of Object.entries(hs)) avg[h] = v.reduce((x, y) => x + y, 0) / v.length;
    if ([15, 18, 19, 20, 21, 22, 23].every((h) => avg[h])) out[day] = avg; // 15시와 밤이 다 있는 날만
  }
  return out;
}

export function mixWithLog(rows, logDir, conf = cfg) {
  const target = buildBaseline(rows, conf);
  const KOR = "일월화수목금토";
  const out = { ...target, days: { ...target.days }, logDays: {} };
  const used = new Set();
  for (const a of conf.areas) {
    const logs = readLogDays(logDir, a, conf.night);
    const T = target[a.id], ratios = {};
    for (const [day, city] of Object.entries(logs)) {
      const wd = Object.keys(WD).find((k) => WD[k] === new Date(day + "T00:00:00").getDay());
      const W = buildBaseline(rows, { ...conf, weekday: wd })[a.id];
      for (let h = 15; h < 24; h++) (ratios[h] ||= []).push((city[h] / city[15]) * (T[h] / T[15]) / (W[h] / W[15]));
      used.add(day);
    }
    out.logDays[a.id] = Object.keys(logs).sort();
    if (!out.logDays[a.id].length) continue; // 기록이 없으면 생활인구만
    for (let h = 15; h < 24; h++) out[a.id][h] = Math.round(T[15] * ratios[h].reduce((x, y) => x + y, 0) / ratios[h].length);
  }
  const ds = [...used].sort();
  if (ds.length) out.madeFrom = `평소 밤 모양 = 서울시 실시간 도시데이터 직접 수집(${ds.map((d) => d.slice(5) + "(" + KOR[new Date(d + "T00:00:00").getDay()] + ")").join("·")}) · 요일 보정 = ${target.madeFrom}`;
  return out;
}

// 새벽 0~2시(밤 시각 24~26) 잇기(12-18, 사장님 "3시까지로 고쳐"):
//   생활인구 0~2시는 주민까지 세서 3만 명대로 튀어 밤 모양이 끊김 → 이미 만든 23시 기준값 × 직접 수집 기록의 (다음 날 h시 ÷ 그날 23시) 평균
//   요일 보정은 없음(기록이 수·목 밤뿐) — nightNote 로 화면 출처에 적음
export function extendNight(baseline, logDir, conf = cfg) {
  const out = structuredClone(baseline);
  const pairs = {};
  for (const a of conf.areas) {
    const per = {};
    for (const f of fs.readdirSync(logDir).filter((f) => f.endsWith(`_${a.name}.jsonl`))) for (const line of fs.readFileSync(path.join(logDir, f), "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      const day = r.time?.slice(0, 10), h = Number(r.time?.slice(11, 13));
      const v = (Number(r.ppl_min) + Number(r.ppl_max)) / 2;
      if (!day || day > conf.night || !Number.isFinite(v)) continue; // 본선 밤(그날 18시~) 자료는 아래에서 뺌
      ((per[day] ||= {})[h] ||= []).push(v);
    }
    const avg = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
    const ratios = { 24: [], 25: [], 26: [] };
    const used = [];
    for (const day of Object.keys(per).sort()) {
      const n = new Date(day + "T12:00:00Z"); n.setUTCDate(n.getUTCDate() + 1);
      const nd = n.toISOString().slice(0, 10);
      if (day >= conf.night || !per[day][23] || !per[nd] || nd > conf.night) continue; // 본선 날 새벽 0~2시(밤 전)까지는 씀
      if (![0, 1, 2].every((h) => per[nd][h])) continue;
      for (const h of [0, 1, 2]) ratios[h + 24].push(avg(per[nd][h]) / avg(per[day][23]));
      used.push(day);
    }
    if (!used.length || out[a.id]?.[23] == null) continue;
    for (const h of [24, 25, 26]) out[a.id][h] = Math.round(out[a.id][23] * avg(ratios[h]));
    pairs[a.id] = used;
  }
  const ds = [...new Set(Object.values(pairs).flat())].sort();
  out.nightNote = ds.length ? `새벽 0~2시 = 23시 기준값 × 직접 수집 기록(${ds.map((d) => d.slice(5)).join("·")} 밤)의 23시 대비 비율, 요일 보정 없음` : null;
  return out;
}

// 예비: fetch_baseline.py 가 받은 baseline_raw.json({source,from,to,data:{동:{요일0=월:{"15":[…]}}}}) → 같은 모양
export function fromRaw(raw, conf = cfg) {
  const wd = String((WD[conf.weekday] + 6) % 7); // 파이썬 weekday: 월=0
  const out = { madeFrom: `서울 생활인구(행정동) ${raw.from}~${raw.to} 같은 요일·시간대 평균(예비, 여름 자료 — 11월 파일로 바꿀 것)`, days: {} };
  for (const a of conf.areas) {
    const avg = {};
    for (let h = 0; h < 24; h++) {
      const sums = a.admCodes.map((c) => raw.data?.[c]?.[wd]?.[String(h).padStart(2, "0")]).filter((v) => v?.length)
        .map((v) => v.reduce((x, y) => x + y, 0) / v.length);
      if (sums.length === a.admCodes.length) avg[h] = Math.round(sums.reduce((x, y) => x + y, 0));
    }
    out[a.id] = avg;
    out.days[a.id] = [];
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let files = process.argv.slice(2);
  if (files[0] === "--night-ext") {
    const f = path.join(ROOT, "data", "baseline.json");
    const b = extendNight(JSON.parse(fs.readFileSync(f, "utf8")), files[1] || path.join(os.homedir(), "seoul_citydata"));
    fs.writeFileSync(f, JSON.stringify(b, null, 2));
    console.log(b.nightNote);
    for (const a of cfg.areas) console.log(a.label, [23, 24, 25, 26].map((h) => `${h}:${b[a.id]?.[h]}`).join(" "));
    process.exit(0);
  }
  let logDir = null;
  const mi = files.indexOf("--mix");
  if (mi >= 0) { logDir = files[mi + 1] || path.join(os.homedir(), "seoul_citydata"); files = files.filter((_, i) => i !== mi && i !== mi + 1); }
  if (!files.length) { console.log("쓰는 법: node baseline.mjs <생활인구 csv> [csv…] [--mix <수집 기록 폴더>] | --raw <baseline_raw.json>"); process.exit(1); }
  const b = files[0] === "--raw" ? fromRaw(JSON.parse(fs.readFileSync(files[1], "utf8")))
    : logDir ? mixWithLog(files.flatMap(readCsv), logDir) : buildBaseline(files.flatMap(readCsv));
  console.log(b.madeFrom);
  fs.writeFileSync(path.join(ROOT, "data", "baseline.json"), JSON.stringify(b, null, 2));
  for (const a of cfg.areas) console.log(a.label, "쓴 날짜", (b.days[a.id] || []).length + "일", "15시", b[a.id]?.[15] ?? "-", "22시", b[a.id]?.[22] ?? "-");
  if (files[0] !== "--raw" && cfg.areas.some((a) => !(b.days[a.id] || []).length)) console.log("주의: 날짜 0일인 상권 있음 → config.json 의 admCodes(행정동 코드)를 csv 값과 맞추세요");
}
