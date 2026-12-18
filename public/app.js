import * as core from "/lib/core.mjs";
import { makeView, seedState, upsertStore, setPledge, setSales } from "/lib/view.mjs";

// ── 지도 키(사장님 계정으로 발급 — 지어내지 않음). 네이버가 우선, 없으면 카카오, 둘 다 없으면 OpenStreetMap(Leaflet) ──
const NAVER_MAP_CLIENT_ID = "wvnbyf37za"; // 네이버 클라우드 플랫폼 Maps 'Client ID'(ncpKeyId) — 등록 도메인에 배포 주소를 넣어야 함
const KAKAO_JS_KEY = "";        // 카카오 개발자 'JavaScript 키' — 플랫폼 > Web 사이트 도메인에 배포 주소를 넣어야 함
// 네이버 영업시간 바꾸는 법(오른쪽 고정 단추·안내창이 이 값으로 그림) — 조사 뒤 채움, img 가 없거나 못 불러오면 예시 화면(HTML)으로
const NAVER_GUIDE = {
  url: "https://new.smartplace.naver.com/",
  help: "https://help.naver.com/service/30026/contents/20380?osType=PC",
  deadline: "전날 밤 9시",
  note: "네이버 공식 안내: 영업시간 변경은 최대 1일 이내 검색에 반영",
  desc: "전날 밤 9시까지 신청 · 네이버 공식 안내상 반영 최대 1일이라 신청하면서 바로 바꿔 주세요",
  steps: ["스마트플레이스 로그인 → 내 업체 고르기", "정보 수정 → 업체정보 → ‘휴무일, 영업시간’", "‘임시 영업 일정’에 날짜와 여는·닫는 시각 넣기", "미리보기 확인 → ‘저장하기’ 꼭 누르기"],
  warn: "네이버 예약을 쓰면 예약 시간은 따로 바꿔야 해요",
  img: "",   // 확인된 실제 화면 그림 없음 → 예시 화면(HTML)만
};

// 화면 순서 [사장님 말 12-18]: ① 내일 밤 시간대별 예보(+이유) ② 내일 연장 가게·지도 ③ 이번 주 예보·연장 신청 가게 수 ④ 우리 가게 얼마 벌까 ⑤ 행사 날 함께 열기(events.js)
// 골목(성수동카페거리·뚝섬역)은 나열하지 않고 맨 위 필터 하나로 [사장님 말 12-18]

const { bucket, won } = core;
// 03:05 사장님: 24를 넘는 마감(우야꼬 새벽 1시 등)이 "25시"로 안 보이게 — 24 → "24시(자정)", 25~ → "새벽 N시". 화면의 usualClose·until 글자는 모두 이 함수로
const HL = (h) => { h = Number(h); if (!Number.isFinite(h)) return "-"; const H = Math.floor(h), m = Math.round((h - H) * 60); if (m) return `${H >= 24 ? `새벽 ${H - 24}시` : `${H}시`} ${m}분`; return h === 24 ? "24시(자정)" : h > 24 ? `새벽 ${h - 24}시` : `${h}시`; };
// 몇 시까지 고르는 목록(12-19 03:45 사장님): 네이버 영업시간과 같은 30분 단위, 23:00 ~ 새벽 5:00. '내일 밤 연장 신청'(#extendUntil)·예상 매출(#untilSel)·행사 밤 약속이 모두 이 목록을 씀
const UNTIL_END = 29;
const untilSteps = (close) => { const out = []; for (let h = Math.max(Number(close) + 1 || 0, Number(V?.minUntil) || 23); h <= UNTIL_END; h += 0.5) out.push(h); return out; };
const UNTIL_WHY = "최소 시각 — 행사 밤은 행사 끝나고 2시간(끝난 손님이 2차로 골목에 머무는 시간, 23시보다 이르면 23시) · 평상시는 23시(21~22시에 닫던 식당이 1~2시간 더 여는 시각, 손익분기점 안) · 그 뒤는 가게마다 새벽까지 고름";
// 12-19 03:50 사장님: 행사 밤 최소 = 행사 끝나고 2시간(23시보다 이르면 23시)
const bigEndH = (e) => { const m = String(e?.endTime || "").match(/(\d{1,2}):(\d{2})/); if (!m) return null; let h = Number(m[1]) + Number(m[2]) / 60; if (h < 6) h += 24; return h; };
const bigMinUntil = (e) => { const base = Number(V?.minUntil) || 23, end = bigEndH(e); return end == null ? base : Math.max(base, Math.ceil((end + 2) * 2) / 2); };
const kindOf = core.kindOf || ((k) => (/주점|술/.test(k || "") ? "술집" : /카페/.test(k || "") ? "카페" : "식당"));
const KINDS = core.KINDS || { 식당: { maxUntil: 23, costRate: 35, hourCost: 26000, close: 21 }, 카페: { maxUntil: 23, costRate: 35, hourCost: 26000, close: 21 }, 술집: { maxUntil: 27, costRate: 35, hourCost: 26000, close: 24 } };
const NIGHT = core.NIGHT_HOURS || [18, 19, 20, 21, 22, 23, 24, 25, 26];
const EAT_END = KINDS.식당?.maxUntil ?? 23;      // 식당·카페 마감선
const BAR_END = KINDS.술집?.maxUntil ?? 27;      // 술집 마감선
const CLOSE_OPTS = { 식당: [20, 21, 22], 카페: [20, 21, 22], 술집: [22, 23, 24, 25] };
const KIND_ORDER = ["식당", "카페", "술집"];
// 상권 가운데(자료에 없을 때 쓰는 값: 성수카페거리 = 연무장길 일대, 뚝섬역 = 역 앞)
const CENTER_FALLBACK = { POI068: [37.5432, 127.0559], POI025: [37.5474, 127.0473] };

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DOW = "일월화수목금토";
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
const dowOf = (s) => DOW[new Date(s + "T12:00:00").getDay()];
const mdw = (s) => `${s.slice(5)}(${dowOf(s)})`;
let V = null;
let myId = localStorage.getItem("moon.store") || null;
let AREA = localStorage.getItem("moon.area") || null;   // 맨 위 골목 필터

