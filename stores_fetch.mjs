// 성수 두 상권의 영업 중인 가게·업종 — 서울시 열린데이터광장 일반음식점·휴게음식점 인허가(성동구)
//   node stores_fetch.mjs   → data/real-stores.json (인증키: SEOUL_KEY 환경변수 또는 사용자 폴더 .seoul_opendata_key)
// 네이버 지도 자동 수집은 보안 확인(캡차) 때문에 하지 않음(사장님결정 12-18) → 공공 인허가 원자료를 씀
// 좌표: LOCALDATA X·Y = 중부원점 TM(EPSG:2097, Bessel) → WGS84(위도·경도)로 바꿈(추가 설치 없이 계산)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SERVICES = ["LOCALDATA_072404_SD", "LOCALDATA_072405_SD"]; // 일반음식점, 휴게음식점(성동구)

export const AREAS = {
  POI068: { label: "성수동카페거리", center: [37.5432, 127.0565], radius: 400 },
  POI025: { label: "뚝섬역", center: [37.5472, 127.0474], radius: 400 },
};

// 업태 → 식당·술집·카페 (사장님 12-18 "식당과 술집은 나누는게 맞을꺼같아")
const BAR = /호프|통닭|정종|대포|소주|감성주점|라이브카페|주점|바\(|와인|포차|이자카야|맥주/;
const CAFE = /커피|제과|다방|아이스크림|전통찻집|찻집|키즈카페|떡카페|카페|까페|빙수|차\b/;
// 상호에 술집 낱말이 분명하면 업태가 '기타·한식'이어도 술집(성수 술집 상당수가 '기타'로 신고)
const BAR_NAME = /포차|호프|이자카야|혼술|술집|주점|비어|펍\b|\bpub\b|\bbar\b|소셜바|와인바|칵테일|하이볼|위스키|술있는|이자까야|맥주/i;
export function kindOfUptae(uptae, name = "") {
  const u = String(uptae || "").trim();
  if (/유흥|룸살롱|단란|편의점|철도역구내/.test(u)) return null; // 유흥 업소·편의점·역 안 매점은 뺌
  if (BAR.test(u)) return "술집";
  if (CAFE.test(u)) return "카페";
  if (BAR_NAME.test(String(name))) return "술집";
  return "식당";
}

// ---- 좌표 바꾸기: EPSG:2097(Bessel 1841, TM 중부원점) → WGS84 ----
const BESSEL = { a: 6377397.155, f: 1 / 299.1528128 };
const WGS84 = { a: 6378137, f: 1 / 298.257223563 };
const D2R = Math.PI / 180;
// proj4 EPSG:2097 towgs84 (position vector): -115.80,474.99,674.11,1.16,-2.31,-1.63,6.43
const TOWGS84 = [-115.8, 474.99, 674.11, 1.16, -2.31, -1.63, 6.43];

function tmInverse(x, y, { lat0 = 38, lon0 = 127, k0 = 1, x0 = 200000, y0 = 500000 } = {}) {
  const { a, f } = BESSEL;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const M = (phi) => a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi
    - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi)
    - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const m = M(lat0 * D2R) + (y - y0) / k0;
  const mu = m / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const C1 = ep2 * Math.cos(p1) ** 2, T1 = Math.tan(p1) ** 2;
  const N1 = a / Math.sqrt(1 - e2 * Math.sin(p1) ** 2), R1 = a * (1 - e2) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5;
  const D = (x - x0) / (N1 * k0);
  const lat = p1 - (N1 * Math.tan(p1) / R1) * (D ** 2 / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * ep2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * ep2 - 3 * C1 ** 2) * D ** 6 / 720);
  const lon = lon0 * D2R + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * ep2 + 24 * T1 ** 2) * D ** 5 / 120) / Math.cos(p1);
  return [lat, lon]; // 라디안, Bessel
}
function toXYZ(lat, lon, { a, f }) {
  const e2 = f * (2 - f), N = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [N * Math.cos(lat) * Math.cos(lon), N * Math.cos(lat) * Math.sin(lon), N * (1 - e2) * Math.sin(lat)];
}
function fromXYZ([X, Y, Z], { a, f }) {
  const e2 = f * (2 - f), p = Math.hypot(X, Y);
  let lat = Math.atan2(Z, p * (1 - e2));
  for (let i = 0; i < 8; i++) { const N = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2); lat = Math.atan2(Z + e2 * N * Math.sin(lat), p); }
  return [lat, Math.atan2(Y, X)];
}
export function tmToWgs84(x, y) {
  const [la, lo] = tmInverse(Number(x), Number(y));
  const [X, Y, Z] = toXYZ(la, lo, BESSEL);
  const [tx, ty, tz, rxs, rys, rzs, ppm] = TOWGS84;
  const s = 1 + ppm * 1e-6, rx = rxs / 3600 * D2R, ry = rys / 3600 * D2R, rz = rzs / 3600 * D2R;
  const X2 = tx + s * (X - rz * Y + ry * Z), Y2 = ty + s * (rz * X + Y - rx * Z), Z2 = tz + s * (-ry * X + rx * Y + Z);
  const [lat, lon] = fromXYZ([X2, Y2, Z2], WGS84);
  return [Math.round(lat / D2R * 1e6) / 1e6, Math.round(lon / D2R * 1e6) / 1e6];
}
export function meters([la1, lo1], [la2, lo2]) {
  const R = 6371000, dl = (la2 - la1) * D2R, dn = (lo2 - lo1) * D2R;
  const h = Math.sin(dl / 2) ** 2 + Math.cos(la1 * D2R) * Math.cos(la2 * D2R) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// 인허가 한 줄 → 가게(성수동 밖·폐업·좌표 없음·상권 반경 밖이면 null)
export function pickRow(r, areas = AREAS) {
  const addr = String(r.SITEWHLADDR || r.RDNWHLADDR || "").trim();
  if (!/영업\/정상/.test(String(r.TRDSTATENM || ""))) return null;
  if (!/성수동[12]가/.test(addr + " " + (r.RDNWHLADDR || ""))) return null;
  const kind = kindOfUptae(r.UPTAENM, r.BPLCNM);
  if (!kind || !Number(r.X) || !Number(r.Y)) return null;
  const ll = tmToWgs84(r.X, r.Y);
  let best = null;
  for (const [id, a] of Object.entries(areas)) {
    const d = meters(ll, a.center);
    if (d <= a.radius && (!best || d < best.d)) best = { id, d };
  }
  if (!best) return null;
  return { name: String(r.BPLCNM || "").trim(), kind, uptae: String(r.UPTAENM || "").trim(), area: best.id, lat: ll[0], lng: ll[1],
           addr: String(r.RDNWHLADDR || r.SITEWHLADDR || "").trim() };
}

function key() {
  if (process.env.SEOUL_KEY) return process.env.SEOUL_KEY.trim();
  return fs.readFileSync(path.join(os.homedir(), ".seoul_opendata_key"), "utf8").trim();
}
async function fetchAll(svc) {
  const rows = [];
  for (let start = 1; ; start += 1000) {
    const url = `http://openapi.seoul.go.kr:8088/${encodeURIComponent(key())}/json/${svc}/${start}/${start + 999}/`;
    const j = await (await fetch(url, { signal: AbortSignal.timeout(60000) })).json();
    const body = j[svc];
    if (!body?.row?.length) break;
    rows.push(...body.row);
    if (start + 999 >= body.list_total_count) break;
  }
  return rows;
}

async function main() {
  const all = [];
  for (const svc of SERVICES) { const r = await fetchAll(svc); console.log(svc, r.length, "줄"); all.push(...r); }
  const seen = new Set();
  const stores = all.map((r) => pickRow(r)).filter(Boolean).filter((s) => { const k = s.name + s.lat + s.lng; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.area.localeCompare(b.area) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, "ko"));
  const counts = {};
  for (const id of Object.keys(AREAS)) counts[id] = { 식당: 0, 술집: 0, 카페: 0 };
  for (const s of stores) counts[s.area][s.kind]++;
  const out = { source: "서울시 열린데이터광장 일반음식점·휴게음식점 인허가 정보(성동구, LOCALDATA_072404·072405)",
                fetchedAt: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }), areas: AREAS, counts, stores };
  fs.writeFileSync(path.join(ROOT, "data", "real-stores.json"), JSON.stringify(out, null, 1));
  console.log("저장 data/real-stores.json", stores.length, "곳", JSON.stringify(counts));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("실패:", e.message); process.exit(1); });
}
