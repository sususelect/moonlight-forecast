// 평소 기준값 만들기 — 서울 생활인구(행정동) → data/baseline.json
//   node baseline.mjs LOCAL_PEOPLE_DONG_202611.csv
//     config.json 의 baseMonth(기본 "202611")가 있으면 그 달의 같은 요일(금) 전부 × 시간대 평균(결정 12-16: '26.11. 월별 파일)
//     baseMonth 를 지우면 예전처럼 최근 8주 평균
//   node baseline.mjs --raw <baseline_raw.json>   예비: 12-15 API로 받아 둔 6~7월 8주(여름 모양) — 11월 파일을 못 받았을 때만
// 칸 이름(기준일ID·시간대구분·행정동코드·총생활인구수)으로 찾음. UTF-8이 아니면 EUC-KR로 다시 읽음.
import fs from "node:fs";
import path from "node:path";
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
  const files = process.argv.slice(2);
  if (!files.length) { console.log("쓰는 법: node baseline.mjs <생활인구 csv> [csv…] | --raw <baseline_raw.json>"); process.exit(1); }
  const b = files[0] === "--raw" ? fromRaw(JSON.parse(fs.readFileSync(files[1], "utf8"))) : buildBaseline(files.flatMap(readCsv));
  console.log(b.madeFrom);
  fs.writeFileSync(path.join(ROOT, "data", "baseline.json"), JSON.stringify(b, null, 2));
  for (const a of cfg.areas) console.log(a.label, "쓴 날짜", (b.days[a.id] || []).length + "일", "15시", b[a.id]?.[15] ?? "-", "22시", b[a.id]?.[22] ?? "-");
  if (files[0] !== "--raw" && cfg.areas.some((a) => !(b.days[a.id] || []).length)) console.log("주의: 날짜 0일인 상권 있음 → config.json 의 admCodes(행정동 코드)를 csv 값과 맞추세요");
}
