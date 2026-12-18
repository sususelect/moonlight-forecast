// 확장 시연 자료 — 행사장 옆 골목 8곳 + 시장 1곳의 오늘 밤 손님 지수(예정) → public/alleys.json
//   node alleys_fetch.mjs            실시간 도시데이터 + 생활인구 API로 만듦
// 지수(h) = (h시 예측 인구 ÷ 지금 인구) ÷ (평소 h시 ÷ 평소 지금 시) × 100  (lib/core.mjs guestIndex 그대로, 기준 시각만 15시→지금)
// 평소 = 서울 생활인구 API(SPOP_LOCAL_RESD_DONG) 마지막 공개일 기준 최근 같은 요일 4번 평균(행정동 합)
// 인증키: SEOUL_KEY 또는 사용자 폴더 .seoul_opendata_key (출력·파일에 안 남김)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCity } from "./collect.mjs";
import { guestIndex } from "./lib/core.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, "public", "alleys.json");
const HOURS = [18, 19, 20, 21, 22, 23, 24, 25, 26];

function key() {
  if (process.env.SEOUL_KEY) return process.env.SEOUL_KEY.trim();
  const f = path.join(os.homedir(), ".seoul_opendata_key");
  if (fs.existsSync(f)) return fs.readFileSync(f, "utf8").trim();
  throw new Error("인증키 없음");
}
const KEY = key();
const mask = (s) => String(s).split(KEY).join("***");

// 골목 8곳 + 시장 1곳 — 행사장 옆 골목·시장 위주 [사장님 말 12-19 03:08 "원래 늦게 하는 동네(이태원·홍대·연남)보다 행사 있는 동네·시장"]
//   서울시 실시간 도시데이터 120곳 안에서 고름(이름은 API의 AREA_NM 그대로). why = 기준 행사(화면에 표시).
//   중심 좌표·행정동 코드(8자리, 생활인구용)는 클로드 판단 12-18·12-19(코드는 행정기관코드 10자리 앞 8자리, 생활인구 API 응답에 있는지 확인함)
const ALLEYS = [
  { id: "POI076", label: "용리단길", short: "용리단길", gu: "용산구", center: [37.5303, 126.9706], adm: { "11170625": "한강로동" }, why: "여의도 불꽃축제·벚꽃축제 뒤 인파(계기) · 노들섬 공연" },
  { id: "POI116", label: "익선동", short: "익선", gu: "종로구", center: [37.5743, 126.9897], adm: { "11110615": "종로1·2·3·4가동" }, why: "창덕궁·종묘 야간개장 · 서울거리예술축제(광화문) · 청계천 빛초롱" },
  { id: "POI067", label: "서촌", short: "서촌", gu: "종로구", center: [37.5797, 126.9707], adm: { "11110515": "청운효자동", "11110530": "사직동" }, why: "경복궁 야간개장·궁중문화축전 · 광화문광장 축제" },
  { id: "POI005", label: "잠실 관광특구", short: "잠실", gu: "송파구", center: [37.5133, 127.1001], adm: { "11710650": "잠실본동", "11710710": "잠실6동" }, why: "잠실종합운동장 콘서트·서울마라톤 결승 · 롯데월드타워 불꽃 · 새마을시장" },
  { id: "POI084", label: "DMC(디지털미디어시티)", short: "DMC", gu: "마포구", center: [37.5776, 126.8907], adm: { "11440740": "상암동" }, why: "서울월드컵경기장 콘서트 · 서울억새축제(하늘공원)" },
  { id: "POI063", label: "노량진", short: "노량진", gu: "동작구", center: [37.5131, 126.9420], adm: { "11590510": "노량진1동", "11590520": "노량진2동" }, why: "여의도 불꽃축제·벚꽃축제 건너편 · 노량진수산시장 밤 장사" },
  { id: "POI083", label: "DDP(동대문디자인플라자)", short: "DDP", gu: "중구", center: [37.5676, 127.0095], adm: { "11140605": "을지로동", "11140590": "광희동" }, why: "서울디자인위크·서울패션위크 · 서울라이트 DDP(겨울)" },
  { id: "POI079", label: "창동 신경제 중심지", short: "창동", gu: "도봉구", center: [37.6532, 127.0478], adm: { "11320514": "창4동", "11320515": "창5동" }, why: "서울아레나 '27 개관(예정) · 플랫폼창동61 공연" },
  // 골목시장(전통시장) 안 식당도 타깃 [사장님 말 12-18] — 실시간 도시데이터에 있는 시장 중 먹거리 골목이 있고 행사장(청계천·DDP) 옆인 광장시장
  { id: "POI060", label: "광장(전통)시장", short: "광장시장", gu: "종로구", center: [37.5700, 126.9996], adm: { "11110615": "종로1·2·3·4가동" }, market: true, why: "청계천 서울빛초롱축제 · DDP 서울디자인위크 · 종로 행사(시장)" },
];

