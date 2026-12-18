// 공휴일 받기 — 공공데이터포털 '한국천문연구원 특일 정보'(SpcdeInfoService/getRestDeInfo) → public/holidays.json
//   node holidays_fetch.mjs [개월 수=3]
//   키: 환경변수 DATA_GO_KR_KEY, 없으면 작업 폴더의 .data_go_kr_key 파일(값을 화면·커밋에 남기지 않음)
//   키가 없으면 아무것도 바꾸지 않고 끝냄(지금 파일 = 규정 기준으로 사람이 넣은 값)
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "public", "holidays.json");
const keyFile = path.resolve(HERE, "..", "..", "..", ".data_go_kr_key");
const KEY = (process.env.DATA_GO_KR_KEY || (fs.existsSync(keyFile) ? fs.readFileSync(keyFile, "utf8") : "")).trim();
if (!KEY) { console.log("공휴일 API 키가 없어 그대로 둡니다(public/holidays.json)."); process.exit(0); }

const months = Number(process.argv[2]) || 3;
const now = new Date(); const days = [];
for (let i = 0; i < months; i++) {
  const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0");
  const url = `https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo?serviceKey=${encodeURIComponent(KEY)}&solYear=${y}&solMonth=${m}&_type=json&numOfRows=50`;
  const r = await fetch(url);
  if (!r.ok) { console.error(`공휴일 API ${y}-${m} 실패: ${r.status}`); process.exit(1); }
  const j = await r.json();
  const it = j?.response?.body?.items?.item;
  for (const x of (Array.isArray(it) ? it : it ? [it] : [])) {
    if (x.isHoliday !== "Y") continue;
    const s = String(x.locdate);
    days.push({ date: `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`, name: x.dateName });
  }
}
const cur = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { days: [] };
const byDate = new Map(cur.days.map((d) => [d.date, d]));
for (const d of days) byDate.set(d.date, d);
const out = { source: "공휴일: 공공데이터포털 '한국천문연구원 특일 정보' API(관공서의 공휴일에 관한 규정 기준)", fetchedBy: "api", fetchedAt: new Date().toISOString().slice(0, 16), days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)) };
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`공휴일 ${days.length}개 받음 → ${OUT}`);
