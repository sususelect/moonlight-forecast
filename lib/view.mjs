// 달빛예보 화면 상태 — 노트북 서버(server.mjs)와 인터넷 정적판(브라우저 안) 이 같이 쓰는 순수 함수
// 파일·네트워크를 쓰지 않는다. state = { stores: [...], sales: { 가게id: 원 } }
// 흐름(A안, 팀 결정 12-16): 전날 15시 내일 밤 예보(pv) → 전날 21시까지 '내일 연장' 약속 → 당일 15시 재확인(fc) → 밤 실제(ac) → 하룻밤 성적표
import { breakeven, pledgeStatus, nightReport, bucket, kindOf, hourLabel, KINDS, NIGHT_HOURS, LAST_UNTIL, PLEDGE_MIN, PLEDGE_DEADLINE, PLEDGE_MIN_UNTIL } from "./core.mjs";

export const seedState = (seed) => ({ stores: structuredClone(seed?.stores || []), sales: {} });

const idxOf = (fc, area) => Object.fromEntries(Object.entries(fc?.areas?.[area]?.hours || {}).map(([h, v]) => [h, v.index]));
const night21 = (o) => Object.fromEntries(Object.entries(o).filter(([h]) => Number(h) >= 21));
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : null; };
const hhmm = (s) => (s ? String(s).replace("T", " ").slice(5, 16) : null); // "2026-12-18T15:02:00" → "12-18 15:02"

// 미리 수집한 자료의 출처·수집 기간(대회 규칙: 미리 수집한 데이터는 출처와 수집 기간을 밝힘)
export function dataInfo(fc, ac, baseline, pv, realStores = null) {
  if (!fc || fc.sample) return { sample: true, text: "예시 데이터(화면 확인용으로 지어낸 값) — 실제 수집 전" };
  const ats = Object.values(ac || {}).flatMap((a) => (a.samples || []).map((s) => s.at)).filter(Boolean).sort();
  const parts = [];
  if (pv && !pv.sample) parts.push(`내일 밤 예보 ${hhmm(pv.madeAt)} 기록(행사·강수 보정)`);
  parts.push(`서울시 실시간 도시데이터(OA-21285) 재확인 ${hhmm(fc.madeAt)} 직접 수집`);
  if (ats.length) parts.push(`실제 인구 ${hhmm(ats[0])} ~ ${hhmm(ats.at(-1))} 10분마다 직접 수집(${ats.length}건)`);
  parts.push(`기준값: ${baseline?.madeFrom || "서울 생활인구(OA-23016) 같은 요일·시간대 평균"}, 출처: 서울특별시·KT, 서울시 통신데이터`);
  if (realStores?.fetchedAt) parts.push(`가게·업종: 서울시 일반·휴게음식점 인허가(성동구, ${String(realStores.fetchedAt).slice(0, 10)} 받음)`);
  return { sample: false, text: parts.join(" · ") };
}

// base: 평소 인원(시간별) — bundle 에는 base 칸으로, 서버에서는 baseline.json 그대로
const baseOf = (baseline, area) => Object.fromEntries(Object.entries(baseline?.base?.[area] || baseline?.[area] || {}).map(([h, v]) => [h, Number(v)]));

