// node --test test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { guestIndex, adjust, breakeven, pledgeStatus, scorecard, bucket, previewIndex, nightReport, PLEDGE_DEADLINE } from "./lib/core.mjs";
import { parseCity, buildForecast, addActual, buildPreview, fromLog, rowToCity } from "./collect.mjs";
import { buildBaseline, fromRaw } from "./baseline.mjs";

test("지수: 평소와 같은 비율이면 100, 덜 빠지면 100 넘음", () => {
  assert.equal(guestIndex(5000, 10000, 500, 1000), 100);
  assert.equal(guestIndex(6000, 10000, 500, 1000), 120);
  assert.equal(guestIndex(null, 10000, 500, 1000), null);
  assert.equal(guestIndex(5000, 10000, 0, 1000), null);
});

test("보정: 행사 +10(최대 2건), 비 60% 이상 −15", () => {
  assert.equal(adjust(100, { eventsEndingNear: 3 }), 120);
  assert.equal(adjust(100, { rainChance: 70 }), 85);
  assert.equal(adjust(100, { rainChance: 40 }), 95);
  assert.equal(adjust(null, {}), null);
});

test("본전선: 손해 나는 시간에서 멈춤", () => {
  const store = { usualNightSales: 100000, costRate: 40, laborPerHour: 20000, extraPerHour: 5000, usualClose: 21 };
  const r = breakeven(store, { 21: 130, 22: 110, 23: 30 });
  // 21시: 130000*0.6-25000=53000, 22시: 110000*0.6-25000=41000, 23시: 30000*0.6-25000=-7000
  assert.equal(r.until, 23);
  assert.equal(r.total, 94000);
  assert.equal(r.recommend, true);
  const no = breakeven({ ...store, laborPerHour: 90000 }, { 21: 100 });
  assert.equal(no.recommend, false);
});

test("약속: 5곳 이상이면 성립", () => {
  const s = Array.from({ length: 5 }, (_, i) => ({ area: "A", pledged: i < 4 }));
  assert.equal(pledgeStatus(s, "A").formed, false);
  assert.equal(pledgeStatus(s, "A").need, 1);
  s[4].pledged = true;
  assert.equal(pledgeStatus(s, "A").formed, true);
});

test("성적표: 구간이 같으면 맞음, 기록 없으면 판정 안 함", () => {
  const r = scorecard({ 21: 130, 22: 100, 23: 90 }, { 21: 120, 22: 80 });
  assert.equal(r.hits, 1);
  assert.equal(r.judged, 2);
  assert.equal(r.rate, 50);
  assert.equal(bucket(115).key, "high");
});

const FIX = {
  CITYDATA: {
    AREA_NM: "성수카페거리",
    LIVE_PPLTN_STTS: [{ AREA_CONGEST_LVL: "보통", AREA_PPLTN_MIN: "20000", AREA_PPLTN_MAX: "22000", PPLTN_TIME: "2026-12-18 15:00",
      FCST_PPLTN: [{ FCST_TIME: "2026-12-18 21:00", FCST_PPLTN_MIN: "16000", FCST_PPLTN_MAX: "18000" },
                   { FCST_TIME: "2026-12-18 22:00", FCST_PPLTN_MIN: "13000", FCST_PPLTN_MAX: "15000" }] }],
    WEATHER_STTS: [{ FCST24HOURS: [{ FCST_DT: "202612182100", RAIN_CHANCE: "10" }, { FCST_DT: "202612182200", RAIN_CHANCE: "70" }] }],
    EVENT_STTS: [{ EVENT_NM: "행사", EVENT_PERIOD: "2026-12-18~2026-12-20", EVENT_PLACE: "성수" }],
  },
};
const CONF = { night: "2026-12-18", weekday: "fri", nowHour: 15, hours: [21, 22], areas: [{ id: "POI068", label: "성수동카페거리", admCodes: ["1"] }] };

test("수집기: 응답 읽기 → 예보·실제", () => {
  const p = parseCity(FIX);
  assert.equal(p.now, 21000);
  assert.equal(p.fc["2026-12-18 21"], 17000);
  assert.equal(p.rain["2026-12-18 22"], 70);
  const base = { POI068: { 15: 1000, 21: 700, 22: 600 } };
  const fc = buildForecast({ POI068: p }, base, CONF);
  // 21시: (17000/21000)/(700/1000)*100 = 115.6 → 116, 행사 1건 +10 = 126
  assert.equal(fc.areas.POI068.hours[21].rawIndex, 116);
  assert.equal(fc.areas.POI068.hours[21].index, 126);
  // 22시: (14000/21000)/(600/1000)*100=111, 행사 +10, 비 70% −15 = 106
  assert.equal(fc.areas.POI068.hours[22].index, 106);
  const act = addActual({}, fc, { POI068: { ...p, at: "2026-12-18 21:10", now: 14700 } }, base, 21, CONF);
  assert.equal(act.POI068.hours[21].index, 100);
});