// 두 가지로 돈다: 노트북 서버(/api, 여러 휴대폰이 같은 상태) / 인터넷 정적판(bundle.json, 보는 사람 브라우저마다 따로 — 로그인 없음)
let B = null;      // 정적판 자료 { cfg, forecast, actuals, preview, seed, baseline, realStores }
let REAL = [];     // 영업 중인 실제 가게(서울시 인허가) — 골목별 가게 수(참여율의 분모)
let CENTERS = {};
let CAL = null;    // calendar.json — 날짜별 손님 지수(실측·시뮬레이션(예정))와 이유
let HOL = [];      // holidays.json — 공휴일(특일 정보 API로 갱신)
let BIG = null;    // big-events.json — 예정 대형 행사(③ 대형 행사 탭). 없거나 비면 "예정 대형 행사 없음"
let EVT = [];      // events.json — 성수 행사(팝업·전시·축제) 끝나는 시각
const LS = "moon.state.v2";
const loadLocal = () => { try { return JSON.parse(localStorage.getItem(LS)) || seedState(B.seed); } catch { return seedState(B.seed); } };
async function detectMode() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") || "").includes("json")) { loadExtras(null); return; }
  } catch {}
  B = await (await fetch("/bundle.json", { cache: "no-store" })).json();
  loadExtras(B);
}
async function loadExtras(b) {
  if (!b) { try { const r = await fetch("/bundle.json", { cache: "no-store" }); if (r.ok) b = await r.json(); } catch {} }
  if (!b) return;
  REAL = Array.isArray(b.realStores) ? b.realStores : Array.isArray(b.realStores?.stores) ? b.realStores.stores : [];
  const cs = b.realStores?.areas || {};
  for (const a of b.cfg?.areas || []) {
    const c = cs[a.id]?.center || a.center || (a.lat && a.lng ? [a.lat, a.lng] : null);
    if (c) CENTERS[a.id] = Array.isArray(c) ? c : [c.lat, c.lng];
  }
  if (V) renderLit();
}
const getJson = async (u) => { try { const r = await fetch(u, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; } };
async function loadSide() {
  const [c, h, e, x, bg] = await Promise.all([getJson("/calendar.json"), getJson("/holidays.json"), getJson("/events.json"), getJson("/alleys.json"), getJson("/big-events.json")]);
  CAL = c; HOL = h?.days || []; EVT = e?.events || []; BIG = bg && Array.isArray(bg.events) ? bg : null;
  ALLEYS = Array.isArray(x?.alleys) ? x : null;
  for (const a of ALLEYS?.alleys || []) if (Array.isArray(a.center) && a.center.length === 2) CENTERS[a.id] = a.center;
}
// ── 확장 골목(alleys.json, 행사장 옆 골목 8곳 + 시장 1곳) — 사장님 화면에서도 고를 수 있음. 숫자는 모두 (예정), 가게는 가상 ──
let ALLEYS = null;
const xAlley = () => (AREA && ALLEYS?.alleys?.find((a) => a.id === AREA)) || null;   // 지금 고른 골목이 확장 골목이면 그 자료
const areaId = () => (xAlley() ? AREA : curArea()?.id);
const xDay = () => (/^\d{4}-\d{2}-\d{2}/.test(ALLEYS?.madeAt || "") ? ALLEYS.madeAt.slice(0, 10) : V?.night);
const X_LABEL = "확장 골목(예정) — 행사장 옆 · 오늘 밤 기준";
function localApi(path, data) {
  const st = loadLocal();
  const mk = (s) => makeView(B.cfg, B.forecast, B.actuals, s, B.baseline, B.preview, B.realStores);
  if (path === "/api/state") return mk(st);
  if (path === "/api/reset") { localStorage.removeItem(LS); return mk(seedState(B.seed)); }
  const r = path === "/api/store" ? upsertStore(st, B.cfg, data) : path === "/api/pledge" ? setPledge(st, data) : setSales(st, data);
  if (r.error) throw new Error(r.error);
  // 우리 가게 고르기 칩의 좌표(lat·lng)를 가게에 붙임 → 지도 핀이 그 자리에(정적판; 서버판은 moon.pos.v1 로 보완)
  if (path === "/api/store" && Number(data.lat) && Number(data.lng)) { const s = st.stores.find((x) => x.id === r.id); if (s) Object.assign(s, { lat: Number(data.lat), lng: Number(data.lng) }); }
  localStorage.setItem(LS, JSON.stringify(st));
  const v = mk(st);
  return path === "/api/store" ? v.stores.find((x) => x.id === r.id) : v;
}
async function api(path, data) {
  if (B) return localApi(path, data);
  const r = await fetch(path, data ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
// ── 시연 로그인(사장님 관리자 화면) — 실제 인증 없음, 값은 이 기기에만. 캡처·영상(자동 브라우저)과 ?demo 는 바로 들어감 ──
const LOGIN = "moon.login.v1";
const loginInfo = () => { try { return JSON.parse(localStorage.getItem(LOGIN)); } catch { return null; } };
function showWho() {
  const L = loginInfo(), w = $("#who"); if (!w) return;
  w.hidden = !L;
  if (L) { w.innerHTML = `<span>${esc(L.shop || "사장님")}</span><button type="button" id="logout">로그아웃</button>`; $("#logout").onclick = () => { localStorage.removeItem(LOGIN); gate(); }; }
}
// 로그인 = 실제 가게 사장 계정으로 들어온 것으로 가정(12-19, 사장님) — 기본 라온 석갈비, 로그인 막에서 3곳 중 고름. 가게 이름·업종·좌표는 자동
const SHOPS = [
  { name: "라온 석갈비", kind: "식당", close: 21, lat: 37.545727, lng: 127.054301, area: "POI068" },
  { name: "노비아 에 노비오", kind: "식당", close: 21, lat: 37.543452, lng: 127.054155, area: "POI068" },
  { name: "메종 성수돈", kind: "식당", close: 21, lat: 37.543184, lng: 127.052081, area: "POI068" },
];
const shopOf = (name) => SHOPS.find((s) => s.name === name) || SHOPS[0];
function gate() {
  const auto = navigator.webdriver || /[?&]demo\b/.test(location.search);
  if (auto && !loginInfo()) localStorage.setItem(LOGIN, JSON.stringify({ shop: SHOPS[0].name, at: new Date().toISOString(), auto: true }));
  const L = loginInfo(), box = $("#login");
  box.hidden = !!L; document.body.classList.toggle("locked", !L);
  if (!L) setTimeout(() => box.querySelector("button[type=submit]")?.focus(), 50);
  showWho();
}
$("#loginForm").onsubmit = async (e) => {
  e.preventDefault();
  const shop = shopOf(e.target.shop?.value);
  localStorage.setItem(LOGIN, JSON.stringify({ shop: shop.name, at: new Date().toISOString() }));
  gate(); toast(`${shop.name} 사장님, 어서 오세요`);
  if (V) { await ensureMyStore(); render(); }
};
gate();
// 로그인한 가게를 ④ 신청 가게로 고정: 아직 없으면 자동으로 넣고(이름·업종·마감 21시·좌표), 다른 가게로 다시 로그인하면 그 가게로 바꿈
async function ensureMyStore() {
  const L = loginInfo(); if (!L || !V) return;
  const shop = shopOf(L.shop);
  const me = V.stores.find((s) => s.id === myId);
  if (me && me.name === shop.name) return;
  if (me && !SHOPS.some((s) => s.name === me.name)) return;   // 사장님이 직접 고친 이름은 그대로 둠
  const a = V.areas.find((x) => x.id === shop.area) || V.areas[0];
  const data = { id: me ? me.id : null, name: shop.name, kind: shop.kind, area: a.id, usualClose: shop.close, lat: shop.lat, lng: shop.lng, lastHourSales: 150000, refSales: 150000 };
  try {
    const s = await api("/api/store", data);
    myId = s.id; localStorage.setItem("moon.store", myId);
    const pos = loadPos(); pos[myId] = [shop.lat, shop.lng]; localStorage.setItem(POS, JSON.stringify(pos));
    const calc = loadCalc(); if (!calc.target) localStorage.setItem(CALC, JSON.stringify({ refSales: 150000, refHour: null, target: V.night, until: null }));
    V = await api("/api/state");
  } catch (err) { console.error(err); }
}

// ── 새벽 여유좌석: 연장 약속한 가게가 여유·조금·만석을 누르면 손님용 화면(/guest.html)에 바로 보임 ──
const SEATS = "moon.seats.v1";   // { "<storeId>": { level, at, name, area, kind, until } } — 정적 시연판은 이 기기에만
const loadSeats = () => { try { return JSON.parse(localStorage.getItem(SEATS)) || {}; } catch { return {}; } };
const SEAT_LV = [["여유", "🟢", "자리 넉넉"], ["조금", "🟡", "몇 자리"], ["만석", "🔴", "자리 없음"]];
const hm = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Seoul" }); };
const seatAge = (iso) => (Date.now() - new Date(iso).getTime()) / 60000;
const seatBadge = (id) => {
  const s = loadSeats()[id]; if (!s) return "";
  const lv = SEAT_LV.find((x) => x[0] === s.level) || SEAT_LV[0];
  return `<span class="seat ${s.level === "만석" ? "full" : s.level === "조금" ? "few" : "ok"}${seatAge(s.at) > 30 ? " old" : ""}">${lv[1]} ${s.level} · ${hm(s.at)} 갱신</span>`;
};
function seatBox(me, until) {
  const cur = loadSeats()[me.id];
  return `<div class="seatbox" id="seatbox">
    <b>새벽 여유좌석 알리기</b>
    <small>연장영업 중(23시 이후) 지금 자리 상황을 한 번 누르면 손님용 화면에 '${HL(until)}까지 · 여유'처럼 바로 떠요. 30분이 지나면 흐리게 보여요.</small>
    <div class="seat-btns" role="group" aria-label="지금 자리 상황">${SEAT_LV.map(([lv, ic, t]) => `<button type="button" data-lv="${lv}" class="${cur?.level === lv ? "on" : ""}" aria-pressed="${cur?.level === lv}">${ic} ${lv}<small>${t}</small></button>`).join("")}</div>
    <div class="seat-now">${cur ? `<span class="sn-l">지금 손님 화면</span>${seatBadge(me.id)}` : "아직 안 알렸어요"} <a href="/guest.html" target="_blank" rel="noopener">손님 화면에서 보기 ↗</a></div>
  </div>`;
}
// ④의 #seatbox 와 오른쪽 패널의 #mySeat 이 같은 저장값(SEATS)을 씀 — 한쪽을 누르면 render()로 양쪽 갱신
function bindSeat(me, until, root = "#seatbox") {
  document.querySelectorAll(`${root} [data-lv]`).forEach((b) => b.onclick = () => {
    const all = loadSeats();
    all[me.id] = { level: b.dataset.lv, at: new Date().toISOString(), name: me.name, area: me.area, kind: kindOf(me.kind), until: me.until || until };
    localStorage.setItem(SEATS, JSON.stringify(all));
    toast(`손님 화면에 '${b.dataset.lv}'로 보여요 (${hm(all[me.id].at)} 갱신)`);
    render();
  });
}

function toast(msg) {
  const t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 2800);
}

// ── 글자 도우미 ──
const t5 = (s) => (!s ? "-" : String(s).replace("T", " ").slice(5, 16));
const nw = (s) => `<span class="nw">${s}</span>`;
const tagName = (s) => esc(s.name);   // 12-18 밤, 사장님: 실제 서비스처럼 — ' · 가상' 꼬리표 안 붙임
const man = (n) => {                       // 145000 → "14.5만", 6000 → "6천"
  if (n == null) return "-";
  const a = Math.abs(n), sg = n < 0 ? "−" : "";
  if (a >= 10000) return sg + (Math.round(a / 1000) / 10).toString().replace(/\.0$/, "") + "만";
  if (a >= 1000) return sg + (Math.round(a / 100) / 10).toString().replace(/\.0$/, "") + "천";
  return sg + a.toLocaleString("ko-KR");
};
const vsUsual = (idx) => {
  if (idx == null) return "자료 없음";
  const d = idx - 100;
  return d > 0 ? `평소보다 ${d}% 많음` : d < 0 ? `평소보다 ${-d}% 적음` : "평소와 같음";
};
const shortH = (h) => (h === 24 ? "0시" : h > 24 ? `${h - 24}` : h === NIGHT[0] ? `${h}시` : `${h}`);
const nightPeak = (o) => Object.entries(o?.hours || {}).map(([h, v]) => [Number(h), v?.index])
  .filter(([h, v]) => h >= 21 && h <= 23 && v != null) // 큰 숫자 = 저녁 21~23시 최고(발표 장표와 같은 기준), 새벽은 그래프로
  .reduce((m, [h, v]) => (!m || v > m.index ? { hour: h, index: v } : m), null);

// ── 골목 필터(페이지 전체 공통) ──
// 확장 골목을 고른 동안엔 '실측 골목' 자리(계산기·성적표)에 내 가게 골목 → 없으면 첫 골목을 씀
const curArea = () => V.areas.find((x) => x.id === AREA) || V.areas.find((x) => x.id === V.stores.find((s) => s.id === myId)?.area) || V.areas[0];
function renderAreaBar() {
  const f = $("#areaFilter");
  if (!f.children.length) {
    // 골목 고르기 하나로(12-18 밤, 사장님 말): 실측 2곳(실시간 점) 먼저, 확장 8곳은 (예정) — 모두 같은 라디오(events.js '다른 골목'도 이 라디오를 누름)
    f.innerHTML = V.areas.map((a) => `<label class="live"><input type="radio" name="areaF" value="${a.id}"><span><i class="rt" aria-label="실시간"></i>${esc(a.label)}</span></label>`).join("")
      + (ALLEYS ? ALLEYS.alleys.map((a) => `<label class="xa"${a.why ? ` title="기준 행사: ${esc(a.why)}"` : ""}><input type="radio" name="areaF" value="${esc(a.id)}"><span>${esc(a.short || a.label)}<small>(예정)</small>${a.why ? `<small class="xw">· ${esc(String(a.why).split(" · ")[0].slice(0, 16))}</small>` : ""}</span></label>`).join("") : "");
    f.onchange = (e) => { if (e.target?.value) setArea(e.target.value); };
  }
  const x = xAlley(), cur = areaId();
  f.querySelectorAll("input").forEach((i) => {
    i.checked = i.value === cur;
    if (i.checked && f.scrollWidth > f.clientWidth) { const l = i.closest("label"); f.scrollLeft = Math.max(0, l.offsetLeft - f.clientWidth / 2 + l.offsetWidth / 2); }
  });
  if (x) { const t = `${x.label} · ${x.gu || ""} · 확장 골목(예정) · 오늘 밤 기준${x.why ? ` · 기준 행사: ${x.why}` : ""}`; $("#abNote").textContent = t; $("#abNote").title = t; return; }
  const a = curArea();
  const cnt = REAL.filter((r) => r.area === a.id).length;
  $("#abNote").textContent = `내일 = ${mdw(V.night)} 밤${cnt ? ` · 이 골목 영업 중 음식점 ${cnt}곳` : ""}`;
}
function setArea(id) {
  if (!V.areas.some((a) => a.id === id) && !ALLEYS?.alleys?.some((a) => a.id === id)) return;
  AREA = id; localStorage.setItem("moon.area", id);
  window.dispatchEvent(new CustomEvent("moon:area", { detail: id }));   // 행사 구역(events.js)도 같은 골목으로
  MAP?.center(centerOf(id));
  render();
}
const fitBar = () => document.documentElement.style.setProperty("--hh", ($("header.site")?.offsetHeight || 64) + "px");
addEventListener("resize", fitBar);

// ── 어느 예보를 기준으로 쓸지(12-18 밤, 사장님 "예상이 다 100"): 당일 15시 재확인(forecast)을 먼저, 없으면 전날 15시 예보(preview) ──
// 전날 예보가 행사·비 소식 전에 만들어져 전 시간 100이면 '정보 없음'으로 보여 주고 그래프의 점선 막대는 그리지 않음
const mainFc = (a) => (a.forecast?.hours ? a.forecast : a.preview) || null;
const fcLabel = (a) => (a.forecast?.hours ? "당일 15시 재확인" : "전날 15시 예보");
const flatPreview = (a) => { const hs = Object.values(a?.preview?.hours || {}); return hs.length > 0 && a.preview.rainKnown === false && hs.every((x) => x?.index === 100); };

// ── 이유(왜 그날·그 시간에 사람이 많을지) — 공휴일·요일·연말·행사·날씨·인구 예측 ──
const firstTime = (s) => { const m = String(s || "").match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) + Number(m[2]) / 60 : null; };
const endLabel = (s) => String(s || "").split(" · ")[0].replace(/\(확인 중\)/, "").trim();
const eventsOn = (date, areaId) => EVT.filter((e) => e.area === areaId && e.start <= date && date <= e.end && !(e.closed || []).includes(date));
const holOf = (date) => HOL.find((h) => h.date === date);
const calDay = (date) => CAL?.days?.find((d) => d.d === date.slice(5)) || null;
const calIdx = (date, a) => { const d = calDay(date), i = CAL?.areas?.indexOf(a.label) ?? -1; return d && i >= 0 ? d.v[i] : null; };

function reasonsFor(date, a, withForecast) {
  const out = [];
  const d = new Date(date + "T12:00:00"), w = d.getDay();
  const hol = holOf(date), next = holOf(addDays(date, 1));
  if (hol) out.push(["공휴일", `${hol.name} — 쉬는 날이라 저녁 나들이 손님이 늘어요`]);
  else if (next) out.push(["공휴일 전날", `다음 날이 ${next.name}이라 늦게까지 모여요`]);
  if (w === 5) out.push(["요일", "금요일 밤 — 주말 앞 저녁 모임"]);
  else if (w === 6) out.push(["요일", "토요일 밤 — 낮 나들이 손님이 저녁까지"]);
  else if (w === 0) out.push(["요일", "일요일 밤 — 다음 날 출근이라 일찍 빠져요"]);
  if (d.getMonth() === 11 && d.getDate() >= 15) out.push(["연말", "연말 모임 주간"]);
  const evs = eventsOn(date, a.id);
  if (evs.length) {
    const late = evs.slice().sort((x, y) => (firstTime(y.endTime) ?? 0) - (firstTime(x.endTime) ?? 0))[0];
    const mega = evs.filter((e) => e.size === "mega");
    out.push(["행사", `근처 행사 ${evs.length}건${mega.length ? `(큰 행사 ${esc(mega[0].name)})` : ""} · 가장 늦게 끝나는 곳 ${esc(late.name)} ${esc(endLabel(late.endTime))}`]);
  }
  const fc = withForecast ? mainFc(a) : null;
  if (fc?.hours) {
    const hs = Object.values(fc.hours);
    const rain = Math.max(...hs.map((x) => x.rain ?? 0));
    const cut = Math.max(0, ...hs.map((x) => (x.rawIndex ?? x.index) - x.index));
    out.push(["날씨", rain >= 40 ? `비 올 확률 최고 ${rain}% — 비가 오면 덜 나와서 최대 ${cut}점 낮춰 반영` : `${rain ? `비 올 확률 ${rain}% 이하` : "비 소식 없음"} — 날씨 영향은 작아요${cut ? `(최대 ${cut}점 낮춰 반영)` : ""}`]);
  } else {
    const cd = calDay(date);
    if (cd?.why && !/^평소$/.test(cd.why)) out.push(["메모", esc(cd.why)]);
  }
  return out;
}
const reasonList = (rs) => rs.length ? `<ul class="why-list">${rs.map(([k, t]) => `<li><b>${esc(k)}</b><span>${t}</span></li>`).join("")}</ul>` : "";

// 시간별 이유: 행사가 끝나는 시각, 비 보정, 자정 뒤 술집만
function hourNotes(a) {
  const fc = mainFc(a), notes = {};
  const add = (h, t) => { (notes[h] ||= []).push(t); };
  const evs = eventsOn(V.night, a.id);
  const byH = {};
  for (const e of evs) { const t = firstTime(e.endTime); if (t != null) { const h = Math.floor(t); (byH[h] ||= []).push(e); } }
  for (const [h, list] of Object.entries(byH)) add(Number(h), `행사 ${list.length}곳이 문 닫음(${esc(list[0].name)}${list.length > 1 ? " 등" : ""}) → 골목으로 흘러나옴`);
  for (const [h, x] of Object.entries(fc?.hours || {})) { const c = (x.rawIndex ?? x.index) - x.index; if (c > 0 && x.rain >= 30) add(Number(h), `비 올 확률 ${x.rain}% → ${c}점 낮춤`); }
  add(24, "자정부터는 술집만 계산(식당·카페는 23시까지)");
  return Object.entries(notes).map(([h, t]) => [Number(h), t]).filter(([h]) => kvHours().includes(h)).sort((x, y) => x[0] - y[0]);
}

// ── 예보 그래프(첫 화면·예보 카드 공용) ──
// ── 식당·카페 / 술집 보기(12-18 밤, 사장님 말): 보이는 시간·계산 기본 업종·지도 가게를 업종에 맞춤. 자료 숫자는 그대로 ──
const KV_LS = "moon.kind.v1";   // "eat" | "bar"
const kvDefault = () => { const me = V?.stores?.find((s) => s.id === myId); return me && kindOf(me.kind) === "술집" ? "bar" : "eat"; };
const kv = () => { const v = localStorage.getItem(KV_LS); return v === "bar" || v === "eat" ? v : kvDefault(); };
const kvHours = () => (V?.hours || NIGHT).filter((h) => kv() === "bar" || h <= EAT_END);
const KV_TXT = () => (kv() === "bar" ? "술집 보기 — 술집을 위에, 식당·카페는 흐리게" : "식당·카페 보기 — 식당·카페를 위에, 술집은 흐리게");
const kvMatch = (kind) => (kv() === "bar" ? kindOf(kind) === "술집" : kindOf(kind) !== "술집");
function renderKindView() {
  const box = $("#kindView"); if (!box) return;
  const k = kv();
  box.querySelectorAll("[data-kv]").forEach((b) => { const on = b.dataset.kv === k; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  $("#kvHint").textContent = k === "bar" ? `술집은 보통 이미 늦게 열어요 — 손님 화면에 '이미 여는 곳'으로 보여요 · 18시~${HL(26)}까지 보여요` : `식당·카페 기준 · 18~${EAT_END}시만 보여요(그 뒤엔 밥 손님이 거의 없어요)`;
  if (!box.dataset.bound) {
    box.dataset.bound = "1";
    box.querySelectorAll("[data-kv]").forEach((b) => b.onclick = () => {
      localStorage.setItem(KV_LS, b.dataset.kv);
      // 아직 가게를 안 넣었으면 계산기 업종 기본값도 같이(가게를 넣은 뒤엔 그 가게 업종을 씀)
      if (!V.stores.some((s) => s.id === myId)) {
        const kind = b.dataset.kv === "bar" ? "술집" : "식당";
        document.querySelectorAll('#storeForm [name="kind"]').forEach((x) => (x.checked = x.value === kind));
        syncKind(KINDS[kind].close);
      }
      render();
    });
  }
}

function chart(a, legend) {
  const hours = kvHours(), bar = kv() === "bar";
  const flat = flatPreview(a), pv = flat ? {} : (a.preview?.hours || {}), rc = a.forecast?.hours || {};
  const vals = hours.flatMap((h) => [pv[h]?.index, rc[h]?.index]).filter((v) => v != null);
  const top = Math.max(150, ...vals) * 1.1;
  const pct = (v) => (v == null ? 0 : Math.max(v, 4) / top * 100);
  const n = hours.length, eatAt = bar ? hours.indexOf(EAT_END) : -1;
  const hasPop = hours.some((h) => rc[h]?.pop != null);
  const cols = hours.map((h) => {
    const p = pv[h]?.index, r = rc[h]?.index, k = r == null ? "none" : bucket(r).key, pop = rc[h]?.pop;
    const tip = `${HL(h)} · 지수 ${r ?? "-"}(평소 같은 시각 = 100)${pop != null ? ` · 예상 인구 ${Number(pop).toLocaleString("ko-KR")}명` : ""}`;
    return `<div class="col${h >= 24 ? " dawn" : ""}" title="${esc(tip)}">
      <div class="bars">
        <i class="pv" style="height:${pct(p)}%" title="전날 예보 ${p ?? "-"}"></i>
        <i class="rc ${k}" style="height:${pct(r)}%"><em>${r ?? ""}</em></i>
      </div>
      <div class="xl${h >= 24 ? " dawn" : ""}">${shortH(h)}${hasPop ? `<span class="pp">${pop != null ? man(pop) : "-"}</span>` : ""}</div>
    </div>`;
  }).join("");
  const dawn = hours.some((h) => h >= 24);
  return `<div class="chart${hasPop ? " withpop" : ""}" style="--n:${n}" role="img" aria-label="${esc(a.label)} 시간별 예보, 평소 같은 시각 = 100">
      <div class="plot">
        ${eatAt >= 0 ? `<div class="zone" style="left:${eatAt / n * 100}%"><span>술집만 · ${HL(BAR_END)}까지</span></div>` : ""}
        <div class="base" style="bottom:calc(${hasPop ? 40 : 26}px + (100% - ${hasPop ? 62 : 48}px) * ${100 / top})"><span>100</span></div>
        <div class="cols">${cols}</div>
      </div>
      <div class="legend">${legend || `<span><i class="rc"></i>당일 15시 재확인</span>${flat ? `<span class="pv-none">전날 예보: 정보 없음(행사·비 소식 전이라 평소 100)</span>` : `<span><i class="pv"></i>전날 15시 예보</span>`}`}<span class="basekey"><i></i>점선 = 평소 같은 시각(100)</span>${hasPop ? `<span>막대 아래 = 예상 인구(명)</span>` : ""}${bar ? `<span class="eat"><i></i>식당·카페는 ${HL(EAT_END)}까지</span>` : ""}</div>
      ${dawn ? `<p class="dawn-note"><i></i>새벽 0~2시(예정) — 숫자보다 막대 아래 예상 인구를 보세요</p>` : ""}
    </div>`;
}
const moons = (count, min) => Array.from({ length: min }, (_, i) => `<i class="${i < count ? "on" : ""}"></i>`).join("");
const pledgeLine = (a) => `<div class="pledge ${a.pledge.formed ? "ok" : ""}">
    <div class="moons" aria-hidden="true">${moons(a.pledge.count, V.min)}</div>
    <div><b>${a.pledge.formed ? `약속 성립 — ${a.pledge.count}곳 모두 최소 시각 이상 함께 엽니다` : `내일 함께 연장 ${a.pledge.count}/${V.min}곳`}</b>
    <small>${a.pledge.formed ? "최소 시각 = 평상시 23시 · 행사 밤은 행사 끝 + 2시간 · 그 뒤는 가게마다 · 이 결과로 발주·근무를 정하세요" : `${a.pledge.need}곳 더 모이면 성립(5곳 모두 최소 시각 이상) · 마감 ${esc(V.deadline)}`}</small></div>
  </div>`;

// ── 첫 화면 카드 ──
function renderHero() {
  if (!$("#heroCard")) return;   // 12-18 밤: 첫 화면의 예보 카드는 ①과 겹쳐서 뺌(사장님 말) — 예보는 ① 한 곳에만
  const x = xAlley();
  if (x) return renderXHero(x);
  const a = curArea();
  if (!a) return;
  const main = nightPeak(a.forecast) || nightPeak(a.preview), b = bucket(main?.index);
  $("#heroCard").innerHTML = `
    <div class="hc-top"><h2>내일 밤 손님 예보</h2><span class="hc-area">${esc(a.label)}</span></div>
    <div class="hc-num"><b class="${b.key}">${main?.index ?? "-"}</b>
      <div><strong>${vsUsual(main?.index)}</strong><small>${main ? `저녁 ${HL(main.hour)} 기준 · 평소 같은 요일 = 100` : ""}</small></div></div>
    ${chart(a)}`;
}

// ── ① 내일 밤 시간대별 예보 ──
function renderForecast() {
  const x = xAlley();
  if (x) return renderXForecast(x);
  const a = curArea();
  const pp = nightPeak(a.preview), rp = nightPeak(a.forecast);
  const main = rp || pp, mb = bucket(main?.index);
  const pb = bucket(pp?.index), rb = bucket(rp?.index);
  const hn = hourNotes(a);
  $("#areaCards").innerHTML = `<article class="card area wide">
      <div class="fc-grid">
        <div>
          <div class="ahead"><h3>${esc(a.label)} · ${mdw(V.night)} 밤</h3><span class="pill ${mb.key}">${mb.label}</span></div>
          <div class="hero-n">
            <div class="num ${mb.key}">${main?.index ?? "-"}</div>
            <div class="say"><strong>${vsUsual(main?.index)}</strong><small>${main ? `저녁 21~23시 중 ${HL(main.hour)} 최고` : ""}</small></div>
          </div>
          <div class="two">
            <div><small>전날 15시 예보</small><b>${pp?.index ?? "-"}</b>${flatPreview(a) ? `<span class="pill sm">정보 없음</span>` : `<span class="pill sm ${pb.key}">${pb.label}</span>`}</div>
            <div><small>당일 15시 재확인</small><b>${rp?.index ?? "-"}</b><span class="pill sm ${rb.key}">${rb.label}</span></div>
          </div>
          <h4 class="why-h">이렇게 보는 이유</h4>
          ${reasonList(reasonsFor(V.night, a, true))}
        </div>
        <div>
          ${chart(a)}
          ${hn.length ? `<h4 class="why-h">시간별로 보면</h4><ul class="hnotes">${hn.map(([h, t]) => `<li><b>${HL(h)}</b><span>${t.join(" · ")}</span></li>`).join("")}</ul>` : ""}
          ${a.lowAt != null ? `<div class="warn">${HL(a.lowAt)}부터 '낮음' — 약속한 가게도 ${HL(a.lowAt)}에 닫기를 권해요</div>` : ""}
          ${a.preview && a.preview.rainKnown === false ? `<div class="note">전날엔 내일 밤 비 소식을 몰라 보정하지 않았어요</div>` : ""}
        </div>
      </div>
    </article>`;
}

// ── 확장 골목(예정): 첫 화면 카드·① 예보 ──
const xPseudo = (x) => ({ id: x.id, label: x.label, preview: null, forecast: { hours: x.hours || {} } });
const X_LEGEND = `<span><i class="rc"></i>오늘 밤 지수(예정)</span>`;
function renderXHero(x) {
  if (xNoFc(x)) { $("#heroCard").innerHTML = `<div class="hc-top"><h2>오늘 밤 손님 예보(예정)</h2><span class="hc-area">${esc(x.label)}</span></div><p class="xwait">${xWaitLine(x)}</p>${x.why ? `<p class="xwhy">기준 행사: ${esc(x.why)}</p>` : ""}`; return; }
  const main = nightPeak(x), b = bucket(main?.index);
  $("#heroCard").innerHTML = `
    <div class="hc-top"><h2>오늘 밤 손님 예보(예정)</h2><span class="hc-area">${esc(x.label)}</span></div>
    <div class="hc-num"><b class="${b.key}">${main?.index ?? "-"}</b>
      <div><strong>${vsUsual(main?.index)}</strong><small>${main ? `저녁 ${HL(main.hour)} 기준 · 평소 같은 요일 = 100 · 확장 골목(예정)` : "확장 골목(예정)"}</small></div></div>
    ${chart(xPseudo(x), X_LEGEND)}`;
}
function xReasons(x) {
  const out = [];
  if (x.nowPop) out.push(["지금 인구", `${esc(x.nowAt || "")} 약 ${Number(x.nowPop).toLocaleString("ko-KR")}명${x.congest ? ` · ${esc(x.congest)}` : ""}`]);
  const evs = eventsOn(xDay(), x.id), n = evs.length || (x.events || []).length;
  out.push(["행사", n ? `근처 행사 ${n}건${evs[0] ? ` · 예: ${esc(evs[0].name)}` : ""}` : "오늘 확인된 근처 행사 없음"]);
  if (x.rain) out.push(["날씨", esc(x.rain)]);
  if (x.why) out.push(["기준 행사", esc(x.why)]);
  return out;
}
// 03:28 사장님: 시간별 지수가 전부 비어 있는 확장 골목(서울시 예측은 지금부터 12시간만 → 밤 예보는 18시 이후) — 깨지지 않게 한 줄 + 기준 행사
const xNoFc = (x) => !Object.values(x.hours || {}).some((v) => v && v.index != null);
const xWaitLine = (x) => `오늘 밤 예보는 18시 이후 받음(예정)${x.nowPop ? ` · 지금 인구 약 ${Number(x.nowPop).toLocaleString("ko-KR")}명${x.nowAt ? `(${esc(x.nowAt)})` : ""}` : ""}${x.congest ? ` · 혼잡도 ${esc(x.congest)}` : ""}`;
function renderXForecast(x) {
  if (xNoFc(x)) {
    $("#areaCards").innerHTML = `<article class="card area wide xcard xwait-card">
      <p class="xflag">${esc(X_LABEL)}</p>
      ${x.why ? `<p class="xwhy">기준 행사: ${esc(x.why)}</p>` : ""}
      <div class="ahead"><h3>${esc(x.label)} · 오늘 밤</h3><span class="pill none">예보 전</span></div>
      <p class="xwait">${xWaitLine(x)}</p>
      <h4 class="why-h">이렇게 보는 이유</h4>
      ${reasonList(xReasons(x))}
    </article>`;
    return;
  }
  const main = nightPeak(x), mb = bucket(main?.index);
  const hs = (ALLEYS.hours || NIGHT).filter((h) => x.hours?.[h] && kvHours().includes(h));
  const rows = hs.map((h) => { const v = x.hours[h]; return `<li><b>${HL(h)}</b><span>${v.index == null ? "지난 시각·자료 없음" : `지수 ${v.index}(예정)`}${v.pop ? ` · 예측 약 ${Number(v.pop).toLocaleString("ko-KR")}명` : ""}${v.usual ? ` / 평소 약 ${(Math.round(v.usual / 100) * 100).toLocaleString("ko-KR")}명` : ""}</span></li>`; }).join("");
  $("#areaCards").innerHTML = `<article class="card area wide xcard">
      <p class="xflag">${esc(X_LABEL)}</p>
      ${x.why ? `<p class="xwhy">기준 행사: ${esc(x.why)}</p>` : ""}
      <div class="fc-grid">
        <div>
          <div class="ahead"><h3>${esc(x.label)} · 오늘 밤</h3><span class="pill ${mb.key}">${mb.label}</span></div>
          <div class="hero-n">
            <div class="num ${mb.key}">${main?.index ?? "-"}</div>
            <div class="say"><strong>${vsUsual(main?.index)}</strong><small>${main ? `저녁 21~23시 중 ${HL(main.hour)} 최고(예정)` : "아직 계산 전"}</small></div>
          </div>
          <h4 class="why-h">이렇게 보는 이유</h4>
          ${reasonList(xReasons(x))}
        </div>
        <div>
          ${chart(xPseudo(x), X_LEGEND)}
          ${rows ? `<h4 class="why-h">시간별로 보면</h4><ul class="hnotes">${rows}</ul>` : ""}
        </div>
      </div>
    </article>`;
}
const xSeat = (s) => (s.seat ? `<span class="seat ${s.seat === "만석" ? "full" : s.seat === "조금" ? "few" : "ok"}">${(SEAT_LV.find((l) => l[0] === s.seat) || SEAT_LV[0])[1]} ${esc(s.seat)}</span>` : "");
const xName = (s) => esc(String(s.name || "").replace(/^예시\s*/, ""));   // 확장 골목 자료의 '예시 ' 머리말은 화면에 안 보이게(12-19 사장님)
const xStoreInfo = (s, x) => `<b>${xName(s)}</b><span>${esc(kindOf(s.kind))} · ${esc(x.label)}</span>${s.until ? `<span class="on">오늘 ${HL(s.until)}까지 연장(예정)</span>` : ""}${s.seat ? `<span>새벽 자리 ${xSeat(s)}</span>` : ""}<small>확장 골목(예정)</small>`;
const xNote = (what) => `<div class="xnote"><b>${what}은 성수 2곳에서 먼저 — 확장 골목은 시범 뒤</b><span>지금 고른 골목은 확장 골목(예정)이에요. 실측 골목으로 바꿔 보세요.</span><div class="xgo">${V.areas.map((a) => `<button type="button" class="btn line sm" data-xgo="${esc(a.id)}">${esc(a.label)} 보기</button>`).join("")}</div></div>`;
const bindXGo = (root) => root?.querySelectorAll("[data-xgo]").forEach((b) => b.onclick = () => setArea(b.dataset.xgo));

// ── 날짜별 연장 신청 가게(내일 = 약속, 그 밖의 날 = 행사 날 동의·우리 가게 날짜 동의) ──
const WK = "moon.week.v1";   // { "YYYY-MM-DD": [ {id,name,kind,area,until} ] } — 정적 시연판은 이 기기에만
const loadWeek = () => { try { return JSON.parse(localStorage.getItem(WK)) || {}; } catch { return {}; } };
function pledgesOn(date, a) {
  const m = new Map();
  if (date === V.night) for (const s of V.stores.filter((x) => x.area === a.id && x.pledged)) m.set(s.name, { name: s.name, kind: kindOf(s.kind), sample: s.sample });
  try {
    const st = JSON.parse(localStorage.getItem("moon.events.v1")) || {};
    for (const [k, list] of Object.entries(st)) {
      const [eid, d] = k.split("|"); if (d !== date) continue;
      const ev = EVT.find((e) => e.id === eid); if (!ev || ev.area !== a.id) continue;
      for (const s of list || []) m.set(s.name, { name: s.name, kind: kindOf(s.kind), sample: s.sample });
    }
  } catch {}
  for (const s of (loadWeek()[date] || []).filter((x) => x.area === a.id)) m.set(s.name, { name: s.name, kind: kindOf(s.kind) });
  return [...m.values()];
}
const kindCount = (list) => Object.fromEntries(KIND_ORDER.map((k) => [k, list.filter((s) => s.kind === k).length]));

// ── ③ 이번 주 예보와 연장 신청 가게 ──
function renderCalendar() {
  // ② 이번 주: 고른 골목(확장 골목 포함)의 날짜별 예보 + 그날 그 골목 주요 행사(다른 골목 행사는 안 보임)
  const x = xAlley(), id = areaId(), a = x ? null : curArea();
  if (!x && !CAL) { $("#calendar").innerHTML = `<p class="note">이번 주 예보를 불러오지 못했어요</p>`; return; }
  const days = Array.from({ length: 10 }, (_, i) => addDays(V.night, i));
  const cell = (v) => { if (v == null) return `<span class="dot none">-</span>`; const b = bucket(v); return `<span class="dot ${b.key}">${v}</span>`; };
  const evLine = (evs) => {
    if (!evs.length) return `<span class="ev-none">이 골목엔 이날 행사가 없어요</span>`;
    const top = evs.slice().sort((p, q) => (p.size === "mega" ? -1 : 0) - (q.size === "mega" ? -1 : 0) || (firstTime(q.endTime) ?? 0) - (firstTime(p.endTime) ?? 0)).slice(0, 2);
    return `<ul class="wk-ev">${top.map((e) => `<li>${e.size === "mega" ? "<b>큰 행사</b> " : ""}${esc(e.name)}${endLabel(e.endTime) ? ` <small>· ${esc(endLabel(e.endTime))} 끝남</small>` : ""}</li>`).join("")}${evs.length > 2 ? `<li class="more">외 ${evs.length - 2}건 — ③ 주요 행사에서</li>` : ""}</ul>`;
  };
  const rows = days.map((date) => {
    const cd = x ? null : calDay(date);
    const v = x ? null : date === V.night ? (nightPeak(a.forecast) || nightPeak(a.preview))?.index ?? calIdx(date, a) : calIdx(date, a);
    const hol = holOf(date), evs = eventsOn(date, id);
    const why = x ? "" : [hol && !(cd?.why || "").includes(hol.name.slice(0, 2)) ? `${hol.name} 공휴일` : "", cd?.why || ""].filter(Boolean).join(" · ");
    const list = x ? [] : pledgesOn(date, a), kc = kindCount(list), n = list.length;
    return `<tr class="${cd?.kind || "none"}${hol ? " hol" : ""}${date === V.night ? " tmr" : ""}">
      <td class="dd">${date === V.night ? "<em>내일</em>" : ""}${mdw(date)}${cd?.kind === "sim" ? "<sup>예정</sup>" : ""}</td>
      <td class="ix">${cell(v)}</td>
      <td class="why" data-l="이유">${x ? "" : `<span class="wk-why">${esc(why) || "평소"}</span>`}</td>
      <td class="evs" data-l="주요 행사">${evLine(evs)}</td>
      <td class="pk">${x ? `<span class="none">시범 뒤</span>` : date !== V.night ? `<span class="none">추후 개발</span>` : n ? `<b class="${n >= V.min ? "ok" : ""}">${n}곳${n >= V.min ? " 성립" : ""}</b><span>${KIND_ORDER.map((k) => (kvMatch(k) ? `<em>${k} ${kc[k]}</em>` : `${k} ${kc[k]}`)).join(" · ")}</span>` : `<span class="none">아직 없음</span>`}</td>
    </tr>`;
  }).join("");
  const label = x ? x.label : a.label;
  $("#calendar").innerHTML = `${x ? `<p class="xflag">확장 골목(예정) — 날짜별 손님 예보·연장 신청은 성수 2곳에서 먼저, 여기선 그 골목 행사만 보여요</p>` : ""}
    <div class="table-scroll"><table class="caltab week five"><thead><tr><th>날짜</th><th>손님 지수</th><th>이유</th><th>주요 행사</th><th>연장 신청 가게</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="note">${esc(label)}${x ? "" : ` · ${kv() === "bar" ? "술집 보기 — 자정 뒤(새벽 0~2시) 흐름은 ① 내일 밤 그래프에서 보세요" : "식당·카페 보기 — 23시까지 장사 기준"}<br>손님 지수 = 저녁 21~23시 최고값(평소 같은 요일 = 100) · 연장 신청은 지금 내일 밤만 받아요 · 다른 날짜는 추후 개발`}</div>`;
}

// ── ④ 예상 매출 계산기(12-18 밤, 사장님 말: 원가·인건비·남는 돈 빼고 매출만) ──
// 시간별 예상 매출 = 평소 밤 한 시간 매출(사장님 입력) × 그 시간 예상 손님 지수 ÷ 100 → 늦게 열 시간만 더함(예정)
const CALC = "moon.calc.v1";   // { refSales, refHour, target, until } — refHour = 넣은 매출의 시간대(지난밤 실측 지수가 있는 시간), 예전 칸(hourCost·costRate)은 있어도 안 씀
const SALES = "moon.sales.v1"; // 연장영업 한 날과 매출 기록 [{date, area, until, sales, expected}] — 다음 예상 매출 추천의 재료(처음 쓰는 가게는 빈 상태)
const loadSales = () => { try { const a = JSON.parse(localStorage.getItem(SALES)); return Array.isArray(a) ? a : []; } catch { return []; } };
// 지난밤 실측 지수가 있는 시간대(성적표의 실제 칸) → "21~22시 · 실측 지수 119"
const refSlots = (a) => (a?.report?.rows || []).filter((r) => r.actual != null).map((r) => ({ hour: r.hour, idx: r.actual }));
function syncRefHour(keep) {
  const sel = $("#refHourSel"); if (!sel || !V) return;
  const slots = refSlots(curArea());
  const prev = Number(keep ?? sel.value);
  sel.innerHTML = slots.length ? slots.map((s) => `<option value="${s.hour}">${HL(s.hour)}~${HL(s.hour + 1)} · 지수 ${s.idx}</option>`).join("") : `<option value="">평소 밤 한 시간(지수 100 기준)</option>`;
  sel.value = slots.some((s) => s.hour === prev) ? String(prev) : slots.length ? String(slots[0].hour) : "";
  const h = $("#refHourHint"); if (h) h.textContent = slots.length ? "지난밤 실측 손님 지수가 있는 시간대예요 · 그때 손님 수와 내일 예상 손님 수의 비율로 계산" : "아직 지난밤 실측이 없어 평소(100) 기준으로 계산해요";
}
const loadCalc = () => { try { const o = JSON.parse(localStorage.getItem(CALC)); return o && typeof o === "object" ? o : {}; } catch { return {}; } };
function curKind() { return $('#storeForm input[name="kind"]:checked')?.value || "식당"; }
function syncKind(keepClose) {
  const k = curKind(), K = KINDS[k], sel = $("#closeSel");
  const prev = Number(keepClose ?? sel.value);
  const opts = CLOSE_OPTS[k];
  sel.innerHTML = opts.map((h) => `<option value="${h}">${HL(h)}</option>`).join("");
  sel.value = String(opts.includes(prev) ? prev : K.close);
  $("#kindHint").textContent = k === "술집" ? `술집은 ${HL(BAR_END)}까지 계산해요` : `식당·카페는 ${HL(EAT_END)}까지만 계산해요 — 그 뒤엔 밥 손님이 거의 없어요`;
  syncUntil();
}
// 최소 연장 시각(12-19 00:00, 사장님 "최소연장시간을 설정하는 게 낫지 않아?"): 약속 성립 = 같은 골목 5곳이 모두 이 시각까지는 여는 것(그 뒤는 가게마다). view.mjs 가 V.minUntil 로 내려 줌, 없으면 23
const MIN_UNTIL = () => Number(V?.minUntil) || 23;
// 몇 시까지 늦게 열지: max(평소 마감 + 1시간, 최소 연장 시각) ~ 업종 마감선
function syncUntil(keep) {
  const sel = $("#untilSel"); if (!sel) return;
  const c = Number($("#closeSel").value), maxU = KINDS[curKind()]?.maxUntil ?? EAT_END, minU = MIN_UNTIL();
  const prev = Number(keep ?? sel.value);
  const opts = untilSteps(c);
  sel.innerHTML = opts.length ? opts.map((h) => `<option value="${h}">${HL(h)}까지</option>`).join("") : `<option value="${c}">더 늦게 열지 않음</option>`;
  sel.value = String(opts.includes(prev) ? prev : opts.length ? opts[opts.length - 1] : c);
  const hint = $("#untilHint"); if (hint) hint.textContent = `약속은 5곳 모두 최소 시각(평상시 23시 · 행사 밤은 행사 끝 + 2시간) 이상 여는 게 조건이에요 · 더 늦게는 가게마다`;
}
function syncTarget(keep) {
  const sel = $("#targetSel"); if (!V) return;
  const a = curArea(), prev = keep ?? sel.value;
  const days = Array.from({ length: 7 }, (_, i) => addDays(V.night, i));
  // 신청 가능 날짜는 내일 하루만(12-19, 사장님) — 다른 날짜는 disabled + "(추후 개발)"
  sel.innerHTML = days.map((d, i) => {
    const v = i === 0 ? (nightPeak(a.forecast) || nightPeak(a.preview))?.index : calIdx(d, a);
    return `<option value="${d}"${i > 0 ? " disabled" : ""}>${mdw(d)} · 지수 ${v ?? "-"}${i > 0 ? "(예정) (추후 개발)" : ""}${holOf(d) ? " · " + holOf(d).name : ""}</option>`;
  }).join("");
  sel.value = days[0];
}
const untilOf = (me, calc) => { const K = KINDS[kindOf(me.kind)], close = Number(me.usualClose) || K.close; return Math.min(Math.max(Number(calc?.until) || K.maxUntil, close + 1, MIN_UNTIL()), K.maxUntil); };

// 내일 = 당일 15시 재확인 시간별 예보(없으면 전날 15시 예보), 그 밖의 날 = 이번 주 달력의 그날 지수를 모든 시간에(예정)
function estimate(calc, a) {
  const kind = kindOf(calc.kind), K = KINDS[kind], close = Number(calc.usualClose) || K.close, maxU = K.maxUntil;
  const until = Math.min(Math.max(Number(calc.until) || maxU, close + 1, MIN_UNTIL()), maxU);   // 최소 연장 시각(23시)보다 이르게는 안 잡음
  const refSales = Math.max(0, Number(calc.refSales) || 0);
  const tmr = calc.target === V.night;
  const dayIdx = tmr ? null : calIdx(calc.target, a) ?? 100;
  const idxAt = (h) => (tmr ? (a.forecast?.hours?.[h]?.index ?? a.preview?.hours?.[h]?.index ?? null) : dayIdx);
  // 처음 쓰는 가게(12-19): 넣은 시간대의 실측 지수(refIdx)를 기준으로 비례 — 예상 매출(h) = 넣은 매출 × (h시 예상 지수 ÷ 실측 지수)
  const slot = refSlots(a).find((s) => s.hour === Number(calc.refHour)) || refSlots(a)[0] || null;
  const refHour = slot?.hour ?? null, refIdx = slot?.idx ?? 100;
  const refPop = refHour != null && a.base?.[refHour] ? Math.round(a.base[refHour] * refIdx / 100) : null;
  const rows = []; let total = 0;
  for (const h of NIGHT.filter((x) => x >= close && x < until)) {
    const idx = idxAt(h), usual = a.base?.[h];
    const pop = tmr && a.forecast?.hours?.[h]?.pop != null ? a.forecast.hours[h].pop : idx != null && usual ? Math.round(usual * idx / 100) : null;
    const sales = core.scaleSales ? core.scaleSales(refSales, refIdx, idx) : (idx != null ? Math.round(refSales * idx / refIdx / 100) * 100 : null);
    if (sales != null) total += sales;
    rows.push({ hour: h, idx, pop, sales });
  }
  return { kind, close, maxU, until, refSales, refHour, refIdx, refPop, tmr, rows, total, canExtend: close < maxU };
}
function hourRows(e) {
  const max = Math.max(1, ...e.rows.map((r) => r.sales || 0));
  return e.rows.map((r) => `<div class="hr in">
      <div class="hl">${HL(r.hour)}<small>~${HL(r.hour + 1)}</small></div>
      <div class="hb"><i class="plus" style="width:${r.sales ? r.sales / max * 100 : 0}%"></i></div>
      <div class="hv plus">${r.sales == null ? "-" : man(r.sales)}</div>
      <div class="hf">손님 지수 <b>${r.idx ?? "-"}</b> · 예상 유동인구 <b>${r.pop != null ? Number(r.pop).toLocaleString("ko-KR") + "명" : "-"}</b></div>
    </div>`).join("") || `<p class="note">이 업종은 평소 마감 뒤로 더 계산하지 않아요</p>`;
}

// 네이버와 정식 연동 전 임시: 사장님이 스마트플레이스에서 직접 '임시 영업시간'을 바꾸도록 바로가기 + 넣을 문구 복사
const placeBox = (text) => `<div class="copy place-go">
    <div>지도 앱 '임시 영업시간'에 넣을 문구<b id="placeText" class="place-text">${esc(text)}</b></div>
    <div class="go-row"><button type="button" class="ghost" id="copyPlace">문구 복사</button>
      <a class="btn gold sm" href="${esc(NAVER_GUIDE.url)}" target="_blank" rel="noopener">네이버 스마트플레이스에서 영업시간 바꾸기 ↗</a></div>
  </div>`;

// 내일 연장 약속(④의 #pledgeBtn 과 오른쪽 '내일 밤 연장 영업 신청'이 같이 씀) — 손님 화면(guest)은 moon.state.v2 를 읽음
// 취소는 가능(12-19 사장님, 위약금 없음): 취소하면 같은 골목 가게들에 알림 — 5곳→4곳이면 '보류' 알림. 못 열게 되면 '대타 구함'으로 같은 골목 미신청 가게에 요청
const CANCEL_TXT = "취소하면 같은 골목 가게들에<br>알림이 가요";
function subFor(areaLabel, date) { addNote(areaLabel, `같은 골목 미신청 가게에 대타 요청을 보냈어요 (${mdw(date || V.night)} 밤) — 대타가 들어오면 5곳이 유지돼요`); render(); }
// 약속 이행률: 연장영업 기록(moon.sales.v1)에서 매출을 넣은 날 = 연 날. 처음 쓰는 가게는 "아직 기록 없음"
function keepRate(me) { const rs = loadSales().filter((r) => r.store === me.id || !r.store); if (!rs.length) return null; return { kept: rs.filter((r) => Number(r.sales) > 0).length, total: rs.length }; }
async function pledgeTomorrow(me, on, until) {
  if (!!me.pledged === !!on) return;
  const a = V.areas.find((x) => x.id === me.area) || curArea();
  const before = a.pledge.formed;
  V = await api("/api/pledge", { id: me.id, pledged: on, until });
  const now = V.areas.find((x) => x.id === me.area)?.pledge;
  noteChange(a.label, mdw(V.night), before, !!now?.formed, now?.count ?? 0);
  if (!on && before === !!now?.formed) toast("내일 밤 연장 신청을 취소했어요");
}

// ── 성립 알림(12-19 00:00, 사장님 "5개 가게가 합의했으면 알림이 가야 할 거 아니야") — 약속이 성립·보류로 바뀌면 먼저 동의한 사장님들께 카카오톡 알림톡·문자 ──
// 정적판: 기록만(moon.notes.v1 배열 [{at, area, text, via}]) — 실제 발송은 서버 연동 뒤
const NOTES = "moon.notes.v1", NOTIFY = "moon.notify.v1";   // notify = { kakao:true, sms:true }
const loadNotes = () => { try { const a = JSON.parse(localStorage.getItem(NOTES)); return Array.isArray(a) ? a : []; } catch { return []; } };
const loadNotify = () => { try { const o = JSON.parse(localStorage.getItem(NOTIFY)); return o && typeof o === "object" ? { kakao: o.kakao !== false, sms: o.sms !== false } : { kakao: true, sms: true }; } catch { return { kakao: true, sms: true }; } };
const viaText = () => { const n = loadNotify(); return [n.kakao ? "카카오톡 알림톡" : "", n.sms ? "문자" : ""].filter(Boolean).join("·") || "알림(꺼짐)"; };
function addNote(area, text) {
  const all = loadNotes(); all.unshift({ at: new Date().toISOString(), area, text, via: viaText() });
  localStorage.setItem(NOTES, JSON.stringify(all.slice(0, 30)));
  toast(text);
}
// 성립 전→후: "N곳 성립 — 먼저 동의한 N-1곳 사장님께 알렸어요", 성립 후→전: "N곳으로 줄어 약속 보류 — 알림 보냄"
function noteChange(areaLabel, dayLabel, before, after, count) {
  if (!before && after) addNote(areaLabel, `${areaLabel} ${dayLabel} 밤 ${count}곳 성립 — 먼저 동의한 ${Math.max(0, count - 1)}곳 사장님께 ${viaText()}로 알렸어요`);
  else if (before && !after) addNote(areaLabel, `${areaLabel} ${dayLabel} 밤 ${count}곳으로 줄어 약속 보류 — ${viaText()}로 알림 보냄`);
}
function renderMyNotes() {
  const box = $("#myNotes"); if (!box) return;
  const notes = loadNotes().slice(0, 3), n = loadNotify();
  box.innerHTML = `<b class="mb-h">알림<span class="mb-n">${loadNotes().length ? `${loadNotes().length}건` : "없음"}</span></b>
    ${notes.length ? `<ul class="mb-list mb-nlist">${notes.map((x) => `<li><b>${esc(hm(x.at))}</b><span>${esc(x.text)}</span></li>`).join("")}</ul>` : `<p class="mb-empty">약속이 성립되거나 바뀌면 카카오톡 알림톡·문자로 알려 드려요</p>`}
    <div class="mb-notify"><span class="mb-nl">알림 받을 곳 <em>010-****-1234</em></span>
      <label><input type="checkbox" data-ntf="kakao"${n.kakao ? " checked" : ""}>카카오톡 알림톡</label>
      <label><input type="checkbox" data-ntf="sms"${n.sms ? " checked" : ""}>문자</label></div>`;
  box.querySelectorAll("[data-ntf]").forEach((c) => c.onchange = () => { const o = loadNotify(); o[c.dataset.ntf] = c.checked; localStorage.setItem(NOTIFY, JSON.stringify(o)); toast(`알림: ${viaText()}`); });
}

function renderStore() {
  if (!$("#closeSel").children.length) {
    if (!V.stores.some((s) => s.id === myId) && kv() === "bar") document.querySelectorAll('#storeForm [name="kind"]').forEach((x) => (x.checked = x.value === "술집"));   // 처음 업종 = 고른 보기
    syncKind();
  }
  syncTarget(); if (!$("#refHourSel").children.length) syncRefHour();
  const me = V.stores.find((s) => s.id === myId);
  const calc = loadCalc();
  const xn = $("#storeXNote");
  if (xn) { const x = xAlley(); xn.hidden = !x; if (x) xn.innerHTML = `<b>계산은 성수 2곳에서 먼저 — 확장 골목(${esc(x.short || x.label)})은 시범 뒤</b><span>여기서 넣는 가게는 ${esc(curArea().label)}(실측 골목)로 저장되고, 그 골목 예보로 계산해요.</span>`; }
  $("#storeEmpty").hidden = !!me;
  if (!me || !calc.target) { $("#storeResult").hidden = true; if (!me) return; }
  if ($("#storeResult").contains(document.activeElement) && document.activeElement.tagName === "INPUT") return; // 입력 중엔 새로 그리지 않음
  const f = $("#storeForm");
  const kind = kindOf(me.kind);
  if (!f.contains(document.activeElement)) {
    f.name.value = me.name;
    const pos = (me.lat && me.lng) ? [me.lat, me.lng] : loadPos()[me.id];
    f.lat.value = pos ? pos[0] : ""; f.lng.value = pos ? pos[1] : "";
    f.querySelectorAll('[name="kind"]').forEach((x) => (x.checked = x.value === kind));
    syncKind(me.usualClose);
    syncUntil(calc.until);
    syncRefHour(calc.refHour);
    if (calc.refSales != null) f.refSales.value = calc.refSales;
    if (calc.target) syncTarget(calc.target);
  }
  if (!calc.target) return;
  // 골목을 바꾸면 그 골목 기준으로 다시 계산(가게 자리는 저장한 골목)
  const a = V.areas.find((x) => x.id === me.area) || curArea();
  const e = estimate({ ...calc, kind, usualClose: me.usualClose }, a);
  const tmr = e.tmr, date = calc.target, canExtend = e.canExtend, until = e.until;
  const wk = loadWeek(), onDay = (wk[date] || []).some((x) => x.id === me.id);
  const dayN = pledgesOn(date, a).length;
  const pledged = tmr ? me.pledged : onDay;
  const myUntil = (tmr ? me.until : null) || until;
  // 어젯밤 연장영업 매출 넣기(12-19 사장님) + 연장영업 한 날과 매출 기록 — 처음 쓰는 가게는 비어 있음, 입력은 늘 가능
  const yday = addDays(ymd(new Date()), -1);
  const hadY = (loadWeek()[yday] || []).some((x) => x.id === me.id) || (me.pledged && V.night === yday);
  const recs = loadSales().filter((r) => r.store === me.id || !r.store);
  const mode = curMode(), kr = keepRate(me);   // 밤 종류(①②③)에 따라 권장 곳수·안내 문구가 바뀜
  const recTable = recs.length ? `<div class="table-scroll"><table class="rec"><thead><tr><th>날짜</th><th>연장 시각</th><th>넣은 매출</th><th>그날 예상치</th><th>차이</th></tr></thead><tbody>${recs.map((r) => {
      const diff = r.expected != null && r.sales != null ? r.sales - r.expected : null;
      return `<tr><td>${esc(mdw(r.date))}</td><td>${r.until ? HL(r.until) + "까지" : "-"}</td><td>${man(r.sales)}원</td><td>${r.expected != null ? man(r.expected) + "원" : "-"}</td><td class="${diff == null ? "" : diff >= 0 ? "plus" : "minus"}">${diff == null ? "-" : (diff >= 0 ? "+" : "") + man(diff) + "원"}</td></tr>`;
    }).join("")}</tbody></table></div>` : `<p class="note">아직 기록 없음 · 연장영업 뒤 매출을 넣으면 여기 쌓이고, 다음 예상 매출 추천에 씁니다</p>`;
  $("#storeResult").hidden = false;
  $("#storeResult").innerHTML = `
    <div class="rhead"><span class="kchip ${kind}">${kind}</span><b>${esc(me.name)}</b><span class="sub">평소 ${HL(e.close)} 마감 · ${esc(a.label)} · ${mdw(date)}${tmr ? " 내일" : ""} 밤</span></div>
    <div class="rate-row"><span class="rate">약속 이행률 <b>${kr ? `${kr.kept}/${kr.total}` : "아직 기록 없음"}</b></span><small>무단으로 안 연 날이 2번이면 다음 행사 약속에서 제외돼요</small></div>
    <div class="answer yes">
      <small>${mdw(date)} 밤 ${HL(e.close)}~${HL(e.until)} 연장 (${tmr ? fcLabel(a) : "이번 주 예보(예정)"} 기준)</small>
      <div class="until">연장 시간 예상 매출</div>
      <div class="bignum">약 ${man(e.total)}<span>원</span></div>
    </div>
    <div class="hours-list">${hourRows(e)}</div>
    <p class="calc-note">근거: ${e.refHour != null ? `지난밤 ${HL(e.refHour)}~${HL(e.refHour + 1)} 매출 ${man(e.refSales)}원 × 내일 손님 지수 ÷ 그때 지수 ${e.refIdx}` : `평소 한 시간 매출 ${man(e.refSales)}원 × 손님 지수 ÷ 100`}</p>
    <div class="how"><b>${mdw(date)} 밤을 이렇게 보는 이유</b>${reasonList(reasonsFor(date, a, tmr))}</div>
    <div class="pledgebox">
      ${tmr && mode === "usual" ? `<p class="rec-line"><b>오늘 권장 ${recN()}곳</b> · 오늘 이미 ${a.pledge.count}곳 신청 · 1곳이어도 신청할 수 있어요</p>` : ""}
      ${tmr ? pledgeLine(a) : `<div class="pledge ${dayN >= V.min ? "ok" : ""}"><div class="moons" aria-hidden="true">${moons(Math.min(dayN, V.min), V.min)}</div><div><b>${dayN >= V.min ? `${mdw(date)} 밤 ${dayN}곳이 함께 늦게 엽니다` : `${mdw(date)} 함께 연장 ${dayN}/${V.min}곳`}</b><small>그날 전날 21시까지 ${V.min}곳이 모이면 성립(모두 ${HL(MIN_UNTIL())}까지) · 행사 날 함께 열기의 동의도 함께 셈</small></div></div>`}
      ${pledged ? `<div class="pledged-row"><span class="pledged-tag">신청함 · ${HL(myUntil)}까지</span><span class="pr-btns"><button type="button" class="mb-x sub" data-sub="${date}">대타 구함</button><button id="pledgeBtn" type="button" class="off">취소</button></span></div><p class="penalty">${CANCEL_TXT}</p>`
        : `<button id="pledgeBtn" type="button" ${!canExtend ? "disabled" : ""}>${canExtend ? `${tmr ? "내일" : mdw(date)} 연장 신청 (${HL(until)}까지)` : "이 업종은 더 연장하지 않아요"}</button>`}
      <button type="button" class="naver-go" id="naverGoBtn4" ${pledged ? "" : "disabled"}>네이버 지도 영업시간 바꾸러 가기 ↗</button>
      ${(tmr ? me.pledged && a.pledge.formed : onDay && dayN >= V.min) ? placeBox(`${tmr ? "내일" : mdw(date)} ${HL(myUntil)}까지 (골목 함께 연장)`) : ""}
      ${pledged ? seatBox(me, myUntil) : ""}
      <p class="note">${mode === "usual" ? `신청한 가게는 손님 화면 '연장영업 가게 찾기'에 한 곳씩 보여요 — 5곳이 모이면 골목 안내도 켜져요.` : `${esc(V.deadline)}까지 ${V.min}곳이 안 모이면 골목 안내는 안 만들고,<br>열겠다는 가게는 손님 화면 '연장영업 가게 찾기'에 한 곳씩 보여요.`}</p>
      <p class="perk">5곳이 모이면: 주최 측용 QR·안내 페이지 자동 생성 · 만석일 때 옆집 안내 · 골목 성적표 · 지원사업 실적 자료</p>
    </div>
    <div class="after" id="afterBox">
      <b>어젯밤 연장영업 매출 넣기</b>
      <p class="note">${hadY ? `${mdw(yday)} 밤 연장영업 매출을 넣어 주세요` : "어젯밤 연장영업이 없었어요 — 첫 연장 뒤 여기에 넣어요"}</p>
      <div class="row"><span class="money"><input id="salesIn" type="number" min="0" step="10000" value="${me.salesAfter ?? ""}" inputmode="numeric" aria-label="어젯밤 연장영업 매출"><i>원</i></span><button id="salesBtn" type="button" class="ghost">저장</button></div>
      <b class="rec-h">연장영업 한 날과 매출</b>
      ${recTable}
    </div>`;
  $("#pledgeBtn").onclick = async () => {
    if (tmr) await pledgeTomorrow(me, !me.pledged, until);
    else {
      const w = loadWeek(); const list = (w[date] || []).filter((x) => x.id !== me.id);
      if (!onDay) list.push({ id: me.id, name: me.name, kind, area: a.id, until });
      w[date] = list; localStorage.setItem(WK, JSON.stringify(w));
      const n = pledgesOn(date, a).length, wasFormed = dayN >= V.min, isFormed = n >= V.min;
      if (wasFormed !== isFormed) noteChange(a.label, mdw(date), wasFormed, isFormed, n);
      else toast(!onDay ? `${mdw(date)} 연장에 동의했어요 (${n}/${V.min}곳)` : "동의를 취소했어요");
    }
    render();
  };
  $("#naverGoBtn4").onclick = () => { if (pledged) window.open(NAVER_GUIDE.url, "_blank", "noopener"); };
  $("#storeResult").querySelectorAll("[data-sub]").forEach((b) => b.onclick = () => subFor(a.label, b.dataset.sub));
  if (pledged) bindSeat(me, myUntil);
  const cp = $("#copyPlace"); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText($("#placeText").textContent); toast("문구를 복사했어요 — 스마트플레이스 임시 영업시간 칸에 붙여 넣으세요"); } catch { toast($("#placeText").textContent); } };
  $("#salesBtn").onclick = async () => {
    const sales = Number($("#salesIn").value);
    if (!Number.isFinite(sales) || sales < 0 || $("#salesIn").value === "") return toast("매출을 넣어 주세요");
    const all = loadSales().filter((r) => !(r.date === yday && r.store === me.id));
    all.unshift({ date: yday, store: me.id, area: a.label, until: myUntil, sales, expected: yday === date ? e.total : null, at: new Date().toISOString() });
    localStorage.setItem(SALES, JSON.stringify(all.slice(0, 60)));
    try { V = await api("/api/sales", { id: me.id, sales }); } catch {}
    $("#salesIn").blur();   // 입력 칸에 초점이 남아 있으면 renderStore 가 다시 안 그림(655줄) → 저장 뒤엔 초점을 빼고 기록 표를 바로 보여 줌
    toast("저장했어요 — 다음 예상 매출 추천에 씁니다"); render();
  };
}

// ── 오른쪽(휴대폰은 아래) 고정 단추: 내일 밤 연장 영업 신청 + 네이버에서 영업시간 바꾸는 법 ──
let PENDING_APPLY = false;   // 가게를 아직 안 넣었으면 넣은 뒤 이어서 신청
function renderApply() {
  const me = V?.stores?.find((s) => s.id === myId);
  const d = $("#applyDesc"); if (!d) return;
  const b = $("#applyBtn");
  if (me?.pledged) { b.classList.add("done"); b.querySelector("b").textContent = `신청됨 · 내일 ${HL(me.until || untilOf(me, loadCalc()))}까지`; b.querySelector("small").textContent = "신청 칸에서 취소·좌석 알리기 · 네이버 영업시간 바꾸기"; }
  else { b.classList.remove("done"); b.querySelector("b").textContent = "내일 밤 연장 신청 → 몇 시까지 고르기"; b.querySelector("small").textContent = "신청 칸으로 이동 · 몇 시까지 열지 고르고 신청"; }
  const w = $("#applyWarn"); if (w) { w.hidden = !me?.pledged; w.innerHTML = CANCEL_TXT; }
  const sb = $("#applySub"); if (sb) { sb.hidden = !me?.pledged; sb.onclick = () => subFor((V.areas.find((x) => x.id === me.area) || curArea()).label, V.night); }
  const ng = $("#naverGoBtn"); if (ng) ng.disabled = !me?.pledged;   // 신청함 → 네이버 지도 영업시간 단추 켜짐(취소하면 다시 꺼짐)
  const cx = $("#applyCancel"); if (cx) { cx.hidden = !me?.pledged; cx.onclick = async () => { if (me?.pledged) { await pledgeTomorrow(me, false, me.until); render(); } }; }
  d.textContent = `위 '내일 밤 연장 신청' 칸에서 몇 시까지 열지 고르고 신청 → 신청 뒤 네이버 영업시간 바꾸기(${NAVER_GUIDE.deadline || "전날 21시"}까지) · 약속은 5곳 모두 최소 시각(평상시 23시 · 행사 밤은 행사 끝 + 2시간) 이상 여는 게 조건(그 뒤는 가게마다)`;
  renderMyDates(me); renderMySeat(me); renderMyNotes(); renderExtend();
}
// ── 오른쪽 패널에 계속 보이는 두 칸(12-18 밤, 사장님 말): 내 신청 날짜 · 오늘 밤 좌석 상태 ──
// 내 신청 날짜 출처 3곳: ① 내일 약속(me.pledged) ② 계산기 날짜 동의(moon.week.v1) ③ 행사 날 함께 열기 동의(moon.events.v1, 가게 이름으로 찾음)
function myDateRows(me) {
  if (!me) return [];
  const a = V.areas.find((x) => x.id === me.area) || curArea();
  const rows = new Map();   // date → { date, until, n, formed, evs[] }
  const put = (date, until, n, ev) => {
    if (!date || date < V.night) return;
    const r = rows.get(date) || { date, until: null, n: 0, formed: false, evs: [] };
    if (until && !r.until) r.until = Number(until);
    r.n = Math.max(r.n, n || 0); r.formed = r.n >= V.min;
    if (ev && !r.evs.includes(ev)) r.evs.push(ev);
    rows.set(date, r);
  };
  if (me.pledged) put(V.night, me.until || untilOf(me, loadCalc()), a.pledge.count);
  for (const [date, list] of Object.entries(loadWeek())) { const x = (list || []).find((s) => s.id === me.id); if (x) put(date, x.until, pledgesOn(date, a).length); }
  try {
    const st = JSON.parse(localStorage.getItem("moon.events.v1")) || {};
    for (const [k, list] of Object.entries(st)) {
      const [eid, date] = k.split("|"); const mine = (list || []).find((s) => s.name === me.name); if (!mine) continue;
      const ev = EVT.find((e) => e.id === eid);
      put(date, mine.until, (list || []).length, ev?.name || "행사");
    }
  } catch {}
  return [...rows.values()].sort((p, q) => p.date.localeCompare(q.date));
}
function renderMyDates(me) {
  const box = $("#myDates"); if (!box) return;
  const rows = myDateRows(me);
  const head = `<b class="mb-h">내 신청 날짜<span class="mb-n">${rows.length ? `${rows.length}일` : me ? "없음" : "가게 먼저"}</span></b>`;
  if (!me) { box.innerHTML = `${head}<p class="mb-empty">가게를 넣으면 신청한 날짜가 여기 모여요</p>`; return; }
  if (!rows.length) { box.innerHTML = `${head}<p class="mb-empty">아직 신청한 날 없음 — '내일 밤 연장 신청' 칸에서 내일 밤부터</p>`; return; }
  const a = V.areas.find((x) => x.id === me.area) || curArea();
  const cancelable = (r) => (r.date === V.night && me.pledged) || (loadWeek()[r.date] || []).some((s) => s.id === me.id);
  box.innerHTML = head + `<ul class="mb-list">${rows.map((r) => `<li class="${r.formed ? "ok" : ""}"><b>${mdw(r.date)}</b><span>${[r.evs.length ? esc(r.evs.join("·")) : "", r.until ? `${HL(r.until)}까지` : "", r.formed ? `${r.n}곳 성립` : `${r.n}/${V.min}곳`].filter(Boolean).join(" · ")}</span>${cancelable(r) ? `<span class="mb-btns2"><button type="button" class="mb-x sub" data-sub="${r.date}" aria-label="${mdw(r.date)} 대타 구함">대타 구함</button><button type="button" class="mb-x" data-cancel="${r.date}" aria-label="${mdw(r.date)} 신청 취소">취소</button></span>` : ""}</li>`).join("")}</ul>`;
  box.querySelectorAll("[data-sub]").forEach((b) => b.onclick = () => subFor(a.label, b.dataset.sub));
  box.querySelectorAll("[data-cancel]").forEach((b) => b.onclick = async () => {
    const date = b.dataset.cancel;
    if (date === V.night && me.pledged) await pledgeTomorrow(me, false, me.until);
    const w = loadWeek(); if ((w[date] || []).some((s) => s.id === me.id)) { w[date] = w[date].filter((s) => s.id !== me.id); localStorage.setItem(WK, JSON.stringify(w)); toast(`${mdw(date)} 신청을 취소했어요`); }
    render();
  });
}
function renderMySeat(me) {
  const box = $("#mySeat"); if (!box) return;
  const head = (s) => `<b class="mb-h">오늘 밤 좌석${s ? `<span class="mb-n">${s}</span>` : ""}</b>`;
  if (!me) { box.innerHTML = `${head("가게 먼저")}<p class="mb-empty">가게를 넣고 연장을 신청하면 여기서 자리 상황을 알려요</p>`; return; }
  if (!me.pledged) { box.innerHTML = `${head("신청 없음")}<p class="mb-empty">오늘 밤 연장 신청이 없어요 — 신청하면 여기서 자리 상황을 알려요</p>`; return; }
  const cur = loadSeats()[me.id], until = me.until || untilOf(me, loadCalc());
  box.innerHTML = `${head(`${mdw(V.night)} · ${HL(until)}까지`)}
    <div class="seat-btns mb-btns" role="group" aria-label="지금 자리 상황(패널)">${SEAT_LV.map(([lv, ic, t]) => `<button type="button" data-lv="${lv}" class="${cur?.level === lv ? "on" : ""}" aria-pressed="${cur?.level === lv}">${ic} ${lv}<small>${t}</small></button>`).join("")}</div>
    <div class="seat-now mb-now">${cur ? `<span class="sn-l">지금 손님 화면</span>${seatBadge(me.id)}` : "아직 안 알렸어요 — 연장 영업 중 한 번 눌러 주세요"}</div>`;
  bindSeat(me, until, "#mySeat");
}
async function applyTomorrow(me) {
  const until = untilOf(me, loadCalc());
  if (!me.pledged) await pledgeTomorrow(me, true, until);
  render();
  toast("신청됐어요 — 아래 '네이버 지도 영업시간 바꾸러 가기'가 켜졌어요");   // 12-19 사장님: 신청과 네이버 이동을 나눔(바로 안 넘어감)
}

// ── '내일 밤 연장 신청' 칸(section#extend, 12-19 02:20 사장님 "몇 시까지 할 건지 넣는 칸이 단추에도 홈페이지 어디에도 없다") ──
// 행사 밤·평상시 공통. 몇 시까지(#extendUntil)는 ④의 #untilSel 과 같은 값(moon.calc.v1 의 until)을 쓰고 서로 맞춤. 신청은 기존 약속 로직(pledgeTomorrow) 그대로
const saveCalcUntil = (h) => { const c = loadCalc(); c.until = Number(h) || null; if (!c.target) c.target = V?.night; if (c.refSales == null) c.refSales = 150000; localStorage.setItem(CALC, JSON.stringify(c)); };
function untilOpts(me) {
  const K = KINDS[kindOf(me.kind)], close = Number(me.usualClose) || K.close;
  return untilSteps(close);
}
function renderExtend() {
  const box = $("#extendCard"); if (!box || !V) return;
  const me = V.stores.find((s) => s.id === myId);
  const dSel = $("#extendDate"), uSel = $("#extendUntil"), btn = $("#extendBtn"), nv = $("#extendNaver"), st = $("#extendState"), seat = $("#extendSeat"), hint = $("#extendHint");
  const days = Array.from({ length: 7 }, (_, i) => addDays(V.night, i));
  dSel.innerHTML = days.map((d, i) => `<option value="${d}"${i ? " disabled" : ""}>${mdw(d)}${i === 0 ? " 내일 밤" : " (추후 개발)"}</option>`).join("");
  dSel.value = V.night;
  if (!me) {
    uSel.innerHTML = `<option>가게를 먼저 넣어 주세요</option>`; uSel.disabled = true;
    btn.hidden = false; btn.textContent = "가게 넣고 신청하기"; btn.disabled = false; nv.disabled = true; seat.innerHTML = "";
    hint.textContent = "23:00부터 새벽 5:00까지 30분 단위로 고를 수 있어요(네이버 영업시간과 같은 단위)";
    st.innerHTML = `아직 신청 없음 · 아래 ④에서 가게를 먼저 넣으면 여기서 몇 시까지 열지 고를 수 있어요`;
    btn.onclick = () => { PENDING_APPLY = true; go("store"); setTimeout(() => $('#storeForm input[name="name"]')?.focus({ preventScroll: true }), 400); toast("먼저 가게를 넣어 주세요 — 넣으면 바로 신청돼요"); };
    return;
  }
  const a = V.areas.find((x) => x.id === me.area) || curArea();
  const opts = untilOpts(me), calc = loadCalc();
  const until = me.pledged && me.until ? Number(me.until) : untilOf(me, calc);
  uSel.innerHTML = opts.length ? opts.map((h) => `<option value="${h}">${HL(h)}까지</option>`).join("") : `<option value="${until}">더 늦게 열지 않음</option>`;
  uSel.value = String(opts.includes(until) ? until : opts[opts.length - 1] ?? until);
  uSel.disabled = !!me.pledged || !opts.length;
  hint.textContent = `${kindOf(me.kind)} · 평소 ${HL(Number(me.usualClose) || KINDS[kindOf(me.kind)].close)} 마감 → 새벽 5시까지 30분 단위로 고를 수 있어요 · 약속은 5곳 모두 최소 시각(평상시 23시 · 행사 밤은 행사 끝 + 2시간) 이상이 조건`;
  uSel.onchange = () => { saveCalcUntil(uSel.value); syncUntil(uSel.value); renderStore(); renderExtend(); };
  const pick = () => Number(uSel.value) || until;
  if (me.pledged) {
    btn.hidden = true; nv.disabled = false;
    st.innerHTML = `<span class="pledged-tag">신청함 · ${mdw(V.night)} 밤 ${HL(until)}까지</span><span class="pr-btns"><button type="button" class="mb-x sub" id="extendSub">대타 구함</button><button type="button" class="mb-x" id="extendCancel">취소</button></span><small class="ex-note">${a.pledge.formed ? `약속 성립 — ${a.pledge.count}곳 모두 최소 시각 이상 함께 엽니다` : `같은 골목 ${a.pledge.count}/${V.min}곳 · ${a.pledge.need}곳 더 모이면 성립`} · 손님 화면에 바로 보여요</small>`;
    $("#extendCancel").onclick = async () => { await pledgeTomorrow(me, false, me.until); render(); };
    $("#extendSub").onclick = () => subFor(a.label, V.night);
    const cur = loadSeats()[me.id];
    seat.innerHTML = `<b class="ex-seat-h">새벽 여유좌석 알리기<small>연장영업 중 한 번 누르면 손님 화면에 '${HL(until)}까지 · 여유'처럼 떠요</small></b>
      <div class="seat-btns" role="group" aria-label="지금 자리 상황(신청 칸)">${SEAT_LV.map(([lv, ic, t]) => `<button type="button" data-lv="${lv}" class="${cur?.level === lv ? "on" : ""}" aria-pressed="${cur?.level === lv}">${ic} ${lv}<small>${t}</small></button>`).join("")}</div>
      <div class="seat-now">${cur ? `<span class="sn-l">지금 손님 화면</span>${seatBadge(me.id)}` : "아직 안 알렸어요"}</div>`;
    bindSeat(me, until, "#extendSeat");
  } else {
    btn.hidden = false; btn.disabled = !opts.length; nv.disabled = true; seat.innerHTML = "";
    btn.textContent = opts.length ? `${HL(pick())}까지 연장 신청` : "이 업종은 더 연장하지 않아요";
    st.innerHTML = `아직 신청 없음 · ${esc(a.label)} 오늘 ${a.pledge.count}/${V.min}곳 신청 · 신청하면 손님 화면 '연장영업 가게 찾기'에 바로 보여요<br>전날 21시까지는 취소·변경 자유(돈 물림 없음)`;
    btn.onclick = async () => {
      const h = pick(); saveCalcUntil(h);
      try { await pledgeTomorrow(me, true, h); } catch (err) { toast(err.message); return; }
      render();
      toast(`신청됐어요 — ${HL(h)}까지 · 이제 '네이버 지도 영업시간 바꾸러 가기'가 켜졌어요`);
    };
  }
  nv.onclick = () => { if (!nv.disabled) window.open(NAVER_GUIDE.url, "_blank", "noopener"); };
  $("#extendHow").onclick = () => { $("#howBtn")?.click(); if (matchMedia("(min-width: 1100px)").matches) $("#naverHow")?.scrollIntoView({ behavior: "smooth", block: "nearest" }); };
}
// 오른쪽 고정 단추 → 이 칸으로(신청 자체는 칸에서)
function goExtend() {
  document.getElementById("extend")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  setTimeout(() => { const u = $("#extendUntil"); (u && !u.disabled ? u : $("#extendBtn"))?.focus({ preventScroll: true }); }, 450);
}
// 예시 화면(HTML) — 네이버 스마트플레이스 안내 글을 요약해 그린 모형. 실제 화면 그림·로고 아님
function naverMock() {
  const days = ["월", "화", "수", "목", "금", "토", "일"];
  const sel = (t) => `<i class="nm-sel">${t}</i>`;
  const night = V?.night ? `${V.night.slice(5, 7)}.${V.night.slice(8, 10)}(${dowOf(V.night)})` : "12.18(금)";
  // 닫는 시각 = 이 가게가 신청한 연장 시각(식당·카페 23시, 술집 새벽 2시까지) — 캡처·설명과 같은 값
  const me = V?.stores?.find((s) => s.id === myId);
  const until = me ? untilOf(me, loadCalc()) : 23;
  const hhmm = (h) => `${String(h % 24).padStart(2, "0")}:00`;
  return `<div class="nm-phone" aria-label="안내 화면(실제 화면과 다를 수 있음)">
    <div class="nm-bar">휴무일, 영업시간</div>
    <div class="nm-body">
      <b class="nm-h">기본 영업시간</b>
      ${days.map((d) => `<div class="nm-row"><span>${d}</span>${sel("11:00")}<em>~</em>${sel("21:00")}</div>`).join("")}
      <b class="nm-h">휴무일</b>
      <div class="nm-checks"><label><i class="nm-box"></i>정기 휴무일</label><label><i class="nm-box"></i>공휴일 휴무</label><label><i class="nm-box"></i>특정일 휴무</label></div>
      <div class="nm-temp">
        <b class="nm-h">임시 영업 일정</b>
        <div class="nm-row hi"><span class="nm-date">${night}</span>${sel("11:00")}<em>~</em>${sel(hhmm(until))}</div>
        <div class="nm-add">+ 휴무일 영업시간 추가</div>
        <small>설정한 날은 휴무일이어도 영업 중으로 표시</small>
      </div>
      <div class="nm-save">저장하기</div>
    </div>
    <small class="nm-cap">안내 화면(실제 화면과 다를 수 있음)</small>
  </div>`;
}
function initApply() {
  const steps = $("#naverSteps");
  if (steps) steps.innerHTML = (NAVER_GUIDE.steps || []).map((s) => `<li>${esc(s)}</li>`).join("");
  const goEl = $("#naverGo"); if (goEl) goEl.href = NAVER_GUIDE.url;
  const helpEl = $("#naverHelp"); if (helpEl) { if (NAVER_GUIDE.help) helpEl.href = NAVER_GUIDE.help; else helpEl.hidden = true; }
  const warnEl = $("#naverWarn"); if (warnEl) warnEl.textContent = [NAVER_GUIDE.note, NAVER_GUIDE.warn].filter(Boolean).join(" · ");
  const shot = $("#naverShot");
  if (shot) {
    if (NAVER_GUIDE.img) {
      shot.innerHTML = `<img alt="네이버 스마트플레이스 영업시간 바꾸는 화면" loading="lazy" referrerpolicy="no-referrer" src="${esc(NAVER_GUIDE.img)}">`;
      shot.querySelector("img").onerror = () => { shot.innerHTML = naverMock(); };
    } else shot.innerHTML = naverMock();
  }
  const how = $("#naverHow"), btn = $("#howBtn"), dim = $("#howDim");
  const setHow = (on) => { if (on && shot && !NAVER_GUIDE.img) shot.innerHTML = naverMock(); how.hidden = !on; btn.setAttribute("aria-expanded", String(on)); btn.textContent = on ? "바꾸는 법 닫기" : "바꾸는 법 보기"; if (dim) dim.hidden = !(on && matchMedia("(max-width: 1099px)").matches); document.body.classList.toggle("sheet-open", on && matchMedia("(max-width: 1099px)").matches); };
  btn.onclick = () => setHow(how.hidden);
  $("#howClose").onclick = () => setHow(false);
  if (dim) dim.onclick = () => setHow(false);
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !how.hidden) setHow(false); });
  const ng = $("#naverGoBtn"); if (ng) ng.onclick = () => { if (!ng.disabled) window.open(NAVER_GUIDE.url, "_blank", "noopener"); };
  // 12-19 02:20: 고정 단추는 '내일 밤 연장 신청' 칸(#extend)으로 데려가고, 몇 시까지·신청은 그 칸에서
  $("#applyBtn").onclick = () => goExtend();
  $("#untilSel").addEventListener("change", () => { saveCalcUntil($("#untilSel").value); renderExtend(); });   // ④에서 고른 값 ↔ 신청 칸 동기화
  document.body.classList.add("has-apply");
  // 입소문: 이웃 가게 초대 링크(공유 API·문자 없이 복사만)
  document.querySelectorAll("[data-refcopy]").forEach((b) => b.onclick = async () => {
    const me = V?.stores?.find((s) => s.id === myId);
    if (!me) { toast("가게를 넣으면 우리 가게 초대 링크가 생겨요"); go("store"); return; }
    const link = `${location.origin}/?demo&ref=${encodeURIComponent(me.id)}`;
    let ok = false;
    try { await navigator.clipboard.writeText(link); ok = true; } catch {
      try { const t = document.createElement("textarea"); t.value = link; t.style.position = "fixed"; t.style.opacity = "0"; document.body.append(t); t.select(); ok = document.execCommand("copy"); t.remove(); } catch {}
    }
    toast(ok ? "링크를 복사했어요" : link);
  });
}
// 02:45 사장님: 식자재·운영 제휴 광고 자리(예시) — 누르면 아무 데도 안 가고 토스트만
document.querySelectorAll("#partnerAds [data-pa]").forEach((b) => b.onclick = () => toast("광고 자리(예시) — 제안 예정·미협의"));
// 로그인 화면 '이미 쓰는 서비스로 시작(예정)' — 협약 전이라 눌러도 안내만(제안 예정·미협의)
document.querySelectorAll(".lp-chip").forEach((b) => b.onclick = () => toast("곧 열려요 — 지금은 사업자등록번호로 로그인해 주세요"));
// 이웃 가게 초대로 들어왔으면 한 번만 알림
if (/[?&]ref=/.test(location.search)) { try { if (!sessionStorage.getItem("moon.ref.seen")) { sessionStorage.setItem("moon.ref.seen", "1"); setTimeout(() => toast("이웃 가게 초대로 왔어요"), 600); } } catch {} }