async function getJson(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
  }
  throw new Error(mask(last?.message || last));
}
const api = (p) => `http://openapi.seoul.go.kr:8088/${encodeURIComponent(KEY)}/json/${p}`;

// KST 시각
const kst = () => {
  const s = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }); // "2026-12-18 19:05:00"
  return { day: s.slice(0, 10), hour: Number(s.slice(11, 13)), stamp: s.slice(0, 16) };
};
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const addDays = (s8, n) => { const d = new Date(`${s8.slice(0, 4)}-${s8.slice(4, 6)}-${s8.slice(6)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d; };
const pad = (h) => String(h).padStart(2, "0");

// 생활인구: 날짜·시 → {동코드: 인구}
const spopCache = {};
async function spop(day8, h) {
  const k = `${day8}/${pad(h)}`;
  if (spopCache[k]) return spopCache[k];
  const j = await getJson(api(`SPOP_LOCAL_RESD_DONG/1/1000/${day8}/${pad(h)}`));
  const m = {};
  for (const r of j.SPOP_LOCAL_RESD_DONG?.row || []) m[r.ADSTRD_CODE_SE] = Number(r.TOT_LVPOP_CO);
  return (spopCache[k] = m);
}

// 평소(h): 최근 같은 요일 N번 평균. 밤 24~26시 = 다음 날 0~2시
async function buildUsual(weekday, nowHour, n = 4) {
  const top = await getJson(api("SPOP_LOCAL_RESD_DONG/1/1/"));
  const lastDay = top.SPOP_LOCAL_RESD_DONG?.row?.[0]?.STDR_DE_ID;
  if (!lastDay) throw new Error("생활인구 마지막 날짜를 못 받음");
  // 다음 날 0~2시까지 있어야 하므로 lastDay-1 이전의 같은 요일
  const days = [];
  for (let b = 1; days.length < n && b < 60; b++) {
    const d = addDays(lastDay, -b);
    if (d.getUTCDay() === weekday) days.push(ymd(d));
  }
  const need = [...new Set([...HOURS, nowHour])];
  const sum = {}; // 동 -> h -> [값]
  for (const day of days) for (const h of need) {
    const dd = h >= 24 ? ymd(addDays(day, 1)) : day;
    const m = await spop(dd, h % 24);
    for (const [c, v] of Object.entries(m)) if (Number.isFinite(v)) ((sum[c] ||= {})[h] ||= []).push(v);
  }
  return { days, lastDay, sum };
}
const usualOf = (U, adm, h) => {
  let t = 0;
  for (const c of Object.keys(adm)) {
    const v = U.sum[c]?.[h];
    if (!v || v.length !== U.days.length) return null;
    t += v.reduce((x, y) => x + y, 0) / v.length;
  }
  return Math.round(t);
};

// 시연용 가상 가게 — 실제 상호·전화·주소 아님
const KINDS = [["술집", 26], ["식당", 23], ["카페", 22], ["술집", 27], ["식당", 22]];
const SEATS = ["여유", "조금", "만석"];
function stores(a, i0) {
  const n = 3 + (i0 % 3); // 3~5곳
  const out = [];
  for (let i = 0; i < n; i++) {
    const [kind, until] = KINDS[i];
    // 중심에서 약 100~250m(위도 1도≈111km, 경도 1도≈88km)
    const ang = (i * 72 + i0 * 23) * Math.PI / 180, r = 100 + 40 * i;
    const lat = +(a.center[0] + (r * Math.sin(ang)) / 111000).toFixed(5);
    const lng = +(a.center[1] + (r * Math.cos(ang)) / 88000).toFixed(5);
    const word = a.market ? { 술집: "포차", 식당: i % 2 ? "빈대떡집" : "국밥집", 카페: "찻집" }[kind] : { 술집: i === 3 ? "포차" : "칵테일바", 식당: "밥집", 카페: "카페" }[kind];
    out.push({ id: `${a.id}-S${i + 1}`, name: `예시 ${word} ${a.short}${i + 1}`, kind, lat, lng, until, seat: SEATS[(i + i0) % 3], sample: true });
  }
  return out;
}

async function main() {
  const now = kst();
  const weekday = new Date(now.day + "T12:00:00Z").getUTCDay();
  const nightDay = now.hour < 6 ? ymd(addDays(now.day.replace(/-/g, ""), -1)) : now.day.replace(/-/g, "");
  const night = `${nightDay.slice(0, 4)}-${nightDay.slice(4, 6)}-${nightDay.slice(6)}`;
  const nightKey = (h) => { const d = new Date(night + "T12:00:00Z"); if (h >= 24) d.setUTCDate(d.getUTCDate() + 1); return `${d.toISOString().slice(0, 10)} ${pad(h % 24)}`; };

  let U = null, uWarn = null;
  try { U = await buildUsual(weekday, now.hour); } catch (e) { uWarn = "생활인구 API 실패: " + mask(e.message); }

  const alleys = [];
  for (const [i, a] of ALLEYS.entries()) {
    const warn = [];
    let p = null;
    try {
      const body = await getJson(api(`citydata/1/5/${encodeURIComponent(a.label)}`));
      p = parseCity(body);
      if (p.now == null) { warn.push("실시간 인구 없음(응답 비었음)"); }
    } catch (e) { warn.push("실시간 도시데이터 실패: " + mask(e.message)); }
    if (uWarn) warn.push(uWarn);
    const nowAt = p?.at ? String(p.at).slice(11, 16) : null;
    const nowH = p?.at ? Number(String(p.at).slice(11, 13)) : now.hour;
    const baseNow = U ? usualOf(U, a.adm, now.hour) : null; // 기준 시각 = 스크립트 실행 시(생활인구도 같은 시)
    const hours = {};
    for (const h of HOURS) {
      const k = nightKey(h);
      const pop = p?.fc?.[k] ?? null;
      const usual = U ? usualOf(U, a.adm, h) : null;
      let index = pop != null ? guestIndex(pop, p.now, usual, baseNow) : null;
      if (index != null && (index < 20 || index > 400)) { warn.push(`${h}시 지수 ${index}는 범위 밖이라 뺌`); index = null; }
      hours[h] = { pop: pop != null ? Math.round(pop) : null, usual, index };
    }
    const noFc = HOURS.filter((h) => hours[h].pop == null);
    if (noFc.length && p) warn.push(`예측 없는 시각(지난 시각이거나 12시간 밖): ${noFc.join("·")}시 → null`);
    const rainV = p ? HOURS.map((h) => p.rain[nightKey(h)]).filter((v) => v != null) : [];
    alleys.push({
      id: a.id, label: a.label, short: a.short, gu: a.gu, center: a.center, live: false, ...(a.market ? { market: true } : {}), why: a.why,
      nowPop: p?.now != null ? Math.round(p.now) : null, nowAt, congest: p?.congest ?? null,
      hours, tomorrowIndex: null,
      rain: rainV.length ? `오늘 밤 강수 확률 최대 ${Math.max(...rainV)}%` : null,
      events: (p?.events || []).slice(0, 5).map((e) => ({ name: e.name ?? null, period: e.period ?? null })),
      stores: stores(a, i),
      adm: Object.values(a.adm),
      ...(warn.length ? { warn: warn.join(" / ") } : {}),
    });
    void nowH;
  }

  const fmt = (d) => `'${d.slice(2, 4)}.${Number(d.slice(4, 6))}.${Number(d.slice(6))}.`;
  const KOR = "일월화수목금토"[weekday];
  const out = {
    madeAt: now.stamp,
    source: "서울시 실시간 도시데이터(12시간 인구 예측) · 평소 값: " +
      (U ? `서울 생활인구(행정동, SPOP_LOCAL_RESD_DONG) ${KOR}요일 ${U.days.length}일(${U.days.map(fmt).join("·")}) 같은 시간대 평균 — API 공개 마지막 날 ${fmt(U.lastDay)}` : "없음(생활인구 API 실패)"),
    method: `손님 지수(예정) = (오늘 h시 예측 인구 ÷ ${pad(now.hour)}시 지금 인구) ÷ (평소 h시 생활인구 ÷ 평소 ${pad(now.hour)}시 생활인구) × 100. ` +
      "제출 두 상권과 같은 식이나 기준 시각이 15시가 아니라 만든 시각임. 평소 값은 골목이 속한 행정동(클로드 판단) 생활인구의 최근 같은 요일 평균(예정)이며, 생활인구 API가 여름까지만 있어 계절 차이·주민 포함(새벽에 평소 값이 커져 지수가 낮게 나옴)이 섞임. " +
      "직접 수집한 밤 기록이 없어 밤 모양 보정은 안 함. 서울시 예측은 지금부터 12시간만 있어 지난 시각·그 밖 시각은 null. 내일 지수는 계산 안 함(null). 모든 숫자는 (예정).",
    note: "확장 시연(예정) — 행사장 옆 골목 8곳 + 시장 1곳. 제출 대상 두 상권(성수동카페거리·뚝섬역) 밖은 시연용(예정), 가게는 가상 · 골목마다 why = 기준 행사",
    hours: HOURS,
    alleys,
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  // 점검
  const back = JSON.parse(fs.readFileSync(OUT, "utf8"));
  const bad = back.alleys.flatMap((a) => HOURS.map((h) => a.hours[h].index)).filter((v) => v != null && !(v >= 20 && v <= 400));
  console.log(`alleys.json ${back.alleys.length}곳, ${fs.statSync(OUT).size}B, 범위 밖 지수 ${bad.length}개`);
  for (const a of back.alleys) console.log(a.short, "지금", a.nowPop, a.nowAt, "| 21시", a.hours[21].pop, a.hours[21].usual, a.hours[21].index, "| 23시", a.hours[23].index, "| 25시", a.hours[25].index, a.warn ? "| " + a.warn : "");
}

main().catch((e) => { console.error(mask(e.message || e)); process.exit(1); });
