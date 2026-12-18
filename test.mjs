// node --test test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { guestIndex, adjust, breakeven, pledgeStatus, scorecard, bucket, previewIndex, nightReport, PLEDGE_DEADLINE, hourLabel, nightKey, kindOf, scaleSales } from "./lib/core.mjs";

test("처음 쓰는 가게 예상 매출(12-19): 넣은 시간대 매출 × (예상 지수 ÷ 실측 지수), 실측 없으면 100 기준, 100원 단위", () => {
  assert.equal(scaleSales(150000, 119, 139), 175200);   // 150000 × 139/119 = 175210 → 175200
  assert.equal(scaleSales(150000, null, 120), 180000);  // 실측 지수 없음 → 100 기준
  assert.equal(scaleSales(150000, 119, null), null);    // 예상 지수 없음
  assert.equal(scaleSales("", 119, 120), null);
});
import { parseCity, buildForecast, addActual, buildPreview, fromLog, rowToCity, nightHourOf, midnightFix } from "./collect.mjs";
import { buildBaseline, fromRaw } from "./baseline.mjs";

test("자정 보정: 0시 칸이 튀면 23시·1시 중간값, 원래 값은 apiPop·apiIndex에 남김 (12-18)", () => {
  const hours = {
    23: { pop: 15000, rain: 0, index: 120, rawIndex: 120 },
    24: { pop: 13000, rain: 0, index: 170, rawIndex: 170 },
    25: { pop: 8250, rain: 0, index: 117, rawIndex: 117 },
  };
  midnightFix(hours);
  assert.equal(hours[24].rawIndex, 119);
  assert.equal(hours[24].index, 119);
  assert.equal(hours[24].pop, 11625);
  assert.equal(hours[24].apiIndex, 170);
  assert.equal(hours[24].apiPop, 13000);
  assert.equal(hours[24].corrected, "midnight");
  // 1시 칸이 없으면(예보 창이 짧을 때) 손대지 않음
  const h2 = { 23: { pop: 1, rawIndex: 100, index: 100 }, 24: { pop: 1, rawIndex: 170, index: 170 } };
  midnightFix(h2);
  assert.equal(h2[24].index, 170);
});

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

test("본전선(12-18 새 식): 예상 매출 = 마감 전 1시간 매출 × (내일 그 시간 인원 ÷ 평소 마감 전 1시간 인원), 식당은 23시까지", () => {
  const base = { 20: 1000, 21: 800, 22: 600, 23: 400, 24: 300 };
  const shop = { kind: "식당", lastHourSales: 100000, costRate: 40, hourCost: 25000, usualClose: 21 };
  const r = breakeven(shop, { 21: 100, 22: 100, 23: 150 }, base);
  // 21시: 사람 80% → 8만, 재료 3.2만, 비용 2.5만 → 2.3만 / 22시: 60% → 6만 − 2.4만 − 2.5만 = 1.1만 / 23시: 식당 한계
  assert.deepEqual(r.rows.map((x) => x.crowd), [80, 60, 60]);
  assert.deepEqual(r.rows.map((x) => x.profit), [23000, 11000, 11000]);
  assert.equal(r.rows[2].allowed, false);
  assert.equal(r.until, 23);
  assert.equal(r.total, 34000);
  const bar = breakeven({ ...shop, kind: "술집" }, { 21: 100, 22: 100, 23: 150, 24: 100 }, base);
  assert.equal(bar.until, 24); // 술집은 23시(사람 60%)도 남음 → 자정까지, 자정 30% → 손해에서 멈춤
  assert.equal(bar.rows[3].profit, 30000 - 12000 - 25000);
  assert.equal(breakeven({ ...shop, hourCost: 90000 }, { 21: 100 }, base).recommend, false);
  assert.equal(breakeven(shop, { 21: 100 }, {}).rows[0].sales, null); // 평소 인원 모르면 계산 안 함
});