// ── ② 내일 연장영업하는 가게(지도) ──
// 지도 그리는 쪽을 셋 중 하나로 고름: 네이버 → 카카오 → Leaflet(OpenStreetMap). 지도 위 가게·장소 이름은 지도 회사 것을 그대로 쓰고, 우리는 연장 신청 가게만 표시
let MAP = null, NO_NAVER = false;   // 네이버에 등록 안 된 주소(캡처용 임시 서버·같은 와이파이 주소)면 인증 실패 → OpenStreetMap으로 바꿔 그림
const loadScript = (src) => new Promise((ok, bad) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = bad; document.head.append(s); });
const pinHtml = (cls, label) => `<div style="display:flex;align-items:center;gap:6px;transform:translate(-9px,-9px);cursor:pointer"><div class="lit-pin ${cls}"></div>${label ? `<span class="pin-label">${label}</span>` : ""}</div>`;

// 휴대폰: 지도가 화면 넘기기를 잡아먹지 않게 처음엔 고정, '지도 움직이기'를 눌러야 끌기·확대
const TOUCH = matchMedia("(pointer: coarse)").matches;
function bindMapLock() {
  const b = $("#mapLock"); if (!b || b.dataset.bound) return; b.dataset.bound = "1";
  b.onclick = () => { const on = b.getAttribute("aria-pressed") !== "true"; try { MAP?.drag?.(on); } catch {} b.setAttribute("aria-pressed", String(on)); b.textContent = on ? "지도 고정하기" : "지도 움직이기"; };
}
async function makeMap(el, center) {
  if (NAVER_MAP_CLIENT_ID && !NO_NAVER) {
    window.navermap_authFailure = () => { NO_NAVER = true; MAP = null; const box = $("#mapEl"); if (box) { const fresh = box.cloneNode(false); box.replaceWith(fresh); makeMap(fresh, centerOf(areaId())).then((m) => { MAP = m; drawPins(); }); } };
    await loadScript(`https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(NAVER_MAP_CLIENT_ID)}`);
    const N = window.naver.maps, m = new N.Map(el, { center: new N.LatLng(...center), zoom: 17, zoomControl: true, zoomControlOptions: { position: N.Position.TOP_RIGHT }, draggable: !TOUCH, pinchZoom: !TOUCH, scrollWheel: false });
    const iw = new N.InfoWindow({ content: "", borderWidth: 1, borderColor: "#d6d0da", backgroundColor: "#fff", anchorSize: new N.Size(10, 8), pixelOffset: new N.Point(0, -10) });
    let items = [];
    return { name: "네이버 지도",
      clear() { iw.close(); items.forEach((x) => x.setMap(null)); items = []; },
      center(c) { m.panTo(new N.LatLng(...c)); },
      drag(on) { m.setOptions({ draggable: on, pinchZoom: on }); },
      pin(lat, lng, cls, label, info) {
        const mk = new N.Marker({ map: m, position: new N.LatLng(lat, lng), icon: { content: pinHtml(cls, label), anchor: new N.Point(0, 0) } });
        if (info) N.Event.addListener(mk, "click", () => { iw.setContent(`<div class="iw">${info}</div>`); iw.open(m, mk); });
        items.push(mk);
      } };
  }
  if (KAKAO_JS_KEY) {
    await loadScript(`https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(KAKAO_JS_KEY)}&autoload=false`);
    await new Promise((ok) => window.kakao.maps.load(ok));
    const K = window.kakao.maps, m = new K.Map(el, { center: new K.LatLng(...center), level: 3 }); if (TOUCH) m.setDraggable(false);
    let items = [];
    const ov = (lat, lng, html) => { const o = new K.CustomOverlay({ position: new K.LatLng(lat, lng), content: html, xAnchor: 0, yAnchor: 0 }); o.setMap(m); items.push(o); };
    return { name: "카카오맵",
      clear() { items.forEach((x) => x.setMap(null)); items = []; },
      center(c) { m.panTo(new K.LatLng(...c)); },
      drag(on) { m.setDraggable(on); },
      pin(lat, lng, cls, label) { ov(lat, lng, pinHtml(cls, label)); } };
  }
  if (!window.L) throw new Error("지도 그리기 도구를 못 불러왔어요(인터넷 연결 확인)");
  const L = window.L, m = L.map(el, { scrollWheelZoom: false, zoomControl: true, dragging: !TOUCH, touchZoom: !TOUCH }).setView(center, 17);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 기여자' }).addTo(m);
  const layer = L.layerGroup().addTo(m);
  return { name: "OpenStreetMap", leaflet: m,
    clear() { layer.clearLayers(); },
    center(c) { m.setView(c, 17); },
    drag(on) { for (const k of ["dragging", "touchZoom"]) on ? m[k].enable() : m[k].disable(); },
    pin(lat, lng, cls, label, info) { const mk = L.marker([lat, lng], { icon: L.divIcon({ className: "", html: pinHtml(cls, label), iconSize: [0, 0] }), zIndexOffset: 1000 }).addTo(layer); if (info) mk.bindPopup(`<div class="iw">${info}</div>`); } };
}

