// 달빛예보 계산 — 화면·서버·수집기가 같이 쓰는 순수 함수(네트워크·파일 안 씀)
// 손님 지수(기획안 4-3, 본선 시연판):
//   지수(h) = (오늘 h시 예측 인구 ÷ 15시 현재 인구) ÷ (평소 h시 인구 ÷ 평소 15시 인구) × 100
//   = "지금보다 밤에 사람이 얼마나 빠지나"를 평소와 견줌. 두 자료(실시간 도시데이터·생활인구)의 규모가 달라도
//   비율끼리 견주므로 단위가 섞이지 않음. 100 = 평소 같은 요일 같은 시간과 같음.

export const BUCKETS = [
  { key: "high", label: "높음", min: 115 },
  { key: "mid", label: "보통", min: 85 },
  { key: "low", label: "낮음", min: -Infinity },
];

export function bucket(index) {
  if (index == null || Number.isNaN(index)) return { key: "none", label: "기준값 없음" };
  return BUCKETS.find((b) => index >= b.min);
}

export function mid(min, max) {
  const a = Number(min), b = Number(max);
  if (!Number.isFinite(a) && !Number.isFinite(b)) return null;
  if (!Number.isFinite(a)) return b;
  if (!Number.isFinite(b)) return a;
  return (a + b) / 2;
}

// fcst: {"19": 인구, ...} 오늘 예측, nowPop: 15시 현재 인구, base: {"15": 평소, "19": 평소 ...}
export function guestIndex(fcstPop, nowPop, baseHour, baseNow) {
  if (![fcstPop, nowPop, baseHour, baseNow].every((v) => Number.isFinite(v) && v > 0)) return null;
  return Math.round(((fcstPop / nowPop) / (baseHour / baseNow)) * 100);
}

// 행사 종료 보정: 반경 안 행사가 h시 전후 1시간 안에 끝나면 +10(규칙 기반 시작값, 기획안 6-1 주)
// 강수 보정: 강수 확률 60% 이상이면 -15, 30~59%면 -5
export function adjust(index, { eventsEndingNear = 0, rainChance = 0 } = {}) {
  if (index == null) return null;
  let v = index + Math.min(eventsEndingNear, 2) * 10;
  if (rainChance >= 60) v -= 15;
  else if (rainChance >= 30) v -= 5;
  return Math.round(v);
}

// 전날 15시 내일 밤 예보: 평소 같은 요일·시간대(=100)에 전날 알 수 있는 보정만 더함(본선기획안 4-3·6-1 주)
// 행사 종료(21·22시), 강수 확률(모르면 보정 안 함)
export function previewIndex({ eventsEndingNear = 0, rainChance = null } = {}) {
  return adjust(100, { eventsEndingNear, rainChance: rainChance ?? 0 });
}

// 밤 시간: 18시~새벽 3시 [사장님 말 12-18 "3시까지로 고쳐"]. 자정 넘은 시각은 24·25·26(= 0·1·2시 칸)으로 이어 셈
export const NIGHT_HOURS = [18, 19, 20, 21, 22, 23, 24, 25, 26];
export const LAST_UNTIL = 27; // 새벽 3시
export function hourLabel(h) {
  h = Number(h);
  if (h === 24) return "자정";
  if (h > 24) return `새벽 ${h - 24}시`;
  return `${h}시`;
}
// 자료 시각("2026-12-19 01") ↔ 밤 시각(25): 다음 날 0~2시 = 24~26
export function nightKey(night, h) {
  const d = new Date(night + "T12:00:00Z");
  if (h >= 24) d.setUTCDate(d.getUTCDate() + 1);
  return `${d.toISOString().slice(0, 10)} ${String(h % 24).padStart(2, "0")}`;
}