test("밤 시각: 자정 넘으면 24~26, 업종 이름 묶기", () => {
  assert.deepEqual([18, 24, 25, 26, 27].map(hourLabel), ["18시", "자정", "새벽 1시", "새벽 2시", "새벽 3시"]);
  assert.equal(nightKey("2026-12-18", 23), "2026-12-18 23");
  assert.equal(nightKey("2026-12-18", 25), "2026-12-19 01");
  assert.equal(nightKey("2026-12-31", 24), "2027-01-01 00");
  assert.equal(nightHourOf("2026-12-19 01:10", "2026-12-18"), 25);
  assert.equal(nightHourOf("2026-12-19 03:10", "2026-12-18"), null);
  assert.equal(nightHourOf("2026-12-18 21:10", "2026-12-18"), 21);
  assert.deepEqual(["주점", "이자카야", "음식점", "디저트", "술집"].map(kindOf), ["술집", "술집", "식당", "카페", "술집"]);
});

test("약속: 5곳 이상이면 성립", () => {
  const s = Array.from({ length: 5 }, (_, i) => ({ area: "A", pledged: i < 4 }));
  assert.equal(pledgeStatus(s, "A").formed, false);
  assert.equal(pledgeStatus(s, "A").need, 1);
  s[4].pledged = true;
  assert.equal(pledgeStatus(s, "A").formed, true);
});

test("약속: 최소 연장 시각(23시) 전에 닫는 가게는 세지 않음 — 5곳 모두 23시까지는 열어야 성립", () => {
  const s = Array.from({ length: 5 }, (_, i) => ({ area: "A", pledged: true, until: i === 0 ? 22 : 26 }));
  const p = pledgeStatus(s, "A");
  assert.equal(p.minUntil, 23);
  assert.equal(p.count, 4);
  assert.equal(p.formed, false);
  s[0].until = 23;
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
  const r = upsertStore(st, B.cfg, { name: "시험 가게", area: "POI068", kind: "식당", lastHourSales: 120000, costRate: 35, hourCost: 26000, usualClose: 21 });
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
  const st = seedState({ stores: [{ id: "x", sample: true, area: "A", kind: "음식점", lastHourSales: 100000, costRate: 40, hourCost: 25000, usualClose: 21, pledged: true, until: 23 }] });
  const v = makeView(cfg, fc, {}, st, { base: { A: { 20: 1000, 21: 1000, 22: 1000 } } }, pv);
  assert.equal(v.stores[0].kind, "식당");
  assert.equal(v.hourLabels[27], "새벽 3시");
  assert.equal(v.areas[0].base[22], 1000);
  assert.equal(v.areas[0].lowAt, 22);
  assert.equal(v.stores[0].be.until, 23);  // 전날 예보 120·120 → 23시까지
  assert.equal(v.stores[0].be2.until, 22); // 재확인 22시 30 → 22시부터 손해 → 22시에 닫기
  assert.equal(v.stores[0].sample, true);
  assert.equal(v.previewAt, "2026-12-17 15:05");
  assert.match(v.source, /내일 밤 예보 12-17 15:05.*재확인 12-18 15:10/);
});

test("예측 정확도: 예측 가운데 값 vs ±10분 안 실제 가운데 값, 같은 시각 두 번 수집은 한 번만", async () => {
  const { accuracyOf } = await import("./accuracy.mjs");
  const row = (time, min, max, fcst = []) => ({ time, ppl_min: String(min), ppl_max: String(max), fcst });
  const rows = [
    row("2026-12-18 15:00", 900, 1100, [{ FCST_TIME: "2026-12-18 16:00", FCST_PPLTN_MIN: "1050", FCST_PPLTN_MAX: "1150" }, { FCST_TIME: "2026-12-18 18:00", FCST_PPLTN_MIN: "500", FCST_PPLTN_MAX: "700" }]),
    row("2026-12-18 15:00", 900, 1100, [{ FCST_TIME: "2026-12-18 16:00", FCST_PPLTN_MIN: "1050", FCST_PPLTN_MAX: "1150" }]), // 같은 자료 시각 중복
    row("2026-12-18 16:05", 950, 1050),
  ];
  const r = accuracyOf(rows);
  assert.equal(r.n, 1); // 18시는 실제 기록 없음 → 뺌, 중복 줄 뺌
  assert.deepEqual(r.leads[1], { n: 1, err: 10 }); // 예측 1100 vs 실제 1000 → 10%
});