const centerOf = (id) => CENTERS[id] || CENTER_FALLBACK[id] || [37.5446, 127.0557];
// 시연용 가상 가게는 좌표가 없으면 상권 가운데 둘레에 놓음(x·y = 예전 그림 지도의 % 자리)
// 가게 자리: seed·가게의 lat/lng → 없으면 칩으로 고른 좌표(moon.pos.v1, 서버판도 같게) → 없으면 x/y(상권 가운데 둘레)
const POS = "moon.pos.v1";   // { "<storeId>": [lat, lng] }
const loadPos = () => { try { return JSON.parse(localStorage.getItem(POS)) || {}; } catch { return {}; } };
const storePos = (s) => (s.lat && s.lng ? [s.lat, s.lng] : loadPos()[s.id] ? loadPos()[s.id] : (() => { const c = centerOf(s.area); return [c[0] + (45 - (s.y ?? 50)) * 0.00004, c[1] + ((s.x ?? 40) - 38) * 0.000055]; })());
const storeInfo = (s, a) => {
  const close = Number(s.usualClose) || KINDS[kindOf(s.kind)].close, on = a.pledge.formed && s.pledged;
  return `<b>${tagName(s)}</b><span>${kindOf(s.kind)} · 평소 ${HL(close)} 마감</span>`
    + (s.pledged ? `<span class="${on ? "on" : ""}">${on ? `내일 ${HL(s.until || close + 1)}까지 연장영업` : `내일 ${HL(s.until || close + 1)}까지 연장 약속 · ${a.pledge.count}/${V.min}곳 모임`}</span>` : `<span>아직 연장 약속 전</span>`)
    + (s.pledged && seatBadge(s.id) ? `<span>새벽 자리 ${seatBadge(s.id)}</span>` : "")
    ;
};

