// 서울시 문화행사 정보(culturalEventInfo)로 확장 골목 8곳의 행사(공연·뮤지컬·전시·축제)를 받아 public/events.json에 더함
//  - 키: SEOUL_KEY 환경변수 또는 사용자 폴더 .seoul_opendata_key (키는 출력·저장하지 않음, 오류 글에서도 가림)
//  - 성수 18건(사람이 확인해 옮김)은 그대로 둠. 이 스크립트가 넣은 행사(source가 서울시 문화행사 정보)만 바꿈
//  - 사용: node events_fetch.mjs            → 받아서 data/../scratch 없이 바로 events.json 갱신
//          node events_fetch.mjs --dump F   → 받은 원본 행만 F에 저장(점검용)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { fileURLToPath } from "node:url";
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, "public", "events.json");
const SRC = "서울시 문화행사 정보(culturalEventInfo)";
const FROM = "2026-12-18", TO = "2027-01-04";

function key() {
  if (process.env.SEOUL_KEY) return process.env.SEOUL_KEY.trim();
  const f = path.join(os.homedir(), ".seoul_opendata_key");
  if (fs.existsSync(f)) return fs.readFileSync(f, "utf8").trim();
  throw new Error("인증키 없음");
}
const K = key();
const mask = (s) => String(s).split(K).join("***").split(encodeURIComponent(K)).join("***");

// 골목 중심(대략) — 홍대·연남·익선·서촌·이태원·용리단길·가로수길·압구정로데오
export const ALLEYS = {
  POI007: { name: "홍대 관광특구", gu: "마포구", lat: 37.5563, lng: 126.9236 },
  POI073: { name: "연남동", gu: "마포구", lat: 37.5629, lng: 126.9254 },
  POI116: { name: "익선동", gu: "종로구", lat: 37.5741, lng: 126.9897 },
  POI067: { name: "서촌", gu: "종로구", lat: 37.5793, lng: 126.9707 },
  POI004: { name: "이태원 관광특구", gu: "용산구", lat: 37.5345, lng: 126.9946 },
  POI076: { name: "용리단길", gu: "용산구", lat: 37.5318, lng: 126.9695 },
  POI059: { name: "가로수길", gu: "강남구", lat: 37.5209, lng: 127.0230 },
  POI071: { name: "압구정로데오거리", gu: "강남구", lat: 37.5271, lng: 127.0400 },
};
const RADIUS = 1.2; // km
const JUNK = /안내|모집|할인|공모|접수|대관|도서관\]/;
// 낮 시간 아이·학생 프로그램은 밤 상권과 무관해 뺌
const KIDS = /^(어린이|유아|아동|초등)|중학생|어린이메이킹|어린이갤러리/;
const PER = 8;

const km = (a, b, c, d) => { const R = 6371, r = Math.PI / 180; const x = (c - a) * r, y = (d - b) * r * Math.cos(((a + c) / 2) * r); return R * Math.sqrt(x * x + y * y); };
const day = (s) => String(s || "").slice(0, 10);

function kindOf(code, title = "") {
  const c = String(code || "");
  if (/마켓/.test(title) && !/공연|콘서트/.test(c)) return "마켓";
  if (/축제|페스티벌/.test(title) && !/공연|콘서트|뮤지컬|연극|클래식/.test(c)) return "축제";
  if (/뮤지컬|오페라|연극|콘서트|클래식|국악|무용|독주|독창|공연/.test(c)) return "공연";
  if (/축제/.test(c)) return "축제";
  if (/전시|미술/.test(c)) return "전시";
  if (/교육|체험/.test(c)) return "클래스";
  if (/영화/.test(c)) return "공연";
  return "전시";
}
const SHOW_SUB = (code) => { const c = String(code || ""); return /뮤지컬|오페라/.test(c) ? "뮤지컬" : /연극/.test(c) ? "연극" : /콘서트/.test(c) ? "콘서트" : /클래식|독주|독창/.test(c) ? "클래식" : /국악/.test(c) ? "국악" : /무용/.test(c) ? "무용" : /영화/.test(c) ? "영화" : ""; };