test("실제 가게: 업태 → 식당·술집·카페, 유흥·편의점 뺌, 상호에 술집 낱말이면 술집", async () => {
  const { kindOfUptae } = await import("./stores_fetch.mjs");
  assert.deepEqual(["호프/통닭", "정종/대포집/소주방", "감성주점", "커피숍", "제과점영업", "한식", "경양식", "기타"].map((u) => kindOfUptae(u)),
    ["술집", "술집", "술집", "카페", "카페", "식당", "식당", "식당"]);
  assert.equal(kindOfUptae("기타", "야화 혼술바 성수점"), "술집");
  assert.equal(kindOfUptae("편의점"), null);
  assert.equal(kindOfUptae("유흥주점"), null);
});

test("실제 가게: 중부원점 TM(EPSG:2097) → 위도·경도, 성수 상권 반경 안만", async () => {
  const { tmToWgs84, meters, pickRow } = await import("./stores_fetch.mjs");
  // 인허가 원자료의 한 점(성수동2가 무등산) — 성수동 안(37.54·127.05 근처)에 떨어져야 함
  const ll = tmToWgs84(205222.486515292, 448231.135811849);
  assert.ok(ll[0] > 37.53 && ll[0] < 37.56 && ll[1] > 127.04 && ll[1] < 127.07, String(ll));
  // 원점(200000, 500000) = 북위 38°·동경 127°(Bessel) → WGS84로는 수백 m 안쪽
  assert.ok(meters(tmToWgs84(200000, 500000), [38, 127]) < 500);
  const row = (o) => ({ TRDSTATENM: "영업/정상", SITEWHLADDR: "서울특별시 성동구 성수동1가 1", BPLCNM: "가게", UPTAENM: "한식", ...o });
  const near = pickRow(row({ X: 0, Y: 0 }));
  assert.equal(near, null); // 좌표 없음
  assert.equal(pickRow(row({ TRDSTATENM: "폐업", X: 205222, Y: 448231 })), null);
});

test("사장님 화면(12-18 밤): 캡처·영상 스크립트가 쓰는 자리 유지 + 광고·패키지 칸 + 확장 골목 자료 모양", async () => {
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("./public/index.html", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("./public/app.js", import.meta.url), "utf8");
  for (const t of ["map", "lit", "week", "store", "events-sec", "report", "ads"]) assert.ok(html.includes(`data-tab="${t}"`), t);
  for (const id of ["storeForm", "report-sec", "calendar", "areaCards", "login", "loginForm", "maps", "adsBox", "kindView", "applyBtn", "naverShot", "untilSel"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(js.includes('"moon.ads.v1"') && js.includes('"moon.kind.v1"') && js.includes('id="pledgeBtn"') && js.includes('id="seatbox"'));
  const al = JSON.parse(fs.readFileSync(new URL("./public/alleys.json", import.meta.url), "utf8"));
  for (const a of al.alleys) {
    assert.ok(/^POI\d+$/.test(a.id) && Array.isArray(a.center) && Array.isArray(a.stores), a.id);
    for (const h of ["20", "21", "22", "23"]) assert.ok(a.hours[h] && "index" in a.hours[h], a.id + h);
  }
});

test("행사 밤 연장 약속(12-19 03:45): 몇 시까지 = 30분 단위 23:00~새벽 5:00 한 목록, 기본 = 최소 시각, 행사 밤 최소 = 행사 끝 + 2시간", async () => {
  const fs = await import("node:fs");
  const js = fs.readFileSync(new URL("./public/app.js", import.meta.url), "utf8");
  const src = js.match(/const UNTIL_END = (\d+);\s*\nconst untilSteps = (.+);/);
  assert.ok(src, "untilSteps 목록이 있음");
  const V = { minUntil: 23 };
  const untilSteps = new Function("V", `const UNTIL_END = ${src[1]}; return ${src[2]};`)(V);
  const s = untilSteps(21);
  assert.equal(s[0], 23); assert.equal(s[1], 23.5); assert.equal(s[s.length - 1], 29); assert.equal(s.length, 13);
  assert.equal(untilSteps(24)[0], 25);   // 술집(평소 자정 마감)은 새벽 1시부터
  assert.ok(js.includes("data-biguntil") && js.includes("return untilSteps(close);") && js.includes("const opts = untilSteps(c);"), "행사 카드·#extendUntil·#untilSel 이 같은 목록");
  assert.ok(js.includes("행사 밤은 행사 끝나고 2시간") && js.includes("const bigMinUntil"));   // 12-19 03:50 사장님: 행사 밤 최소 = 행사 끝 + 2시간(23시보다 이르면 23시)
});