function renderLit() {
  if (!V) return;
  const a = curArea();
  const pledged = V.stores.filter((s) => s.area === a.id && s.pledged);
  if (!$("#maps .map")) {
    $("#maps").innerHTML = `<div class="map">
      <div class="mapbox"><div id="mapEl" style="position:absolute;inset:0"></div>${TOUCH ? `<button type="button" class="map-lock" id="mapLock" aria-pressed="false">지도 움직이기</button>` : ""}</div>
      <aside class="side" id="mapSide"></aside>
    </div>`;
    makeMap($("#mapEl"), centerOf(areaId())).then((m) => { MAP = m; drawPins(); bindMapLock(); }).catch((e) => { $("#mapEl").innerHTML = `<div class="nomap">${esc(e.message)}</div>`; });
  }
  const x = xAlley();
  if (x) {
    const list = (x.stores || []).filter((s) => s.lat && s.lng).sort((p, q) => kvMatch(q.kind) - kvMatch(p.kind));
    $("#mapSide").innerHTML = `
      <p class="xflag">확장 골목(예정) — 약속·좌석은 성수 2곳에서 먼저</p>
      <div class="state on"><span class="lamp"></span>오늘 밤 불 켜짐(예정) · ${esc(x.label)}</div>
      <div class="kline">${KIND_ORDER.map((k) => `${k} <b>${list.filter((s) => kindOf(s.kind) === k).length}</b>`).join(" · ")}<span>${list.length}곳이 함께 연장했다고 가정한 화면(예정)</span></div>
      <p class="kv-line">${KV_TXT()}</p>
      <div>${list.map((s) => `<button type="button" class="place${kvMatch(s.kind) ? "" : " other"}" data-x="${esc(s.id)}"><b>${xName(s)}</b>
        ${xSeat(s)}<span class="ext">연장영업</span><span class="sub">${s.until ? `${HL(s.until)}까지 · ` : ""}${esc(kindOf(s.kind))}</span></button>`).join("") || `<p class="note">가게 자료가 없어요</p>`}</div>
      <p class="note">빛나는 표시 = 연장 가게(누르면 정보).<br>지도 위 다른 가게·장소는 지도 회사가 보여 주는 그대로예요.</p>`;
    $("#mapSide").querySelectorAll(".place").forEach((b) => b.onclick = () => { const s = list.find((q) => q.id === b.dataset.x); if (s) MAP?.center([s.lat, s.lng]); });
    drawPins();
    return;
  }
  const total = REAL.filter((s) => s.area === a.id).length;
  const kc = kindCount(pledged.map((s) => ({ kind: kindOf(s.kind) })));
  $("#mapSide").innerHTML = `
    <div class="state ${a.pledge.formed ? "on" : ""}"><span class="lamp"></span>${a.pledge.formed ? "내일 밤 불 켜짐" : "아직 어두움"} · ${esc(a.label)}</div>
    ${pledgeLine(a)}
    <div class="kline">${KIND_ORDER.map((k) => `${k} <b>${kc[k]}</b>`).join(" · ")}${total ? `<span>이 골목 영업 중 음식점 ${total}곳 중 ${pledged.length}곳</span>` : ""}</div>
    <p class="kv-line">${KV_TXT()}</p>
    <div>${pledged.slice().sort((p, q) => kvMatch(q.kind) - kvMatch(p.kind)).map((s) => {
      const close = Number(s.usualClose) || 21;
      return `<button type="button" class="place${kvMatch(s.kind) ? "" : " other"}" data-id="${esc(s.id)}"><b>${tagName(s)}</b>
        ${seatBadge(s.id)}${a.pledge.formed ? `<span class="ext">연장영업</span><span class="sub">${HL(s.until || close + 1)}까지 · 평소 ${HL(close)} · ${kindOf(s.kind)}</span>`
                          : `<span class="sub">평소 ${HL(close)} 마감 · ${kindOf(s.kind)} · 약속 ${a.pledge.count}/${V.min}곳</span>`}</button>`;
    }).join("") || `<p class="note">아직 약속한 가게가 없어요</p>`}</div>
    <p class="note">빛나는 표시 = 내일 함께 늦게 여는 가게(누르면 가게 정보), 흐린 표시 = 약속했지만 아직 ${V.min}곳이 안 모임.<br>지도 위 다른 가게·장소는 네이버 지도가 보여 주는 그대로예요.</p>`;
  $("#mapSide").querySelectorAll(".place").forEach((b) => b.onclick = () => { const s = V.stores.find((x) => x.id === b.dataset.id); if (s) MAP?.center(storePos(s)); });
  drawPins();
}
function drawPins() {
  if (!MAP || !V) return;
  MAP.clear();
  for (const a of V.areas) for (const s of V.stores.filter((x) => x.area === a.id && (x.pledged || x.id === myId))) {
    const on = a.pledge.formed && s.pledged;
    const label = `${tagName(s)}${on && s.until ? ` ~${HL(s.until)}` : ""}`;
    MAP.pin(...storePos(s), `${on ? "" : "dim"}${s.id === myId ? " me" : ""}${kvMatch(s.kind) || s.id === myId ? "" : " other"}`, label, storeInfo(s, a));
  }
  // 확장 골목 가상 가게(멀리 떨어진 골목이라 함께 그려도 겹치지 않음)
  for (const x of ALLEYS?.alleys || []) for (const s of (x.stores || []).filter((q) => q.lat && q.lng)) {
    try { MAP.pin(s.lat, s.lng, kvMatch(s.kind) ? "" : "other", `${xName(s)}${s.until ? ` ~${HL(s.until)}` : ""}`, xStoreInfo(s, x)); } catch {}
  }
}