// 타깃(E): 이용대상에 나이가 있으면 그것, 아니면 분류로 추정
function targetOf(r, kind, sub) {
  const t = String(r.USE_TRGT || "").replace(/\s+/g, " ").trim();
  let age = "";
  const m = t.match(/(\d+)\s*세\s*이상/) || t.match(/만\s*(\d+)\s*세\s*이상/);
  const kidsOnly = /어린이|아동|유아|초등|가족/.test(t) && !/이상/.test(t);
  if (kidsOnly) age = "어린이·가족";
  else if (m && +m[1] >= 14) age = `${m[1]}세 이상`;   // 낮은 관람 연령(4·7세 이상)은 타깃이 아니라 하한이라 추정값을 씀
  else if (/^청소년/.test(t)) age = "청소년";
  const est = {
    뮤지컬: ["20~30대", "여성 많음", "뮤지컬 관객은 20~30대 여성 비중이 큼"],
    연극: ["20~30대", "여성 많음", "대학로·소극장 연극 관객층"],
    콘서트: ["20~30대", "남녀", "공연 장르 팬"],
    클래식: ["30~50대", "남녀", "클래식 공연 관객층"],
    국악: ["40~60대", "남녀", "국악·전통 공연 관객층"],
    무용: ["20~40대", "여성 많음", "무용 공연 관객층"],
    영화: ["20~30대", "남녀", "영화 상영"],
  }[sub] || (kind === "축제" ? ["전 연령", "남녀", "가족·나들이"] : kind === "클래스" ? ["20~40대", "여성 많음", "체험·교육 참여"] : ["20~30대", "여성 많음", "전시 관람·데이트"]);
  if (age === "어린이·가족") return { age: "어린이 동반 30~40대", gender: "남녀", why: `이용대상: ${t.slice(0, 30)}` };
  if (age === "청소년") return { age: "10대", gender: est[1], why: `이용대상: ${t.slice(0, 30)}` };
  if (age) return { age, gender: est[1], why: `이용대상 ${age}(행사 측 표기) · 성별은 추정` };
  return { age: est[0], gender: est[1], why: est[2] + (m ? ` · 관람 ${m[1]}세 이상` : "") };
}

const isImg = async (u) => {
  try {
    let r = await fetch(u, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(12000) });
    if (!r.ok || !/^image\//.test(r.headers.get("content-type") || "")) {
      r = await fetch(u, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(15000) });
      const ok = r.ok && /^image\//.test(r.headers.get("content-type") || "");
      try { await r.body?.cancel(); } catch {}
      return ok;
    }
    return true;
  } catch { return false; }
};