test("기준값: 같은 요일 최근 8주 평균, 행정동 합", () => {
  const rows = [
    { day: "20261211", hour: 15, adm: "1", pop: 100 }, { day: "20261211", hour: 15, adm: "2", pop: 50 },
    { day: "20261204", hour: 15, adm: "1", pop: 200 },
    { day: "20261210", hour: 15, adm: "1", pop: 9999 }, // 목요일 → 뺌
    { day: "20261218", hour: 15, adm: "1", pop: 9999 }, // 당일 → 뺌
    { day: "20261002", hour: 15, adm: "1", pop: 9999 }, // 8주 넘음 → 뺌
  ];
  const b = buildBaseline(rows, { ...CONF, areas: [{ id: "A", admCodes: ["1", "2"] }] });
  assert.deepEqual(b.days.A, ["20261204", "20261211"]);
  assert.equal(b.A[15], 175);
});

test("정적판: 브라우저 안 상태만으로 가게 넣기 → 5곳 성립, 출처·수집 기간 표시", async () => {
  const { makeBundle } = await import("./build-static.mjs");
  const { makeView, seedState, upsertStore, setPledge, dataInfo } = await import("./lib/view.mjs");
  const B = makeBundle();
  assert.ok(B.cfg && B.forecast && B.seed);
  const st = seedState(B.seed);
  const r = upsertStore(st, B.cfg, { name: "시험 가게", area: "POI068", usualNightSales: 120000, costRate: 35, laborPerHour: 20000, extraPerHour: 6000, usualClose: 21 });
  assert.ok(r.id);
  assert.equal(upsertStore(st, B.cfg, { name: "", area: "POI068" }).error, "가게 이름과 상권을 넣어 주세요");
  setPledge(st, { id: r.id, pledged: true, until: 23 });
  const v = makeView(B.cfg, B.forecast, B.actuals, st, B.baseline);
  assert.equal(v.areas.find((a) => a.id === "POI068").pledge.formed, true);
  assert.equal(seedState(B.seed).stores.some((s) => s.id === r.id), false); // 씨앗 자료는 안 바뀜
  const info = dataInfo({ madeAt: "2026-12-18T15:02:00", areas: {} },
    { POI068: { samples: [{ at: "2026-12-18 21:00" }, { at: "2026-12-19 00:30" }] } }, { madeFrom: "생활인구 8주 평균" });
  assert.match(info.text, /OA-21285.*12-18 15:02/);
  assert.match(info.text, /12-18 21:00 ~ 12-19 00:30.*2건/);
  assert.match(info.text, /서울특별시·KT/);
});

test("A안: 약속 마감은 전날 21시, 전날 예보 = 평소 100 + 행사·강수 보정(강수 모르면 보정 안 함)", () => {
  assert.equal(PLEDGE_DEADLINE, "전날 21:00");
  assert.equal(previewIndex({}), 100);
  assert.equal(previewIndex({ eventsEndingNear: 2 }), 120);
  assert.equal(previewIndex({ eventsEndingNear: 1, rainChance: 70 }), 95);
  assert.equal(previewIndex({ rainChance: null }), 100);
  const pv = buildPreview({ POI068: parseCity(FIX) }, CONF);
  assert.equal(pv.kind, "preview");
  assert.equal(pv.areas.POI068.hours[21].index, 110); // 행사 1건 +10, 21시 비 10% → 보정 없음
  assert.equal(pv.areas.POI068.hours[22].index, 95);  // 행사 +10, 비 70% −15
  assert.equal(pv.areas.POI068.rainKnown, true);
});

test("하룻밤 성적표: 전날·재확인·단순 예보(늘 100) 비교, '높음' 맞힘·미리 잡음", () => {
  const r = nightReport({ 21: 120, 22: 120, 23: 100 }, { 21: 130, 22: 110, 23: 80 }, { 21: 125, 22: 118, 23: 90 });
  assert.equal(r.judged, 3);
  assert.deepEqual([r.preview.hits, r.preview.highSaid, r.preview.highRight, r.preview.actualHigh, r.preview.highCaught], [3, 2, 2, 2, 2]);
  assert.deepEqual([r.recheck.hits, r.recheck.highCaught], [1, 1]);
  assert.deepEqual([r.simple.hits, r.simple.highSaid, r.simple.highCaught], [1, 0, 0]); // 단순 예보는 '높음'을 못 냄
  const empty = nightReport({ 21: 120 }, {}, {});
  assert.equal(empty.judged, 0);
  assert.equal(empty.preview.rate, null);
});