// 업종 [사장님 말 12-18 "식당과 술집은 나누는게 맞을꺼같아 … 식당은 11시 넘어서까지 이용은 안할꺼같아"]
//   maxUntil = 연장해도 여기까지(식당·카페 23시, 술집 새벽 3시). 원가율·시간당 비용은 처음 넣어 두는 예시 값(가게가 고침)
export const KINDS = {
  식당: { label: "식당", maxUntil: 23, costRate: 35, hourCost: 26000, close: 21 },
  카페: { label: "카페", maxUntil: 23, costRate: 35, hourCost: 26000, close: 21 },
  술집: { label: "술집", maxUntil: LAST_UNTIL, costRate: 35, hourCost: 26000, close: 24 },
};
export function kindOf(k) {
  const s = String(k || "");
  if (KINDS[s]) return s;
  if (/주점|술|바|호프|포차|이자카야|펍/.test(s)) return "술집";
  if (/카페|디저트|커피/.test(s)) return "카페";
  return "식당";
}

// 본전선(12-18 새로 — 사장님이 예전 식을 이해 못 함):
//   예상 매출(h) = 평소 마감 전 1시간 매출 × (내일 h시 예상 인원 ÷ 평소 마감 전 1시간 인원)
//   내일 h시 예상 인원 = 평소 h시 인원 × 지수/100  → "사람이 빠지는 만큼 매출도 준다"
//   남는 돈(h) = 예상 매출 − 재료비(예상 매출 × 원가율) − 한 시간 더 열 때 드는 돈(알바·전기·가스)
export function breakeven(store, hourlyIndex, base = {}) {
  const kind = kindOf(store.kind);
  const K = KINDS[kind];
  const last = Number(store.lastHourSales) || 0;
  const rate = Math.min(Math.max(Number(store.costRate ?? K.costRate) || 0, 0), 100) / 100;
  const hourCost = Number(store.hourCost ?? K.hourCost) || 0;
  const close = Number(store.usualClose) || K.close;
  const ref = Number(base[close - 1]) || null; // 평소 마감 전 1시간 인원
  const hours = Object.keys(hourlyIndex).map(Number).sort((a, b) => a - b);
  const rows = hours.map((h) => {
    const idx = hourlyIndex[h];
    const b = Number(base[h]) || null;
    const crowd = idx == null || !b || !ref ? null : Math.round((b * idx / 100) / ref * 100);
    const sales = crowd == null ? null : Math.round(last * crowd / 100);
    const food = sales == null ? null : Math.round(sales * rate);
    const profit = sales == null ? null : sales - food - hourCost;
    return { hour: h, label: hourLabel(h), index: idx, crowd, sales, food, cost: hourCost, profit, allowed: h < K.maxUntil };
  });
  // 원래 닫는 시각부터 이어서 남는 시간까지만 연장(중간에 손해 나거나 업종 한계면 거기서 닫음)
  let until = close, total = 0;
  for (const r of rows) {
    if (r.hour < close) continue;
    if (!r.allowed || r.profit == null || r.profit <= 0) break;
    until = r.hour + 1;
    total += r.profit;
  }
  return { kind, rows, close, maxUntil: K.maxUntil, recommend: until > close, until: Math.min(until, K.maxUntil), total };
}

export const PLEDGE_MIN = 5; // 같은 상권 5곳 이상 동의하면 성립(기획안 4-3 주: 시범 뒤 3·5·7곳으로 확정)
export const PLEDGE_DEADLINE = "전날 21:00"; // A안(팀 결정 12-16): 약속을 전날로 당겨야 그 결과로 발주·근무를 정할 수 있음

export const PLEDGE_MIN_UNTIL = 23; // 최소 연장 시각(사장님 12-19): 가게마다 연장 시각이 달라도 5곳 모두 23시까지는 열어야 성립, 그 뒤는 가게마다 자유

// 약속 성립 = 같은 상권에서 '최소 연장 시각까지' 열기로 한 가게가 min곳 이상(until 없는 옛 기록은 23시로 봄)
export function pledgeStatus(stores, areaId, min = PLEDGE_MIN, minUntil = PLEDGE_MIN_UNTIL) {
  const yes = stores.filter((s) => s.area === areaId && s.pledged && (s.until == null || Number(s.until) >= minUntil));
  return { count: yes.length, need: Math.max(min - yes.length, 0), formed: yes.length >= min, stores: yes, minUntil };
}