// ── 지난 밤 예보 성적표(③ 안) ──
const chip = (v, label) => `<span class="dot ${v == null ? "none" : bucket(v).key}">${v ?? "-"}</span><span class="dl">${label}</span>`;
const mark = (v) => (v == null ? `<span class="mk na">·</span>` : v ? `<span class="mk ok" aria-label="맞음">○</span>` : `<span class="mk no" aria-label="틀림">✕</span>`);
const frac = (a, b) => (b ? `${a}/${b}` : "-");
function renderReport() {
  const a = curArea();
  const r = a.report;
  const tiles = [["전날 15시 예보", r.preview, "pv"], ["당일 15시 재확인", r.recheck, "rc"], ["늘 '평소'라고 했다면", r.simple, "sm"]].map(([n, s, c]) =>
    `<div class="tile ${c}"><small>${n}</small><b>${s.judged ? s.rate + "%" : "-"}</b><span>${s.judged ? `${s.hits}/${s.judged}시간 맞음` : "채점 전"}</span>
     <em>'높음' 맞힘 ${frac(s.highRight, s.highSaid)} · 붐빈 시간 미리 잡음 ${frac(s.highCaught, s.actualHigh)}</em></div>`).join("");
  const rows = r.rows.map((x) => `<tr><td>${HL(x.hour)}</td>
    <td>${chip(x.preview, x.pb)}</td><td>${chip(x.recheck, x.rb)}</td><td>${chip(x.actual, x.ab)}</td>
    <td class="c">${mark(x.hitP)}${mark(x.hitR)}</td></tr>`).join("");
  const mine = V.stores.filter((x) => x.area === a.id && x.salesAfter != null);
  const salesRows = mine.map((x) => {
    const be = x.be2 || x.be, close = be.close ?? Number(x.usualClose);
    const predicted = be.rows.filter((q) => q.hour >= close && q.hour < (x.until || be.until) && q.allowed !== false).reduce((t, q) => t + (q.sales || 0), 0);
    return `<tr><td>${tagName(x)}</td><td>${won(predicted)}</td><td>${won(x.salesAfter)}</td></tr>`;
  }).join("");
  $("#report").innerHTML = `<div class="rep panel">
      ${xAlley() ? `<p class="xflag">확장 골목은 성적표가 없어요(실측 기록은 성수 2곳만) — 아래는 ${esc(a.label)} 기준</p>` : ""}
      <h3>${esc(a.label)} · ${mdw(V.night)} 밤</h3>
      <div class="verdict">${r.judged ? `실제 기록 ${r.judged}시간 채점` : `아직 실제 기록 없음 — 그날 21시~${HL(BAR_END)} 기록이 들어오면 채워집니다`}</div>
      <div class="tiles">${tiles}</div>
      <table class="rt"><thead><tr><th>시간</th><th>전날 예보</th><th>재확인</th><th>실제</th><th class="c">맞음<br><small>전날·재확인</small></th></tr></thead><tbody>${rows}</tbody></table>
      ${salesRows ? `<h3 style="margin-top:18px">가게가 넣은 어젯밤 매출</h3><table><tr><th>가게</th><th>예상</th><th>실제</th></tr>${salesRows}</table>` : ""}
    </div><div class="acc"><p class="note" style="margin-top:0">실제 = 그 시간 실제 손님 지수(평소 = 100).<br>구간이 같으면 맞음(높음 115↑ · 보통 85~114 · 낮음 85↓).<br>늘 '평소'라고 하면 붐비는 밤을 미리 잡지 못합니다.<br>채점 결과는 다음 날 아침 10시에 올라와요.</p></div>`;
  // '서울시 12시간 인구 예측 정확도' 표(renderAccuracy)는 화면에서 뺌(12-18 밤, 사장님 "저 내용 필요없을꺼같은데") — 함수는 둠
}

// 서울시 12시간 인구 예측 정확도(지수의 재료 정확도) — build-static·서버가 수집 기록으로 계산한 값(지금은 화면에 안 그림)
function renderAccuracy(acc) {
  if (!acc) return "";
  const ids = Object.keys(acc.areas);
  const total = ids.reduce((s, id) => s + acc.areas[id].n, 0);
  const rows = acc.leads.map((L) => `<tr><td>${L}시간 앞</td>${ids.map((id) => {
    const x = acc.areas[id].leads[L];
    return `<td>${x ? `${x.err.toFixed(1)}%` : "-"}</td>`;
  }).join("")}</tr>`).join("");
  return `<div class="acc panel">
    <h3>서울시 12시간 인구 예측 정확도</h3>
    <p class="note">${esc(acc.from)} ~ ${esc(acc.to)} 직접 수집, 예측·실제 ${total.toLocaleString("ko-KR")}쌍 · 평균 오차(작을수록 정확)</p>
    <table><tr><th>예측 시점</th>${ids.map((id) => `<th>${esc(acc.areas[id].label)}</th>`).join("")}</tr>${rows}</table>
    <p class="note">손님 예보 숫자 자체가 아니라 그 재료인 '예측 인구'가 실제 인구와 얼마나 맞았는지입니다. 인구가 구간으로 제공돼 구간 가운데 값으로 쟀고, 평일 위주 사흘 남짓 기록입니다.</p>
  </div>`;
}