test("10분 기록(jsonl)으로 전날 예보·당일 재확인·실제를 한 번에", () => {
  const row = (time, now, fcst = [], weather = [], event = []) => ({ got: time.replace(" ", "T"), area: "성수카페거리", time,
    ppl_min: String(now - 1000), ppl_max: String(now + 1000), fcst, weather, event });
  const f = (t, p) => ({ FCST_TIME: t, FCST_PPLTN_MIN: String(p - 1000), FCST_PPLTN_MAX: String(p + 1000) });
  const rows = [
    row("2026-12-17 14:20", 9999),
    row("2026-12-17 15:05", 20000, [], [], [{ EVENT_NM: "행사", EVENT_PERIOD: "2026-12-18~2026-12-18" }]), // 전날 15시에 가장 가까움
    row("2026-12-18 15:10", 21000, [f("2026-12-18 21:00", 17000), f("2026-12-18 22:00", 14000)]),
    row("2026-12-18 21:05", 14700), row("2026-12-18 21:05", 14700), // 같은 자료 시각 두 번 → 한 번만
    row("2026-12-18 21:35", 14700), row("2026-12-18 22:10", 12600),
  ];
  const base = { POI068: { 15: 1000, 21: 700, 22: 600 } };
  const r = fromLog({ POI068: rows }, base, CONF);
  assert.equal(r.preview.madeAt, "2026-12-17 15:05");
  assert.equal(r.preview.areas.POI068.hours[21].index, 110);
  assert.equal(r.forecast.madeAt, "2026-12-18 15:10");
  assert.equal(r.forecast.areas.POI068.hours[21].index, 116); // (17000/21000)/0.7 = 115.6, 행사 없음
  assert.equal(r.actuals.POI068.samples.length, 3);
  assert.equal(r.actuals.POI068.hours[21].index, 100);
  assert.equal(r.actuals.POI068.hours[22].index, 100); // (12600/21000)/0.6
  assert.equal(parseCity(rowToCity(rows[2])).now, 21000);
  assert.equal(fromLog({ POI068: [row("2026-12-10 15:00", 1)] }, base, CONF).forecast, null); // 앞뒤 90분 기록 없으면 비움
});

test("기준값: '26.11. 같은 요일 전부(결정 12-16), 다른 달·다른 요일 뺌 / 예비 여름 자료", () => {
  const rows = [
    { day: "20261106", hour: 15, adm: "1", pop: 100 }, { day: "20261127", hour: 15, adm: "1", pop: 300 },
    { day: "20261127", hour: 15, adm: "2", pop: 100 },
    { day: "20261030", hour: 15, adm: "1", pop: 9999 }, // 10월 → 뺌
    { day: "20261126", hour: 15, adm: "1", pop: 9999 }, // 목요일 → 뺌
    { day: "20261211", hour: 15, adm: "1", pop: 9999 }, // 12월 → 뺌
  ];
  const b = buildBaseline(rows, { ...CONF, baseMonth: "202611", areas: [{ id: "A", admCodes: ["1", "2"] }] });
  assert.deepEqual(b.days.A, ["20261106", "20261127"]);
  assert.equal(b.A[15], 250); // (100 + 400) / 2
  assert.match(b.madeFrom, /'26\.11\. 금요일 2일\(11-06·11-27\)/);
  const raw = { from: "2026-06-06", to: "2026-07-31", data: { 1: { 4: { 15: [100, 200] } }, 2: { 4: { 15: [50] } } } };
  const r = fromRaw(raw, { ...CONF, areas: [{ id: "A", admCodes: ["1", "2"] }] });
  assert.equal(r.A[15], 200); // 150 + 50, 파이썬 요일 4 = 금
  assert.match(r.madeFrom, /예비/);
});

test("화면: 전날 예보로 '내일 연장' 본전선, 재확인 '낮음'이면 일찍 닫기 권함, 가상 가게 표시", async () => {
  const { makeView, seedState } = await import("./lib/view.mjs");
  const cfg = { night: "2026-12-18", areas: [{ id: "A", label: "가" }] };
  const pv = { madeAt: "2026-12-17 15:05", areas: { A: { hours: { 21: { index: 120 }, 22: { index: 120 } } } } };
  const fc = { madeAt: "2026-12-18 15:10", areas: { A: { hours: { 21: { index: 110 }, 22: { index: 30 } } } } };
  const st = seedState({ stores: [{ id: "x", sample: true, area: "A", usualNightSales: 100000, costRate: 40, laborPerHour: 20000, extraPerHour: 5000, usualClose: 21, pledged: true, until: 23 }] });
  const v = makeView(cfg, fc, {}, st, null, pv);
  assert.equal(v.areas[0].lowAt, 22);
  assert.equal(v.stores[0].be.until, 23);  // 전날 예보 120·120 → 23시까지
  assert.equal(v.stores[0].be2.until, 22); // 재확인 22시 30 → 22시부터 손해 → 22시에 닫기
  assert.equal(v.stores[0].sample, true);
  assert.equal(v.previewAt, "2026-12-17 15:05");
  assert.match(v.source, /내일 밤 예보 12-17 15:05.*재확인 12-18 15:10/);
});