// 성적표: 시간마다 예보 구간과 실제 구간이 같으면 맞힘
export function scorecard(forecastByHour, actualByHour) {
  const rows = Object.keys(forecastByHour).map(Number).sort((a, b) => a - b).map((h) => {
    const f = forecastByHour[h], a = actualByHour?.[h];
    const fb = bucket(f), ab = bucket(a);
    return { hour: h, forecast: f, actual: a ?? null, fb: fb.label, ab: a == null ? "기록 없음" : ab.label,
             hit: a == null || f == null ? null : fb.key === ab.key, diff: a == null || f == null ? null : a - f };
  });
  const judged = rows.filter((r) => r.hit !== null);
  const hits = judged.filter((r) => r.hit).length;
  return { rows, hits, judged: judged.length, rate: judged.length ? Math.round(hits / judged.length * 100) : null };
}

// 하룻밤 성적표: 전날 예보·당일 재확인·단순 예보(늘 평소 = 100)를 실제와 견줌(본선기획안 4-2 5단계)
//   적중 = 구간이 같음 / '높음' 맞힘 = 높음이라 낸 시간 중 실제 높음 / 미리 잡음 = 실제 높음 시간 중 높음이라 낸 시간
export function nightReport(previewIdx = {}, recheckIdx = {}, actualIdx = {}) {
  const hours = [...new Set([...Object.keys(previewIdx || {}), ...Object.keys(recheckIdx || {})].map(Number))].sort((a, b) => a - b);
  const pick = (o, h) => (o?.[h] == null ? null : o[h]);
  const hi = (v) => v != null && bucket(v).key === "high";
  const rows = hours.map((h) => {
    const p = pick(previewIdx, h), r = pick(recheckIdx, h), a = pick(actualIdx, h);
    const same = (f) => (f == null || a == null ? null : bucket(f).key === bucket(a).key);
    return { hour: h, label: hourLabel(h), preview: p, recheck: r, simple: 100, actual: a,
             pb: p == null ? "-" : bucket(p).label, rb: r == null ? "-" : bucket(r).label, ab: a == null ? "기록 없음" : bucket(a).label,
             hitP: same(p), hitR: same(r), hitS: same(100) };
  });
  const score = (key) => {
    const judged = rows.filter((x) => x.actual != null && x[key] != null);
    const said = judged.filter((x) => hi(x[key])), real = judged.filter((x) => hi(x.actual));
    const hits = judged.filter((x) => bucket(x[key]).key === bucket(x.actual).key).length;
    return { judged: judged.length, hits, rate: judged.length ? Math.round(hits / judged.length * 100) : null,
             highSaid: said.length, highRight: said.filter((x) => hi(x.actual)).length,
             actualHigh: real.length, highCaught: real.filter((x) => hi(x[key])).length };
  };
  return { rows, preview: score("preview"), recheck: score("recheck"), simple: score("simple"), judged: rows.filter((x) => x.actual != null).length };
}

// 처음 쓰는 가게의 예상 매출(사장님 12-19): 넣은 시간대 매출 × (그 시간 예상 지수 ÷ 넣은 시간대 실측 지수) — 인원 비율로 비례(breakeven 과 같은 원리), 100원 단위
export function scaleSales(refSales, refIdx, idx) {
  if (refSales == null || refSales === "") return null;   // 매출을 안 넣었으면 계산 없음(빈 글자 → 0 되는 것 막음)
  const s = Number(refSales), r = Number(refIdx) || 100;
  if (!Number.isFinite(s) || idx == null || !Number.isFinite(Number(idx))) return null;
  return Math.round(s * Number(idx) / r / 100) * 100;
}

export function won(n) {
  if (n == null) return "-";
  return (n < 0 ? "−" : "") + Math.abs(n).toLocaleString("ko-KR") + "원";
}