export function makeView(cfg, fc, ac, state, baseline, pv, realStores = null) {
  const hours = cfg.hours || NIGHT_HOURS;
  const areas = cfg.areas.map((a) => {
    const p = pledgeStatus(state.stores, a.id);
    const actualIdx = Object.fromEntries(Object.entries(ac?.[a.id]?.hours || {}).map(([h, v]) => [h, v.index]));
    const recheck = idxOf(fc, a.id);
    // 재확인에서 21시 이후 '낮음'이 나온 첫 시각 → 그 시각에 닫기 권함(본선기획안 4-2 3단계)
    const lowAt = Object.entries(night21(recheck)).map(([h, v]) => [Number(h), v]).sort((x, y) => x[0] - y[0]).find(([, v]) => v != null && bucket(v).key === "low")?.[0] ?? null;
    const base = baseOf(baseline, a.id);
    return { id: a.id, label: a.label, base: Object.fromEntries(hours.map((h) => [h, base[h] ?? null])), preview: pv?.areas?.[a.id] || null, forecast: fc?.areas?.[a.id] || null,
             pledge: { count: p.count, need: p.need, formed: p.formed }, lowAt,
             report: nightReport(night21(idxOf(pv, a.id)), night21(recheck), actualIdx) };
  });
  const stores = state.stores.map((s) => ({ ...s, kind: kindOf(s.kind),
    be: breakeven(s, idxOf(pv || fc, s.area), baseOf(baseline, s.area)),  // 전날: '내일 연장' 정할 때(전날 예보가 없으면 재확인 값으로)
    be2: fc ? breakeven(s, idxOf(fc, s.area), baseOf(baseline, s.area)) : null, // 당일 15시 재확인
    salesAfter: state.sales[s.id] ?? null }));
  const info = dataInfo(fc, ac, baseline, pv, realStores); // realStores = bundle.realStores(있으면)
  return { night: cfg.night, sample: !!fc?.sample, madeAt: fc?.madeAt || null, previewAt: pv?.madeAt || null,
           source: info.text, min: PLEDGE_MIN, minUntil: PLEDGE_MIN_UNTIL, deadline: PLEDGE_DEADLINE, hours,
           hourLabels: Object.fromEntries([...hours, LAST_UNTIL].map((h) => [h, hourLabel(h)])), kinds: KINDS, areas, stores, realStores };
}

// 가게 넣기·고치기. 잘못된 입력이면 { error } 를 돌려줌
export function upsertStore(state, cfg, b, rand = Math.random) {
  const name = String(b.name || "").trim().slice(0, 20);
  if (!name || !cfg.areas.some((a) => a.id === b.area)) return { error: "가게 이름과 상권을 넣어 주세요" };
  let s = state.stores.find((x) => x.id === b.id);
  if (!s) { s = { id: "s" + Date.now().toString(36) + Math.floor(rand() * 1e4), sample: false, x: 30 + rand() * 25, y: 76 + rand() * 10, /* 새 가게는 지도 아래쪽 빈 곳(예시 가게 이름과 안 겹치게) */ pledged: false }; state.stores.push(s); }
  const kind = kindOf(b.kind), K = KINDS[kind];
  Object.assign(s, { name, area: b.area, kind,
    lastHourSales: num(b.lastHourSales, 0, 1e8) ?? 0, costRate: num(b.costRate, 0, 100) ?? K.costRate,
    hourCost: num(b.hourCost, 0, 1e7) ?? K.hourCost, usualClose: Math.min(num(b.usualClose, 18, 26) ?? K.close, K.maxUntil - 1) });
  return { id: s.id };
}

export function setPledge(state, b) {
  const s = state.stores.find((x) => x.id === b.id);
  if (!s) return { error: "가게 없음" };
  s.pledged = !!b.pledged;
  // 연장 시각은 최소 연장 시각(23시) 이상, 업종 상한 이하 — 5곳 모두 23시까지는 여는 것이 약속 조건
  s.until = b.pledged ? Math.min(Math.max(num(b.until, 19, LAST_UNTIL) ?? PLEDGE_MIN_UNTIL, PLEDGE_MIN_UNTIL), 29) : null; // 12-19 04:3x 사장님 03:45 "23시 이후도 가능하게": 약속 시각은 업종 계산 상한(식당 23시)과 따로, 새벽 5시까지
  return {};
}

export function setSales(state, b) {
  if (!state.stores.some((x) => x.id === b.id)) return { error: "가게 없음" };
  state.sales[b.id] = num(b.sales, 0, 1e9);
  return {};
}