async function ogImage(page) {
  try {
    const r = await fetch(page, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return "";
    const h = await r.text();
    const m = h.match(/<meta[^>]+property=["']og:image["'][^>]*>/i) || h.match(/<meta[^>]+name=["']twitter:image["'][^>]*>/i);
    const c = m && m[0].match(/content=["']([^"']+)["']/i);
    if (!c) return "";
    const u = new URL(c[1].replace(/&amp;/g, "&"), page).href;
    return (await isImg(u)) ? u : "";
  } catch { return ""; }
}

async function pull() {
  const all = [];
  for (let s = 1; s <= 30000; s += 1000) {
    const url = `http://openapi.seoul.go.kr:8088/${encodeURIComponent(K)}/json/culturalEventInfo/${s}/${s + 999}/`;
    let j;
    try { j = await (await fetch(url, { signal: AbortSignal.timeout(60000) })).json(); }
    catch (e) { throw new Error(mask(e.message)); }
    const b = j.culturalEventInfo;
    if (!b) { console.log("응답 결과:", mask(JSON.stringify(j.RESULT || j).slice(0, 200))); break; }
    all.push(...(b.row || []));
    if (s === 1) console.log("전체", b.list_total_count);
    if ((b.row || []).length < 1000 || all.length >= b.list_total_count) break;
  }
  return all;
}

// 좌표: LAT/LOT 중 어느 쪽이 위도인지 값 범위로 판정(서울 위도 37.x, 경도 126~127.x)
function coords(r) {
  const a = parseFloat(r.LAT), b = parseFloat(r.LOT);
  if (!isFinite(a) || !isFinite(b)) return null;
  if (a > 30 && a < 40 && b > 120) return [a, b];
  if (b > 30 && b < 40 && a > 120) return [b, a];
  return null;
}
const lateScore = (r) => (/(19|20|21|22):\d\d|저녁|야간/.test(String(r.PRO_TIME || r.DATE || "")) ? 1 : 0);

// 원래 모양(행사 한 줄에 하나)으로 저장
function fmt(d) {
  const top = Object.entries(d).filter(([k]) => k !== "events").map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  const evs = d.events.map((e) => "    " + JSON.stringify(e));
  return `{\n${top.join(",\n")},\n  "events": [\n${evs.join(",\n")}\n  ]\n}\n`;
}

async function main() {
  const dumpAt = process.argv.indexOf("--dump"), rowsAt = process.argv.indexOf("--rows");
  const rows = rowsAt > 0 ? JSON.parse(fs.readFileSync(process.argv[rowsAt + 1], "utf8")) : await pull();
  console.log("받은 행", rows.length);
  if (dumpAt > 0) { fs.writeFileSync(process.argv[dumpAt + 1], JSON.stringify(rows)); console.log("저장", rows.length); return; }
  const live = rows.filter((r) => day(r.STRTDATE) <= TO && day(r.END_DATE) >= FROM);
  console.log("기간 맞는 행", live.length);
  const data = JSON.parse(fs.readFileSync(OUT, "utf8"));
  const keep = data.events.filter((e) => e.source !== SRC);
  const add = [];
  for (const [poi, A] of Object.entries(ALLEYS)) {
    const near = (rad) => {
      const out = [];
      for (const r of live) {
        if (JUNK.test(String(r.TITLE)) || (KIDS.test(String(r.USE_TRGT || "")) && !/이상/.test(String(r.USE_TRGT))) || KIDS.test(String(r.TITLE))) continue;
        const c = coords(r); if (!c) continue;
        const d = km(A.lat, A.lng, c[0], c[1]);
        if (d <= rad) out.push({ r, c, d });
      }
      return out;
    };
    let cand = near(RADIUS);
    // 1.2km 안이 5건 미만이면 1.6km까지 넓힘(거리는 카드에 적음)
    if (cand.length < 5) cand = near(1.6);
    // 공연 먼저 몇 건 보장 → 저녁 → 가까운 순
    cand.sort((x, y) => lateScore(y.r) - lateScore(x.r) || x.d - y.d);
    const seen = new Set(); const pickd = [];
    const take = (f, n) => { for (const x of cand) { if (pickd.length >= PER || n <= 0) break; const t = String(x.r.TITLE).trim(); if (seen.has(t) || !f(x)) continue; seen.add(t); pickd.push(x); n--; } };
    take((x) => kindOf(x.r.CODENAME, x.r.TITLE) === "공연", 4);
    take((x) => ["축제", "마켓"].includes(kindOf(x.r.CODENAME, x.r.TITLE)), 2);
    take(() => true, PER);
    for (const { r, c, d } of pickd) {
      const kind = kindOf(r.CODENAME, r.TITLE), sub = kind === "공연" ? SHOW_SUB(r.CODENAME) : "";
      const id = `sc-${poi}-${Buffer.from(String(r.TITLE)).toString("base64url").slice(0, 10)}-${day(r.STRTDATE).replace(/-/g, "").slice(2)}`;
      const ev = {
        id, size: "small", kind, sub: sub || undefined, name: String(r.TITLE).trim(), area: poi,
        place: String(r.PLACE || "").trim(), start: day(r.STRTDATE), end: day(r.END_DATE),
        endTime: "", time: String(r.PRO_TIME || r.DATE || "").trim().slice(0, 60),
        lat: +c[0].toFixed(5), lng: +c[1].toFixed(5),
        url: String(r.ORG_LINK || r.HMPG_ADDR || "").trim(), organizer: String(r.ORG_NAME || "").trim(),
        fee: r.IS_FREE === "무료" ? "무료" : String(r.USE_FEE || "").trim().slice(0, 40),
        target: targetOf(r, kind, sub), codename: String(r.CODENAME || ""), distKm: +d.toFixed(2),
        source: SRC,
      };
      const img = String(r.MAIN_IMG || "").trim();
      if (img && (await isImg(img))) { ev.img = img; ev.imgCredit = "서울시 문화행사 정보"; }
      add.push(ev);
    }
    console.log(poi, A.name, "후보", cand.length, "→", pickd.length, "건");
  }
  // 성수 행사(사람이 옮긴 것): 출처 글·페이지의 대표 이미지(og:image), 사진 주인 = 그 사이트(사장님 허락 12-18)
  const og = new Map();
  for (const e of keep) {
    if (e.img || !e.url) continue;
    if (!og.has(e.url)) og.set(e.url, await ogImage(e.url));
    const u = og.get(e.url);
    if (u) { e.img = u; e.imgCredit = new URL(e.url).hostname.replace(/^www\./, ""); }
  }
  data.events = [...keep, ...add];
  data.areaNames = { POI068: "성수동카페거리", POI025: "뚝섬역", ...Object.fromEntries(Object.entries(ALLEYS).map(([k, v]) => [k, v.name])) };
  data.cultureSource = `${SRC} · 받은 날 ${new Date().toISOString().slice(0, 10)} · 골목 중심 ${RADIUS}km 안(적으면 1.6km) · 사진도 같은 출처 · 타깃(E)은 분류로 본 추정, 이용대상에 14세 이상 표기가 있으면 그 값`;
  fs.writeFileSync(OUT, fmt(data));
  console.log("저장 완료: 성수 등", keep.length, "+ 확장", add.length, "· 사진", add.filter((e) => e.img).length);
}
main().catch((e) => { console.error("실패:", mask(e.message)); process.exit(1); });