function render() {
  $("#night").innerHTML = `${nw(esc(mdw(V.night) + " 밤"))} · ${nw("예보 " + t5(V.madeAt))}`;   // 12-19 사장님: 출처·자료 표기 없이 날짜와 예보 시각만
  if ($("#sample")) $("#sample").hidden = true;
  if (!REAL.length && V.realStores) loadExtras({ cfg: { areas: V.areas }, realStores: V.realStores }); // 노트북 서버가 화면 자료에 실어 준 경우
  renderAreaBar(); renderKindView(); renderMode(); renderHero(); renderForecast(); renderLit(); renderCalendar(); renderReport(); renderStore(); renderAds(); renderApply();
}

// ── 밤 종류 둘(12-19 01:40 사장님): ① 행사 밤(기본·메인 — 5곳 약속 + 대형 행사 콜라보) ② 평상시(당번 약국 = 지금 시스템) ──
// 행사가 끝난 인파를 약속한 골목으로 잇는 것이 주 수단. 탭을 누르면 그 밤 동안 그 종류로(이 기기에만). 안 고르면 '행사 밤'
const MODE_KEY = "moon.mode.v1";   // { mode:"event"|"usual", night }
const BIGP = "moon.bigpledge.v1";  // { [eventId]: { [storeId]: at } } — 행사 밤 연장 약속(가게별·행사별, 전날 21시까지 취소·변경 자유)
const loadMode = () => { try { return JSON.parse(localStorage.getItem(MODE_KEY)); } catch { return null; } };
const loadBigP = () => { try { const o = JSON.parse(localStorage.getItem(BIGP)); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; } };
const myArea = () => { const me = V?.stores?.find((s) => s.id === myId); return (me && V.areas.find((x) => x.id === me.area)) || curArea(); };
const isHigh = (a) => (nightPeak(mainFc(a))?.index ?? 0) >= 115;
const MODES = {
  event: { title: "① 행사 밤 — 같은 골목 5곳 약속", text: "같은 골목 5곳이 약속하면 '성립' — 행사 끝난 관람객에게 안내되는 골목이 돼요." },
  usual: { title: "② 평상시 — 당번 약국", text: "평상시는 당번 약국처럼 —<br>연장 신청한 가게를 손님 화면에 한 곳씩 보여 줘 남는 수요를 몰아줘요. 1곳이어도 신청할 수 있어요." },
};
const curMode = () => { const s = loadMode(); return s && s.night === V.night && MODES[s.mode] ? s.mode : "event"; };
const recN = () => (isHigh(myArea()) ? 3 : 2);   // 평상시 권장: 2곳 · 예보 높음 3곳(넘어도 막지 않음)
// 02:50 사장님: 이 골목 같은 업종의 평소 마감 — 그 골목 가게(seed+이 기기 상태)의 usualClose를 업종별 평균(시 단위 반올림), 평균과 다르면 "(가장 늦은 N시)"
// "그 뒤에도 여는 곳" = 식당 평소 마감 뒤에도 여는 가게 수(오늘 밤 연장 신청 또는 원래 늦게 여는 곳)
function usualClose(a) {
  const hh = HL;   // 24 → "24시(자정)", 25 → "새벽 1시"(술집 평균 24.5 → 반올림 25 → 새벽 1시)
  const ss = V.stores.filter((s) => s.area === a.id && Number.isFinite(Number(s.usualClose)));
  const by = {}; for (const s of ss) (by[kindOf(s.kind)] ||= []).push(Number(s.usualClose));
  const avgOf = (arr) => Math.round(arr.reduce((x, y) => x + y, 0) / arr.length);
  const parts = ["식당", "카페", "술집"].filter((k) => by[k]?.length).map((k) => { const avg = avgOf(by[k]), max = Math.max(...by[k]); return `${k} ${hh(avg)}${max !== avg ? `(가장 늦은 ${hh(max)})` : ""}`; });
  const eatClose = by["식당"]?.length ? avgOf(by["식당"]) : 21;
  const late = ss.filter((s) => (s.pledged && Number(s.until) > eatClose) || Number(s.usualClose) > eatClose).length;
  return { parts, late, eatClose };
}
const DEMO_BIG = ["hangang-xmas-market-2026", "creative-x-seongsu-2027"];   // 시연 기본 행사(둘 다 늘 보임)
// 01:55 사장님: 행사 밤 탭 위쪽 공통 칸 — "이 행사 주최 측과 어떻게 할 것인가"(모두 제안 예정·미협의)
const HOST_PLAN = `<details class="host-plan" id="hostPlan">
  <summary class="hp-h">이 행사 주최 측과 어떻게 할 것인가 <small>(제안 예정·미협의)</small></summary>
  <dl>
    <dt>주최 측에 주는 것</dt><dd>성립한 골목의 안내 페이지·QR(주최 측·구청 이름으로 나가게 가능)<br>행사 뒤 골목 유입·혼잡 분산 성과 보고</dd>
    <dt>주최 측에 부탁하는 것</dt><dd>행사 공식 안내·출구 안내에 "끝나고 갈 골목" QR 싣기</dd>
    <dt>일정</dt><dd>행사 2주 전 예보 시작 → 전날 21시 약속 마감(그때까지 취소·변경 자유) → 당일 안내 페이지 실시간 상태</dd>
    <dt>상태</dt><dd>제안 예정·미협의 — 첫 제안 대상: 주최가 서울시·성동구인 크리스마스 마켓·크리에이티브×성수</dd>
  </dl>
</details>`;
function renderMode() {
  const bar = $("#modeBar"); if (!bar || !V) return;
  const mode = curMode(), a = myArea(), n = a.pledge.count, M = MODES[mode];
  bar.querySelectorAll("[data-mode]").forEach((b) => { const on = b.dataset.mode === mode; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
  document.body.dataset.mode = mode;
  const uc = mode === "usual" ? usualClose(a) : null;
  const stat = mode === "usual" ? `<div class="mode-stat"><b>오늘 권장 ${recN()}곳</b><span>오늘 이미 ${n}곳 신청</span></div>
    <p class="usual-close">평소 마감${uc.parts.length ? " · " + uc.parts.join(" · ") : " · 자료 없음"}<br>그 뒤에도 여는 곳 ${uc.late}곳</p>
    <p class="usual-tip">'높음'인 밤 = 연장 추천</p>` : "";
  $("#modeCard").innerHTML = `<div class="mode-head"><b>${M.title}</b><small>${esc(a.label)} · ${mdw(V.night)} 밤 기준</small></div><p>${M.text}</p>${stat}${mode === "event" ? HOST_PLAN + renderBig(a) : ""}`;
  if (mode === "event") bindBig();
}
document.querySelectorAll("#modeTabs [data-mode]").forEach((b) => b.onclick = () => { if (!V) return; localStorage.setItem(MODE_KEY, JSON.stringify({ mode: b.dataset.mode, night: V.night })); render(); });

// ── 행사 밤 카드(big-events.json): 내 골목 행사 + 'other' 콜라보 예시 + 시연 기본 행사 둘. 카드마다 약속 현황 N/5곳 · 약속/취소 · 예상 매출(예정) · 성립이면 주최 측 안내 미리 보기 ──
const peopleTxt = (v) => (v == null || v === "" ? "미정" : typeof v === "number" ? `약 ${v.toLocaleString("ko-KR")}명` : String(v));
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
// 날짜 글자: "2026-12(예정)"·"2026-12(E)" 모두 "2026-12(예정)" 한 번만
const bigDates = (e) => { const f = (s) => (isYmd(s) ? mdw(s) : String(s || "").replace(/\((E|예정)\)/g, "").trim() + "(예정)"); return !e.end || e.start === e.end ? f(e.start) : `${f(e.start)} ~ ${f(e.end)}`; };
const bigDeadline = (e) => (isYmd(e.start) ? new Date(`${addDays(e.start, -1)}T21:00:00+09:00`) : null);   // 전날 21시
const bigBase = (e) => V.stores.filter((s) => s.area === e.area && s.pledged && s.id !== myId).length;   // 같은 골목에서 먼저 약속한 가게(이 기기 자료)
// 06:20 사장님 "행사가 저렇게 긴데 약속하면 며칠로 약속한 거야" — 여러 날 행사는 어느 날 밤인지 고르게
const bigNights = (e) => { if (!isYmd(e.start) || !isYmd(e.end) || e.end <= e.start) return []; const out = []; let d = new Date(e.start + "T12:00:00"); const end = new Date(e.end + "T12:00:00"); while (d <= end && out.length < 31) { out.push(d.toISOString().slice(0, 10)); d = new Date(d.getTime() + 864e5); } return out; };
const bigNightTxt = (e, me) => { const v = me && loadBigP()[e.id]?.[me.id]; const n = v && typeof v === "object" ? v.night : null; const ns = bigNights(e); if (!ns.length) return mdw(e.start) + " 밤"; return n === "all" ? `전 기간 ${ns.length}일 밤` : mdw(n || ns[0]) + " 밤"; };
const bigMine = (e, me) => !!(me && loadBigP()[e.id]?.[me.id]);
const bigUntil = (e, me) => { const v = me && loadBigP()[e.id]?.[me.id]; return (v && typeof v === "object" && Number(v.until)) || bigMinUntil(e); };   // 옛 기록(시각 문자열)은 23시
// 02:40 사장님: "주요 행사와 연관된 골목은 하나가 아니라 2~3개" — 성수 행사마다 '끝나고 갈 골목' = 성수동카페거리 + 뚝섬역(실측 2곳). 골목마다 따로 N/5·성립·가게 이름
// 내 약속(moon.bigpledge.v1)은 내 가게 골목 줄에만 더함. 먼저 약속한 가게 = 그 골목에서 pledged 인 가게(seed·이 기기 자료)
const BIG_ALLEYS = ["POI068", "POI025"];
function alleyStat(e, areaId) {
  const me = V.stores.find((s) => s.id === myId), a = V.areas.find((x) => x.id === areaId);
  const base = V.stores.filter((s) => s.area === areaId && s.pledged && s.id !== myId);
  const mine = !!(me && me.area === areaId && bigMine(e, me));
  const names = base.map((s) => s.name); if (mine) names.push(me.name);
  const n = Math.min(99, base.length + (mine ? 1 : 0));
  return { id: areaId, label: a?.label || areaId, n, formed: n >= V.min, names, mine };
}
function alleyStats(e) {
  const ids = e.area === "other" ? [myArea().id] : [e.area, ...BIG_ALLEYS].filter((v, i, arr) => V.areas.some((a) => a.id === v) && arr.indexOf(v) === i);
  return ids.map((id) => alleyStat(e, id));
}
function bigCount(e) { const me = V.stores.find((s) => s.id === myId); const st = alleyStats(e); return (st.find((s) => me && s.id === me.area) || st[0])?.n ?? 0; }   // 내 골목 줄의 수(알림·진행 막대용)
// 행사 밤 예상 매출(예정): 날짜가 예보 범위(이번 주 표) 안이면 지수로 계산, 밖이면 '행사 2주 전부터 예보'
function bigSales(e, me) {
  if (!me || !isYmd(e.start)) return { txt: "행사 2주 전부터 예보", val: null };
  const a = V.areas.find((x) => x.id === e.area) || myArea(), calc = loadCalc();
  const idx = e.start === V.night ? (nightPeak(mainFc(a))?.index ?? null) : calIdx(e.start, a);
  if (idx == null) return { txt: "행사 2주 전부터 예보", val: null };
  const slot = refSlots(a).find((s) => s.hour === Number(calc.refHour)) || refSlots(a)[0];
  const refIdx = slot?.idx ?? 100, refSales = Number(calc.refSales) || 150000;
  const val = core.scaleSales(refSales, refIdx, idx);
  return { txt: `행사 밤 예상 지수 ${idx} · 지난밤 ${slot ? `${HL(slot.hour)}~${HL(slot.hour + 1)}` : "한 시간"} 매출 ${man(refSales)}원 × (${idx} ÷ ${refIdx})`, val };
}
// 12-19 03:40 사장님: 팝업까지 전부 넣지 말고 기준을 넘는 큰 행사만 — 기준 = big-events.json visitors(과거 방문·모집 인원 집계)가 BIG_MIN만 명 이상. 집계가 없거나 기준 밑이면 '더 보기'
const BIG_MIN = 10;   // 만 명
const bigMan = (e) => { const m = String(e.visitors ?? "").match(/([\d.,]+)\s*만\s*명/); return m ? Number(m[1].replace(/,/g, "")) : (typeof e.visitors === "number" ? e.visitors / 1e4 : null); };
const BIG_RULE = `선정 기준: 과거 방문객(집계) ${BIG_MIN}만 명 이상 큰 행사 또는 2주 안에 열리는 서울시 공식 확정 행사 · 앞으로는 주최 측·상인회가 요청한 행사도 올라와요(예정)`;
// 서울시 공식(출처가 서울시) + 확정 + 2주 안 시작·진행 중이면 집계가 없어도 기준 통과(12-19 03:50 클로드 판단: 다가오는 크리스마스 마켓이 빠지지 않게)
const bigSoon = (e) => { if (!/서울시/.test(String(e.source || "")) || !/확정/.test(String(e.status || "")) || !/^\d{4}-\d{2}-\d{2}$/.test(String(e.start || ""))) return false; const t0 = Date.parse(e.start), t1 = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(e.end || "")) ? e.end : e.start) + 864e5, now = Date.parse(String(V?.night || new Date().toISOString().slice(0, 10))); return t1 >= now && t0 <= now + 14 * 864e5; };
// 행사 종류·주 타깃: big-events.json 에 값이 없어 행사 이름으로 종류를 보고, 타깃은 주요 행사(events.json) 같은 종류에서 가장 많은 값으로 추정 — 그래서 '(예정)'
const BIG_KIND = [[/마라톤/, "스포츠"], [/눈썰매/, "가족 나들이"], [/마켓/, "마켓"], [/디자인/, "전시"], [/재즈|거리예술/, "공연"], [/불꽃|페스티벌|축제|크리에이티브/, "축제"]];
const BIG_TGT = { 스포츠: ["20~40대", "남녀"], "가족 나들이": ["전 연령", "남녀"], 마켓: ["20~30대", "여성 많음"], 전시: ["20~30대", "여성 많음"], 공연: ["20~30대", "남녀"], 축제: ["20~30대", "남녀"] };
const bigTags = (e) => {
  const kind = e.kind || (BIG_KIND.find(([re]) => re.test(e.name)) || [, "행사"])[1];
  const t = e.target?.age ? [e.target.age, e.target.gender || "남녀", false] : [...(BIG_TGT[kind] || ["20~30대", "남녀"]), true];
  const g = t[1] === "남녀" ? "남녀 고루" : t[1];
  return `<p class="big-tags"><span class="bt kind">${esc(kind)}</span><span class="bt-l">주 타깃${t[2] ? "<sup>(예정)</sup>" : ""}</span><span class="bt age">${esc(t[0])}</span><span class="bt gen${/여성/.test(g) ? " f" : /남성/.test(g) ? " m" : ""}">${esc(g)}</span></p>`;
};
function renderBig(a) {
  const me = V.stores.find((s) => s.id === myId);
  const evs = (BIG?.events || []).filter((e) => e && e.id && e.name && (e.area === a.id || e.area === "other" || DEMO_BIG.includes(e.id)))
    .sort((p, q) => (DEMO_BIG.includes(q.id) - DEMO_BIG.includes(p.id)) || String(p.start || "").localeCompare(String(q.start || "")));
  if (!evs.length) return `<p class="big-none">예정 대형 행사 없음</p>`;
  const card = (e) => {
    const mine = bigMine(e, me), n = bigCount(e), st = alleyStats(e), formed = st.some((x) => x.formed), dl = bigDeadline(e), late = dl && Date.now() >= dl.getTime();
    const s = bigSales(e, me);
    const myRow = me ? st.find((x) => x.id === me.area) : null;
    const hero = myRow ? `<p class="big-me${myRow.formed ? " ok" : ""}"><span class="big-me-al">우리 골목 · ${esc(myRow.label)}</span><b class="big-me-n">${myRow.n}<small>/${V.min}곳</small></b><span class="big-me-t">${mine ? (myRow.formed ? "약속함 · 성립" : `약속함 · ${V.min - myRow.n}곳 더 모이면 성립`) : `신청하면 <b>${myRow.n + 1}곳째</b>${myRow.n + 1 >= V.min ? (myRow.formed ? "" : " → 성립") : ` · ${V.min - myRow.n - 1}곳 더 필요`}`}</span></p>` : "";
    const alleyRows = st.map((x) => `<li class="${x.formed ? "ok" : ""}"><b>${esc(x.label)}</b><span class="al-n">${x.n}/${V.min}곳${x.formed ? ` <em class="big-ok">성립</em>` : ` · ${V.min - x.n}곳 더 모이면 성립`}${x.mine ? " · 내 가게 포함" : ""}</span>${x.names.length ? `<small class="al-names">${x.formed ? "" : "먼저 약속: "}${x.names.map(esc).join(" · ")}</small>` : ""}</li>`).join("");
    return `<article class="big-card${mine ? " mine" : ""}${formed ? " formed" : ""}" data-big="${esc(e.id)}">
      <div class="big-top"><b>${esc(String(e.name).replace(/\s*\([^)]*예시[^)]*\)/, ""))}</b>${e.area === "other" ? `<span class="big-st">다른 골목 콜라보</span>` : e.status ? `<span class="big-st">${esc(String(e.status).split(" — ")[0].replace(/\(E\)/g, "(예정)").replace("예정(예정)", "예정"))}</span>` : ""}</div>
      ${bigTags(e)}
      ${hero}
      <p class="big-key"><span><i aria-hidden="true">🕘</i>${e.endTime ? `<b>${esc(e.endTime)}</b> 끝` : "끝 시각 미정"}</span><span><i aria-hidden="true">👥</i>${(() => { const t = peopleTxt(e.visitors), k = t.indexOf("("); return k > 0 ? `<b>${esc(t.slice(0, k).trim())}</b><small class="big-key-src">${esc(t.slice(k))}</small>` : `<b>${esc(t)}</b>`; })()}</span></p>
      <ul class="big-info">
        <li><i aria-hidden="true">🗓️</i><span>${esc(bigDates(e))}${isYmd(e.start) ? "" : ` <small class="big-tbd">· 날짜 확정 뒤 알림</small>`}</span></li>
        <li><i aria-hidden="true">📍</i><span>${esc(e.place || "")}${e.areaLabel ? ` · ${esc(e.areaLabel)}` : ""}</span></li>
      </ul>
      <div class="big-bar" aria-label="약속 ${n}/${V.min}곳"><i style="width:${Math.min(100, (n / V.min) * 100)}%"></i></div>
      <p class="big-n">끝나고 갈 골목 <b>${st.filter((x) => x.formed).length}/${st.length}곳 성립</b>${formed ? ` <em class="big-ok">— 주최 측·구청 안내 가능</em>` : ""}</p>
      <ul class="big-alleys">${alleyRows}</ul>
      <details class="big-sales"><summary>행사 밤 예상 매출(예정) ${s.val != null ? `<b>약 ${man(s.val)}원</b>` : `<span class="big-sales-wait">${esc(s.txt)}</span>`}</summary><small>${s.val != null ? esc(s.txt) : `= 지난밤 시간대 매출 × (행사 밤 예상 지수 ÷ 그때 실측 지수) · ${esc(s.txt)}`} · 행사 밤 실측이 쌓이면 그 기록으로 추천</small></details>
      <div class="big-act">
        ${!me ? `<span class="note">로그인한 가게 기준으로 약속해요</span>`
          : !mine ? `${bigNights(e).length > 1 ? `<label class="big-until"><span>어느 날 밤</span><select data-bignight="${esc(e.id)}" aria-label="며칠 밤에 열지">${bigNights(e).map((d, i) => `<option value="${d}"${i === 0 ? " selected" : ""}>${mdw(d)} 밤</option>`).join("")}<option value="all">전 기간 ${bigNights(e).length}일 모두</option></select></label>` : ""}<label class="big-until"><span>몇 시까지</span><select data-biguntil="${esc(e.id)}" aria-label="이 행사 밤 몇 시까지 열지">${untilSteps(Math.min(Number(me.usualClose) || 21, 22)).filter((h) => h >= bigMinUntil(e)).map((h) => `<option value="${h}"${h === bigMinUntil(e) ? " selected" : ""}>${HL(h)}까지</option>`).join("")}</select><small class="big-min">최소 ${HL(bigMinUntil(e))}${e.endTime ? ` = 행사 끝 ${esc(e.endTime)} + 2시간` : ""}${bigEndH(e) != null && bigEndH(e) + 2 < (Number(V?.minUntil) || 23) ? "(23시보다 이르면 23시)" : ""}</small></label><button type="button" class="btn gold sm" data-bigp="${esc(e.id)}">이 행사 밤 연장 약속</button>`
          : late ? `<span class="pledged-tag sm">약속함 · ${esc(bigNightTxt(e, me))} · ${HL(bigUntil(e, me))}까지</span><button type="button" class="mb-x sub" data-bigsub="${esc(e.id)}">대타 구함</button>`
          : `<span class="pledged-tag sm">약속함 · ${esc(bigNightTxt(e, me))} · ${HL(bigUntil(e, me))}까지</span><button type="button" class="mb-x" data-bigp="${esc(e.id)}">약속 취소</button>`}
        ${formed ? `<button type="button" class="btn line sm" data-host="${esc(e.id)}">주최 측용 안내 페이지 미리 보기</button>` : ""}
        ${e.url ? `<a class="ev-link" href="${esc(e.url)}" target="_blank" rel="noopener">행사 정보</a>` : ""}
      </div>
      ${me && !mine ? `<p class="big-why">${esc(UNTIL_WHY)}</p>` : ""}
      <p class="big-rule">${late ? "전날 21시가 지나 못 열게 되면 '대타 구함'으로 같은 골목 미신청 가게에 요청해요" : `${isYmd(e.start) ? "" : "미리 약속 잡기 가능 · 날짜 확정 뒤 알림 · "}전날 21시까지는 취소·변경 자유(돈 물림 없음) · 그 뒤 못 열게 되면 '대타 구함'`}</p>
    </article>`; };
  const pass = (e) => e.area !== "other" && ((bigMan(e) ?? 0) >= BIG_MIN || bigSoon(e));   // 성수 밖 콜라보 예시는 기준 목록에서 뺌(12-19 03:40 "예시 행사 넣지 않음") — 더 보기에만
  const top = evs.filter(pass).sort((p, q) => (DEMO_BIG.includes(q.id) - DEMO_BIG.includes(p.id)) || (bigSoon(q) - bigSoon(p)) || ((bigMan(q) ?? 0) - (bigMan(p) ?? 0))), rest = evs.filter((e) => !pass(e));
  return `<p class="big-rule-top">${esc(BIG_RULE)}</p>${top.length ? `<div class="big-list">${top.map(card).join("")}</div>` : `<p class="big-none">기준을 넘는 행사 없음</p>`}${rest.length ? `<details class="big-more"><summary>기준 밑·집계 없는 행사 ${rest.length}건 더 보기</summary><div class="big-list">${rest.map(card).join("")}</div></details>` : ""}`;
}
function bindBig() {
  const me = V.stores.find((s) => s.id === myId), find = (id) => (BIG?.events || []).find((x) => x.id === id);
  document.querySelectorAll("#modeCard [data-bigp]").forEach((b) => b.onclick = () => {
    if (!me) return; const bp = loadBigP(), id = b.dataset.bigp, e = find(id); bp[id] ||= {};
    if (bp[id][me.id]) { delete bp[id][me.id]; localStorage.setItem(BIGP, JSON.stringify(bp)); toast(`${e?.name || "행사"} 밤 약속을 취소했어요 — 같은 골목 가게들에 알림이 가요`); renderMode(); return; }
    const us = document.querySelector(`#modeCard [data-biguntil="${CSS.escape(id)}"]`), until = Math.max(Number(us?.value) || 23, Number(V?.minUntil) || 23);
    const ns = document.querySelector(`#modeCard [data-bignight="${CSS.escape(id)}"]`), night = ns?.value || (e && isYmd(e.start) ? e.start : null);
    bp[id][me.id] = { at: new Date().toISOString(), until, night }; localStorage.setItem(BIGP, JSON.stringify(bp));
    const n = e ? bigCount(e) : 1;
    addNote(e?.areaLabel || myArea().label, n >= V.min ? `${e?.name || "행사"} 밤 ${n}곳 성립 — 주최 측·구청 안내 가능, 먼저 약속한 ${n - 1}곳 사장님께 ${viaText()}로 알렸어요` : `${e?.name || "행사"} ${e ? bigNightTxt(e, me) : "밤"} 연장 약속 (${n}/${V.min}곳) — 5곳이 모이면 주최 측 안내 페이지·QR이 만들어져요`);
    render();
  });
  document.querySelectorAll("#modeCard [data-bigsub]").forEach((b) => b.onclick = () => { const e = find(b.dataset.bigsub); addNote(e?.areaLabel || myArea().label, `${e?.name || "행사"} 밤 — 같은 골목 미신청 가게에 대타 요청을 보냈어요`); render(); });
  document.querySelectorAll("#modeCard [data-host]").forEach((b) => b.onclick = () => hostPreview(find(b.dataset.host)));
}
function hostPreview(e) {
  let el = $("#hostModal");
  if (!el) { el = document.createElement("div"); el.id = "hostModal"; el.className = "host-modal"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "주최 측용 안내 페이지 미리 보기"); document.body.append(el); }
  const a = myArea(), st = e ? alleyStats(e) : [alleyStat({ id: "-", area: a.id }, a.id)];
  const link = `${location.origin}/guest.html?tab=event`;
  el.innerHTML = `<div class="host-box">
    <div class="nh-head"><small>주최 측용 안내 페이지 미리 보기 · 5곳 성립 뒤 자동 생성</small><button type="button" class="nh-close" data-hclose aria-label="닫기">닫기</button></div>
    <h3>${esc(e?.name || "행사")} 끝나고 열린 골목</h3>
    ${st.map((x) => `<p class="host-line${x.formed ? "" : " wait"}"><b>${esc(x.label)} ${x.n}곳</b> · ${x.formed ? `${HL(MIN_UNTIL())}까지` : `모집 중(${V.min - x.n}곳 더)`}${e?.endTime ? ` · 행사 ${esc(e.endTime)} 끝` : ""}${x.formed && x.names.length ? `<br><small>${x.names.map(esc).join(" · ")}</small>` : ""}</p>`).join("")}
    <div class="host-qr"><i aria-hidden="true">QR</i><span>손님 화면 링크<br><code>${esc(link)}</code></span></div>
    <p class="note">출구·안내판에 이 QR을 두면 관람객이 열린 골목과 자리 상황을 바로 봐요<br>(주최 측 안내는 제안 예정·미협의)</p>
  </div>`;
  el.hidden = false;
  el.querySelector("[data-hclose]").onclick = () => { el.hidden = true; };
  el.onclick = (ev) => { if (ev.target === el) el.hidden = true; };
}

// ── 광고·패키지 신청(사장님 쪽 수익 모델 시연) — 결제·정산 없음, 이 기기에만. 손님 화면(guest)이 moon.ads.v1 을 읽어 보여 줌 ──
const ADS = "moon.ads.v1";   // { "<adId>": { type:"광고"|"패키지", storeId, storeName, area, title, desc, price, until, max, period:"tonight"|"week", at } }
const loadAds = () => { try { const o = JSON.parse(localStorage.getItem(ADS)); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; } };
const PERIOD = { tonight: "오늘 밤", week: "이번 주" };
const periodPick = (n) => `<div class="seg period" role="radiogroup" aria-label="기간">${Object.entries(PERIOD).map(([v, t], i) => `<label><input type="radio" name="${n}" value="${v}"${i ? "" : " checked"}><span>${t}</span></label>`).join("")}</div>`;
function renderAds() {
  const box = $("#adsBox"); if (!box || !V) return;
  if (box.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;   // 입력 중엔 새로 그리지 않음
  const me = V.stores.find((s) => s.id === myId);
  if (!me) {
    box.innerHTML = `<div class="empty ads-empty"><b>먼저 가게를 넣어 주세요</b><p>④ 예상 매출 계산기에서 가게를 넣으면, 그 가게 이름으로 행사 공동 홍보 카드를 올릴 수 있어요.</p><button type="button" class="btn gold" data-go2="store">가게 넣으러 가기</button></div>`;
    box.querySelector("[data-go2]").onclick = () => go("store");
    return;
  }
  const area = V.areas.find((a) => a.id === me.area) || curArea();
  const kind = kindOf(me.kind);
  // 12-19 01:10 사장님: 패키지(묶음 상품) 칸은 뺌, 광고는 '행사 공동 홍보 카드'(행사 홍보와 함께 노출)로. 저장 형식(type:"광고")은 손님 화면 호환을 위해 그대로
  const mine = Object.entries(loadAds()).filter(([, v]) => v && v.storeId === me.id && v.type === "광고").sort((p, q) => String(q[1].at).localeCompare(String(p[1].at)));
  const guestUrl = `/guest.html?area=${encodeURIComponent(area.id)}`;
  box.innerHTML = `
    <div class="ads-who"><span class="kchip ${kind}">${kind}</span><b>${esc(me.name)}</b><span class="sub">${esc(area.label)} 행사 밤 손님 화면에 떠요</span></div>
    <div class="ads-grid one">
      <form class="form adform" id="adForm">
        <h3>행사 공동 홍보 카드</h3>
        <p class="qh">행사 홍보와 함께 노출 — 손님 화면 위쪽에 한 줄로 떠요.</p>
        <p class="qh ad-prio"><b>우선 노출(예시)</b> — 성립한 골목의 가게만, 손님 화면 같은 골목 목록에서 위쪽에 '광고' 표시로 떠요 · 제안 예정·미협의</p>
        <label class="q"><span class="qt">한 줄 문구</span><input name="title" required maxlength="40" placeholder="예: 행사 끝나고 23시까지 식사돼요" autocomplete="off"></label>
        <fieldset class="q"><legend class="qt">기간</legend>${periodPick("period")}</fieldset>
        <div class="price-demo">시범 기간 무료</div>
        <button type="submit" class="btn gold wide">홍보 카드 올리기</button>
      </form>
    </div>
    <div class="ads-list">
      <div class="ads-lh"><h3>올린 것 ${mine.length}건</h3><a class="guest-link" href="${guestUrl}" target="_blank" rel="noopener">손님 화면에서 보기 ↗</a></div>
      ${mine.length ? mine.map(([id, v]) => `<div class="ad-item">
        <div><span class="ad-type">공동 홍보</span><b>${esc(v.title)}</b>
          <small>${[PERIOD[v.period] || "", "시범 무료"].filter(Boolean).join(" · ")} · ${hm(v.at)} 올림</small></div>
        <button type="button" class="ghost del" data-del="${esc(id)}" aria-label="${esc(v.title)} 지우기">지우기</button>
      </div>`).join("") : `<p class="note">아직 올린 홍보 카드가 없어요</p>`}
    </div>`;
  const save = (rec) => {
    const all = loadAds(), id = "ad" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
    all[id] = { storeId: me.id, storeName: me.name, area: area.id, at: new Date().toISOString(), ...rec };
    localStorage.setItem(ADS, JSON.stringify(all));
    renderAds();
  };
  $("#adForm").onsubmit = (e) => {
    e.preventDefault(); const f = e.target, title = f.title.value.trim();
    if (!title) return toast("한 줄 문구를 넣어 주세요");
    save({ type: "광고", title, desc: "", price: null, until: null, max: null, period: f.period.value === "week" ? "week" : "tonight" });
    toast("행사 공동 홍보 카드를 올렸어요 — 손님 화면 위쪽에 떠요");
  };
  box.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { const all = loadAds(); delete all[b.dataset.del]; localStorage.setItem(ADS, JSON.stringify(all)); renderAds(); toast("지웠어요"); });
}

// ── 머리 메뉴: 같은 페이지 안 구역으로 이동(예전 탭 이름 data-tab 그대로 — 시연 영상·캡처 스크립트가 씀) ──
const SEC = { map: "forecast", lit: "lit", week: "week", store: "store", ads: "ads", "events-sec": "events-sec", report: "report-sec" };
const go = (k) => { document.getElementById(SEC[k] || k)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); $("#siteNav").classList.remove("open"); $("#menuBtn").setAttribute("aria-expanded", "false"); };
document.querySelectorAll(".tabs button").forEach((b) => b.onclick = () => go(b.dataset.tab));
document.querySelectorAll("[data-go]").forEach((x) => x.onclick = (e) => { e.preventDefault(); go(x.dataset.go); });
$("#menuBtn").onclick = () => { const o = $("#siteNav").classList.toggle("open"); $("#menuBtn").setAttribute("aria-expanded", String(o)); };
const spy = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return;
  const k = Object.keys(SEC).find((x) => SEC[x] === e.target.id);
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === k));
}), { rootMargin: "-45% 0px -50% 0px" });
Object.values(SEC).forEach((id) => { const el = document.getElementById(id); if (el) spy.observe(el); });

document.querySelectorAll('#storeForm [name="kind"]').forEach((x) => x.onchange = () => syncKind(KINDS[curKind()].close));
$("#closeSel").onchange = () => syncUntil();
$("#storeForm").onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target)); data.id = myId;
  const a = curArea(); data.area = a.id;   // 확장 골목을 고른 중이면 curArea() = 내 가게 골목 → 없으면 첫 실측 골목(확장 골목엔 저장 안 함)
  if (xAlley()) toast(`가게는 ${a.label}(실측 골목)에 저장해요 — 확장 골목은 시범 뒤`);
  data.lastHourSales = Number(data.refSales) || 0;   // 서버 쪽 성적표 계산이 쓰는 칸(평소 밤 한 시간 매출)
  try {
    const s = await api("/api/store", data);
    myId = s.id; localStorage.setItem("moon.store", myId);
    if (Number(data.lat) && Number(data.lng)) { const pos = loadPos(); pos[myId] = [Number(data.lat), Number(data.lng)]; localStorage.setItem(POS, JSON.stringify(pos)); }
    localStorage.setItem(CALC, JSON.stringify({ refSales: Number(data.refSales) || 0, refHour: Number(data.refHour) || null, target: data.target, until: Number(data.until) || null }));
    V = await api("/api/state"); render();
    if (PENDING_APPLY) { PENDING_APPLY = false; const me = V.stores.find((x) => x.id === myId); if (me) await applyTomorrow(me); }
    else if (matchMedia("(max-width: 960px)").matches) $("#storeResult").scrollIntoView({ behavior: "smooth" });
  } catch (err) { toast(err.message); }
};
$("#reset").onclick = async () => {
  if (!confirm("처음 상태로 되돌릴까요? 넣은 가게·신청·좌석·광고가 지워져요.")) return;
  V = await api("/api/reset", {}); myId = null; localStorage.removeItem("moon.store"); localStorage.removeItem(CALC); localStorage.removeItem(WK); localStorage.removeItem(SEATS); localStorage.removeItem(ADS); localStorage.removeItem(NOTES); localStorage.removeItem(POS); localStorage.removeItem(SALES); localStorage.removeItem(MODE_KEY); localStorage.removeItem(BIGP);
  $("#storeForm").reset(); syncKind(); await ensureMyStore(); render();
};
addEventListener("storage", (e) => { if (V && (e.key === "moon.events.v1" || e.key === WK)) renderCalendar(); if (V && e.key === SEATS) render(); if (V && e.key === ADS) renderAds(); if (e.key === LOGIN) gate(); });
document.addEventListener("click", (e) => { if (V && e.target.closest?.("#eventsBox button")) setTimeout(renderCalendar, 50); }); // 행사 동의를 누르면 이번 주 표도 바로

async function tick() { try { V = await api("/api/state"); window.MOON_NIGHT = V.night; await ensureMyStore(); render(); } catch (e) { console.error(e); } }
await detectMode();
await loadSide();
fitBar();
initApply();
await tick();
window.dispatchEvent(new CustomEvent("moon:area", { detail: areaId() }));
window.dispatchEvent(new CustomEvent("moon:night", { detail: V.night }));   // 행사 구역(events.js): 내일 행사만 동의 가능
if (!B) setInterval(tick, 5000); // 노트북 서버일 때: 다른 휴대폰에서 누른 약속도 5초 안에 보이게
