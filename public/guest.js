// 달빛예보 손님 화면 — "오늘 밤, 어디까지 열려 있지?"
// 사장님 화면(app.js)과 같은 자료를 읽기만 한다(가져다 쓰지 않고 필요한 부분만 옮겨 적음).
//   - 노트북 서버: /api/state(화면 상태) / 인터넷 정적판: /bundle.json + 이 기기 localStorage 'moon.state.v2'
//   - 남은 자리: localStorage 'moon.seats.v1'(사장님 화면이 씀) — 다른 탭에서 바뀌면 storage 이벤트로 바로 반영
//   - 사장님 소식(행사 공동 홍보): localStorage 'moon.ads.v1'(사장님 화면이 씀) — 같은 방식으로 바로 반영
//   - 행사: /events.json
// 탭 둘(12-19 사장님 결정): ?tab=event → ① 행사 골목(5곳 약속이 성립된 골목만), ?tab=open → ② 연장영업 가게 찾기(성립과 상관없이 한 곳씩)

const NAVER_MAP_CLIENT_ID = "wvnbyf37za"; // app.js 와 같은 네이버 클라우드 Maps Client ID(ncpKeyId)
const NIGHT = [18, 19, 20, 21, 22, 23, 24, 25, 26];
const PLEDGE_MIN = 5;
// 최소 연장 시각(사장님 12-19): 약속 가게 모두 이 시각까지는 열어야 성립, 그 뒤는 가게마다 다름. bundle cfg.minUntil(서버는 state.minUntil), 없으면 23
const minUntil = () => Number(SV?.minUntil || B?.cfg?.minUntil) || 23;
const pledgeOk = (s) => !!s.pledged && (s.until == null || s.until === "" || Number(s.until) >= minUntil());
const KINDS = { 식당: { maxUntil: 23, close: 21 }, 카페: { maxUntil: 23, close: 21 }, 술집: { maxUntil: 27, close: 24 } };
const CENTER_FALLBACK = { POI068: [37.5432, 127.0559], POI025: [37.5474, 127.0473] };
const LS_STATE = "moon.state.v2", LS_SEATS = "moon.seats.v1", LS_AREA = "moon.guest.area";
// 사장님 화면이 쓰는 소식: { "<adId>": { type:"광고"|"패키지", storeId, storeName, area, title, desc, price, until, max, period:"tonight"|"week", at } } — 손님 화면은 '광고'만 행사 공동 홍보로 보여 줌
const LS_ADS = "moon.ads.v1";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DOW = "일월화수목금토";
const mdw = (s) => `${Number(s.slice(5, 7))}월 ${Number(s.slice(8, 10))}일 ${DOW[new Date(s + "T12:00:00").getDay()]}요일`;
const getJson = async (u) => { try { const r = await fetch(u, { cache: "no-store" }); return r.ok && (r.headers.get("content-type") || "").includes("json") ? await r.json() : null; } catch { return null; } };
const kindOf = (k) => { const s = String(k || ""); if (KINDS[s]) return s; if (/주점|술|바|호프|포차|이자카야|펍|와인/.test(s)) return "술집"; if (/카페|디저트|커피|베이커리/.test(s)) return "카페"; return "식당"; };
const busy = (v) => (v == null ? { key: "none", label: "자료 없음" } : v >= 115 ? { key: "high", label: "붐빔" } : v >= 85 ? { key: "mid", label: "보통" } : { key: "low", label: "한산" });
const shortH = (h) => (h === 24 ? "0시" : h > 24 ? `${h - 24}시` : `${h}시`);
// 마감 시각 글자: 20 → 저녁 8시, 23 → 밤 11시, 24 → 자정, 25 → 새벽 1시, 28 → 새벽 4시
const untilLabel = (h) => (h == null ? "" : h % 1 ? `${untilLabel(Math.floor(h)).replace("자정", "새벽 0시")} ${Math.round((h % 1) * 60)}분` : h === 24 ? "자정" : h > 24 ? `새벽 ${h - 24}시` : h >= 21 ? `밤 ${h - 12}시` : h >= 18 ? `저녁 ${h - 12}시` : `${h}시`);
// "02:00" 같은 글자여도 밤 시각(26)으로
const toNightH = (u) => { if (u == null || u === "") return null; if (typeof u === "number") return u; const m = String(u).match(/(\d{1,2})(?::(\d{2}))?/); if (!m) return null; const h = Number(m[1]); return h < 12 ? h + 24 : h; };
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const NOW = () => {
  const real = new Date(), night = String((typeof SV !== "undefined" && SV?.night) || (typeof B !== "undefined" && B?.cfg?.night) || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(night)) return real;
  const t0 = new Date(night + "T18:00:00+09:00").getTime(), t1 = t0 + 12 * 3600e3;
  return real.getTime() >= t0 && real.getTime() < t1 ? real : new Date(night + "T22:30:00+09:00");
};
const nowNightH = () => { const h = NOW().getHours(); return h < 6 ? h + 24 : h; };
// 지금 시각(밤 시각, 분 포함): 새벽 1시 30분 → 25.5
const nowNightF = () => nowNightH() + NOW().getMinutes() / 60;
const nowHHMM = () => { const d = NOW(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
// 남은 자리 갱신이 얼마나 지났는지: 방금 / 12분 전 / 2시간 전 / 12/17 23:10
const agoText = (iso) => {
  const t = new Date(iso).getTime(); if (Number.isNaN(t)) return "";
  const m = Math.floor((Date.now() - t) / 60e3);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}시간 전`;
  const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${hhmm(iso)}`;
};
// 밤 기준 날짜(새벽 6시 전은 전날 밤): 소식 '오늘 밤만' 판단용
const nightDate = (t) => { const d = new Date(t - 6 * 3600e3); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// 21.5 → "21:30", 26 → "02:00"
const hLabel = (h) => { const m = Math.round(h * 60); return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`; };
// 3.5 → "3시간 30분"
const durText = (d) => { const m = Math.max(0, Math.round(d * 60)), hh = Math.floor(m / 60), mm = m % 60; return hh && mm ? `${hh}시간 ${mm}분` : hh ? `${hh}시간` : `${mm}분`; };
// 두 지점 사이 거리(km) — 가까운 골목 순 정렬용
const distKm = (a, b) => { const R = 6371, r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r, x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };

// ── 자료 ──
let MODE = "static", B = null, SV = null; // SV = 노트북 서버 화면 상태
let EVT = [];
let AREAS = [];
const Q = new URLSearchParams(location.search);
// 주소 ?tab=event|open (행사장 QR → event, 가게 QR → open), 없으면 ① 행사 골목
let TAB = Q.get("tab") === "open" ? "open" : "event";
// 주소 ?area=POI068 이 있으면 그 골목이 먼저(사장님 화면·QR 링크), 없으면 이 기기에 기억한 골목
const URL_AREA = Q.get("area");
let AREA = URL_AREA || localStorage.getItem(LS_AREA) || null;
let FILTER = "all";
// '행사 끝나고 갈 곳' 거르기: { key, name, h(끝 시각, 밤 시각), assumed(끝 시각 몰라 22시로 봄) } 또는 null
let AFTER = null;
const EV_REG = new Map(); // 행사 열쇠 → { key, name, h, assumed }
// ② 연장영업 가게 찾기 상태
let OPEN_AREA = "all"; // 골목 거르기('all' 또는 골목 id)
let GEO = null; // 손님 위치 [lat, lng](단추를 눌러 허락했을 때만)
let OPEN_ALL = []; // 지금 연장영업 가게 전체(골목 섞임)

async function loadAll() {
  // 인터넷 정적판이면 bundle.json 이 있음 → 없을 때만 노트북 서버(/api/state)로
  B = await getJson("/bundle.json");
  if (!B) { SV = await getJson("/api/state"); if (SV?.areas) MODE = "server"; else SV = null; }
  const [ev, big, al] = await Promise.all([getJson("/events.json"), getJson("/big-events.json"), getJson("/alleys.json")]);
  EVT = ev?.events || [];
  BIG = big?.events || [];
  EXT_RAW = Array.isArray(al?.alleys) ? al.alleys : [];
}
// 확장 골목(alleys.json): 아직 가게 약속이 없는 '예정' 골목. 기준 행사(why)만 작은 글로 보여 줌. 성수 2곳(실측)과 겹치는 것은 뺌
let EXT_RAW = [];
const extAlleys = () => EXT_RAW.filter((x) => x.id && x.label && !AREAS.some((a) => a.id === x.id)).map((x) => ({
  id: x.id, label: x.label, short: x.short || x.label, why: String(x.why || "").trim(),
  hours: Object.fromEntries(NIGHT.filter((h) => x.hours?.[h]?.index != null).map((h) => [h, { index: x.hours[h].index }])),
  nowPop: Number(x.nowPop) || null, nowAt: x.nowAt || "", congest: x.congest || "",
}));
const extWhy = (x) => (x.why ? `<small class="g-ext-why">행사: ${esc(x.why)}</small>` : "");
// 예정 골목의 지금 상태 한 줄: 시간별 지수가 전부 비면 "오늘 밤 예보는 18시 이후(예정) · 지금 N명", 있으면 "자정 뒤 붐빔 · 지금 N명(보통)"
function extNow(x) {
  const now = x.nowPop ? `<span class="nw">지금 ${x.nowPop.toLocaleString("ko-KR")}명${x.congest ? `(${esc(x.congest)})` : ""}</span>` : "";
  const lb = lateBusy(x);
  const head = lb.key === "none" ? "오늘 밤 예보는 18시 이후(예정)" : `자정 뒤 ${lb.label}`;
  return `<small class="g-ext-now">${[head, now].filter(Boolean).join(" · ")}</small>`;
}
// ① 아래쪽: 앞으로 켜질 행사 골목(예정) 칩 — 짧은 이름(short)으로, 고를 수는 없음
function renderExt() {
  const list = extAlleys(), sec = $("#gExtSec");
  sec.hidden = !list.length;
  $("#gExtList").innerHTML = list.map((x) => `<li class="g-chip ext" style="--h:${hueOf(x.id)}">
      <span class="g-chip-top"><span class="g-chip-tag">예정</span></span>
      <b>${esc(x.short)}</b>
      ${extNow(x)}
      ${extWhy(x)}
    </li>`).join("");
}
// ① 머리글의 큰 행사 1~2건: 날짜가 확정된 것(YYYY-MM-DD) 가운데 오늘 열리는 것 → 가까운 순. 날짜가 어림인 것은 안 보여 줌
let BIG = [];
const isoDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
function bigSoon(n = 2) {
  const d = tonight();
  return BIG.filter((e) => e.name && isoDay(e.start) && isoDay(e.end) && e.end >= d && !/\(E\)/.test(`${e.status || ""}${e.name}`))
    .sort((x, y) => (x.start <= d && d <= x.end ? 0 : 1) - (y.start <= d && d <= y.end ? 0 : 1) || x.start.localeCompare(y.start))
    .slice(0, n)
    .map((e) => { const on = e.start <= d && d <= e.end; const days = Math.round((new Date(e.start + "T12:00:00") - new Date(d + "T12:00:00")) / 864e5); return { ...e, on, when: on ? "오늘" : days === 1 ? "내일" : `${Number(e.start.slice(5, 7))}월 ${Number(e.start.slice(8, 10))}일부터` }; });
}
// ① 맨 위 '메인 행사 고르기'(12-19 03:40 사장님): 날짜 칩 + 행사 이름 고르기 → 그 행사와 이어진 골목 2~3곳(사장님 화면 BIG_ALLEYS와 같음)의 여는 가게·열 예정 가게.
// 주소 ?event=<id> 로 미리 골라 둠(행사장 QR·행사 홈페이지 바로가기). 행사 골목 목록 자체(성립 + 오늘 밤 행사 있는 골목만 켜짐)는 그대로
const BIG_ALLEYS = ["POI068", "POI025"];
let EV_SEL = Q.get("event") || null, EV_DAY = null;
const evAlleys = (e) => [e.area, ...BIG_ALLEYS].filter((v, i, arr) => areaById(v) && arr.indexOf(v) === i).map(areaById);
function mainEvents() {
  const d = tonight();
  const on = (e) => isoDay(e.start) && isoDay(e.end) && e.start <= d && d <= e.end;
  return BIG.filter((e) => e.id && e.name && areaById(e.area) && !(isoDay(e.end) && e.end < d))
    .map((e) => ({ ...e, on: on(e) }))
    .sort((x, y) => (y.on - x.on) || (isoDay(y.start) - isoDay(x.start)) || String(x.start).localeCompare(String(y.start)));
}
function evDayKey(e) {
  if (e.on) return "진행 중";
  const s = String(e.start || "");
  if (isoDay(s)) return `${Number(s.slice(5, 7))}월 ${Number(s.slice(8, 10))}일`;
  const m = s.match(/^(\d{4})-(\d{2})/); if (!m) return "날짜 미정";
  return `${m[1] !== tonight().slice(0, 4) ? m[1].slice(2) + "년 " : ""}${Number(m[2])}월(예정)`;
}
const evDates = (e) => { const f = (s) => (isoDay(s) ? `${Number(s.slice(5, 7))}월 ${Number(s.slice(8, 10))}일` : String(s || "").replace(/\((E|예정)\)/g, "").trim() + "(예정)"); return !e.end || e.start === e.end ? f(e.start) : `${f(e.start)} ~ ${f(e.end)}`; };
function renderBig() {
  const box = $("#gBig"), evs = mainEvents();
  box.hidden = !evs.length;
  if (!evs.length) { box.innerHTML = ""; const l = $("#gEvLink"); if (l) l.hidden = true; return; }
  if (!evs.some((e) => e.id === EV_SEL)) EV_SEL = evs[0].id;
  const sel = evs.find((e) => e.id === EV_SEL);
  const days = [...new Set(evs.map(evDayKey))];
  if (!EV_DAY || (EV_DAY !== "all" && !days.includes(EV_DAY)) || (EV_DAY !== "all" && evDayKey(sel) !== EV_DAY)) EV_DAY = evDayKey(sel);
  const shown = EV_DAY === "all" ? evs : evs.filter((e) => evDayKey(e) === EV_DAY);
  const openIds = eventAreas().map((a) => a.id);
  const bp = (() => { try { return JSON.parse(localStorage.getItem("moon.bigpledge.v1"))?.[sel.id] || {}; } catch { return {}; } })();   // 사장님 화면 '행사 밤 연장 약속'(가게별 몇 시까지)
  const rows = evAlleys(sel).map((a) => {
    const st = storesOf(a);
    // 이 행사 밤에 약속한 가게 = 연장을 신청한 가게(pledged) + 이 행사에 행사 밤 약속한 가게. 신청 안 한 가게(시연 내 가게 포함)는 안 나옴
    const pl = a.allStores.filter((s) => pledgeOk(s) || bp[s.id]);
    const names = pl.map((s) => { const v = bp[s.id]; return v ? `${s.name}(${untilLabel((typeof v === "object" && Number(v.until)) || 23)}까지)` : s.name; });
    const n = Math.max(pl.length, a.pledge.formed ? a.pledge.count : 0), ok = n >= PLEDGE_MIN;
    if (a.pledge.formed && openIds.includes(a.id) && sel.on) return `<li class="g-mev-al open"><div><b>${esc(a.short || a.label)}</b><span class="g-mev-st on">지금 열림 · ${st.length}곳</span></div><button type="button" class="g-big-go" data-go-area="${esc(a.id)}">가게 보기 →</button></li>`;
    if (ok) return `<li class="g-mev-al plan"><div><b>${esc(a.short || a.label)}</b><span class="g-mev-st">행사 날 열 예정 · ${n}곳 약속</span></div>${names.length ? `<small class="g-mev-names">${names.map(esc).join(" · ")}</small>` : ""}${openIds.includes(a.id) ? `<button type="button" class="g-big-go ghost" data-go-area="${esc(a.id)}">오늘 밤 가게 보기 →</button>` : ""}</li>`;
    return `<li class="g-mev-al wait"><div><b>${esc(a.short || a.label)}</b><span class="g-mev-st wait">모집 중 ${n}/${PLEDGE_MIN}곳</span></div><small class="g-mev-names">${names.length ? `신청한 가게: ${names.map(esc).join(" · ")}<br>` : ""}${PLEDGE_MIN}곳이 함께 열기로 하면 여기에 켜져요</small></li>`;
  }).join("");
  box.innerHTML = `<div class="g-mev">
      <h2 class="g-h2 sm" id="gMevH">행사 고르기</h2>
      <div class="g-mev-days" role="group" aria-label="행사 날짜">${["all", ...days].map((k) => `<button type="button" data-evday="${esc(k)}" class="${k === EV_DAY ? "on" : ""}" aria-pressed="${k === EV_DAY}">${k === "all" ? "전체" : esc(k)}</button>`).join("")}</div>
      <label class="g-mev-pick"><span class="g-sr">행사 이름</span><select id="gEvSel" aria-labelledby="gMevH">${shown.map((e) => `<option value="${esc(e.id)}"${e.id === EV_SEL ? " selected" : ""}>${esc(e.name)}</option>`).join("")}</select></label>
      <div class="g-mev-card${sel.on ? " on" : ""}">
        <p class="g-mev-when"><b>${sel.on ? "진행 중" : esc(evDates(sel))}</b>${sel.on ? ` · ${esc(evDates(sel))}` : ""}${sel.endTime ? ` · <b>${esc(sel.endTime)}</b> 끝` : ""}</p>
        <p class="g-mev-al-h">끝나고 갈 골목</p>
        <ul class="g-mev-alleys">${rows}</ul>
      </div>
    </div>`;
  box.querySelectorAll("[data-evday]").forEach((b) => b.onclick = () => { EV_DAY = b.dataset.evday; if (EV_DAY !== "all") { const f = evs.find((e) => evDayKey(e) === EV_DAY); if (f) EV_SEL = f.id; } pickEvent(EV_SEL); });
  box.querySelector("#gEvSel").onchange = (ev) => pickEvent(ev.target.value);
  box.querySelectorAll("[data-go-area]").forEach((b) => b.onclick = () => { setArea(b.dataset.goArea); $("#g-stores").scrollIntoView({ behavior: "smooth", block: "start" }); });
  const link = $("#gEvLink");
  if (link) { const u = `${location.origin}/guest.html?tab=event&event=${encodeURIComponent(sel.id)}`; link.hidden = false; link.innerHTML = `행사장 QR·행사 홈페이지 링크로 이 화면을 바로 열 수 있어요<br><code>${esc(u)}</code>`; }
}
function pickEvent(id) {
  EV_SEL = id;
  try { const q = new URLSearchParams(location.search); q.set("tab", "event"); q.set("event", id); history.replaceState(null, "", `${location.pathname}?${q}`); } catch {}
  const e = BIG.find((x) => x.id === id), open = e ? evAlleys(e).find((a) => eventAreas().some((x) => x.id === a.id)) : null;
  if (open && open.id !== AREA) setArea(open.id);
  renderBig();
}
const tonight = () => (SV?.night || B?.cfg?.night || new Date().toISOString().slice(0, 10));

// 정적판 가게 상태 = app.js loadLocal() 과 같게: 이 기기에 넣은 값, 없으면 기본 가게(seed)
function loadStores() {
  if (MODE === "server") return SV.stores || [];
  const seed = () => structuredClone(B?.seed?.stores || []);
  try { const st = JSON.parse(localStorage.getItem(LS_STATE)); return st?.stores || seed(); } catch { return seed(); }
}
const loadSeats = () => { try { return JSON.parse(localStorage.getItem(LS_SEATS)) || {}; } catch { return {}; } };
// 사장님 소식 가운데 '광고'(행사 공동 홍보)만. areaId 가 있으면 그 골목 것만, 기간 지난 것은 뺌(오늘 밤만 = 같은 밤, 이번 주 = 7일 안)
function loadAds(areaId) {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(LS_ADS)) || {}; } catch { raw = {}; }
  if (!raw || typeof raw !== "object") return [];
  const now = Date.now(), today = nightDate(now);
  const areaOfStore = (id) => AREAS.find((a) => a.allStores.some((s) => s.id === id))?.id;
  return Object.entries(raw).map(([id, v]) => ({ ...(v && typeof v === "object" ? v : {}), id }))
    .filter((v) => v.type === "광고" && (v.title || v.desc))
    .map((v) => ({ ...v, area: v.area || areaOfStore(v.storeId) }))
    .filter((v) => !areaId || v.area === areaId)
    .filter((v) => {
      const t = new Date(v.at).getTime(); if (Number.isNaN(t)) return true;
      return v.period === "week" ? now - t < 7 * 864e5 : nightDate(t) === today;
    })
    .sort((x, y) => String(y.at || "").localeCompare(String(x.at || "")));
}

// 오늘 밤 시간별 손님 지수: 실측(이미 지난 시간) → 당일 15시 재확인 → 전날 예보 순으로
function liveHours(id) {
  const out = {};
  const ac = MODE === "server" ? null : B?.actuals?.[id]?.hours || {};
  const area = MODE === "server" ? SV.areas.find((a) => a.id === id) : null;
  const fc = MODE === "server" ? area?.forecast?.hours || {} : B?.forecast?.areas?.[id]?.hours || {};
  const pv = MODE === "server" ? area?.preview?.hours || {} : B?.preview?.areas?.[id]?.hours || {};
  const acS = {};
  if (area?.report?.rows) for (const r of area.report.rows) if (r.actual != null) acS[r.hour] = r.actual;
  for (const h of NIGHT) {
    const a = ac?.[h]?.index ?? acS[h];
    if (a != null) out[h] = { index: a, src: "실측" };
    else if (fc[h]?.index != null) out[h] = { index: fc[h].index, src: "예보" };
    else if (pv[h]?.index != null) out[h] = { index: pv[h].index, src: "예보" };
  }
  return out;
}

function buildAreas() {
  const stores = loadStores();
  const cfgAreas = MODE === "server" ? SV.areas : B?.cfg?.areas || [];
  const centers = B?.realStores?.areas || {};
  AREAS = cfgAreas.map((a) => {
    const mine = stores.filter((s) => s.area === a.id);
    const pledged = mine.filter(pledgeOk); // lib/core.mjs pledgeStatus 와 같은 셈(최소 연장 시각 못 미치는 약속은 안 셈)
    const c = centers[a.id]?.center;
    return {
      id: a.id, label: a.label, short: a.label.replace(/동?카페거리$/, "카페거리"), live: true,
      center: Array.isArray(c) ? c : c ? [c.lat, c.lng] : CENTER_FALLBACK[a.id] || [37.5446, 127.0557],
      hours: liveHours(a.id),
      allStores: mine,
      pledge: { count: pledged.length, formed: pledged.length >= PLEDGE_MIN },
    };
  });
}
// 5곳 약속이 성립된 골목(②에 '골목째 여는 곳'으로 전부) / ① 행사 골목 = 그 가운데 오늘 밤 행사와 엮인 골목만(사장님 12-19 01:55)
const formedAreas = () => AREAS.filter((a) => a.pledge?.formed);
const hasEventTonight = (a) => tonightEvents(a).length > 0 || bigSoon(99).some((e) => e.on && e.area === a.id);
const eventAreas = () => formedAreas().filter(hasEventTonight);
const curArea = () => eventAreas().find((a) => a.id === AREA) || eventAreas()[0] || AREAS[0];
const areaById = (id) => AREAS.find((a) => a.id === id);

const SEAT = { 여유: { key: "g", dot: "🟢", word: "자리 여유" }, 조금: { key: "y", dot: "🟡", word: "자리 조금" }, 만석: { key: "r", dot: "🔴", word: "만석" } };
const hasSeat = (s) => !!(s.seat && (s.seat.level === "여유" || s.seat.level === "조금"));
const isFull = (s) => s.seat?.level === "만석";
// 지금 여는 곳 먼저 → 자리 있는 곳 → 늦게까지 여는 순
const openNow = (s) => (s.close ?? s.until ?? 0) > nowNightF();
const storeOrder = (x, y) => (openNow(y) - openNow(x)) || (hasSeat(y) - hasSeat(x)) || ((y.until ?? 0) - (x.until ?? 0));

function seatOfFn() {
  const seats = loadSeats();
  return (s) => {
    const v = seats[s.id];
    if (v && v.level) return { level: v.level, at: v.at };
    const fb = typeof s.seat === "string" ? s.seat : s.seat?.level; // moon.seats.v1 먼저, 없으면 기본 가게 자체 seat
    return fb ? { level: fb, at: null } : null;
  };
}
const storePos = (s, a, i) => (s.lat && s.lng ? [s.lat, s.lng] : [a.center[0] + (45 - (s.y ?? 50 - i * 4)) * 0.00004, a.center[1] + ((s.x ?? 30 + i * 6) - 38) * 0.000055]);

// 손님 화면에 나오는 가게 = 실제로 연장을 신청한 가게(moon.state.v2 또는 서버 상태의 pledged)뿐. 신청 안 한 가게(사장님 화면이 넣은 내 가게 포함)는 어디에도 안 나옴(사장님 12-19 02:35)
// 오늘 마감 = 신청 시각과 평소 마감 가운데 늦은 쪽(평소 새벽 4시까지 여는 술집이 새벽 2시로 신청해도 새벽 4시). 평소 영업시간 자체는 손님에게 안 보여 줌
function pledgedStore(s, a, i, seatOf) {
  const kind = kindOf(s.kind), close = Number(s.usualClose) || KINDS[kind].close;
  const pos = storePos(s, a, i), until = Math.max(Number(s.until) || close + 1, close);
  return { id: s.id, name: s.name, kind, lat: pos[0], lng: pos[1], until, close: until, status: "open", seat: seatOf(s), area: a.id, areaName: a.short || a.label };
}
// ① 골목의 가게 목록(지도·목록 공용): 골목 약속이 성립(PLEDGE_MIN곳, 모두 최소 연장 시각까지)된 골목의 신청 가게만. 성립 전엔 빈 목록
function storesOf(a) {
  if (!a || !a.pledge?.formed) return [];
  const seatOf = seatOfFn(), out = [];
  a.allStores.forEach((s, i) => { if (pledgeOk(s)) out.push(pledgedStore(s, a, i, seatOf)); });
  return out.sort(storeOrder);
}
// ② 연장영업 가게(당번 약국 방식): 골목 약속 성립과 상관없이, 연장을 신청한 가게를 골목 섞어서 한 곳씩
function openStoresAll() {
  const seatOf = seatOfFn(), out = [];
  for (const a of AREAS) a.allStores.forEach((s, i) => { if (s.pledged) out.push(pledgedStore(s, a, i, seatOf)); });
  return out;
}
const lastH = (s) => s.close ?? s.until ?? 0; // 확실히 여는 마지막 시각
const passAfter = (s) => !AFTER || lastH(s) > AFTER.h;
const passFilter = (s) => passAfter(s) && passKind(s);
const passKind = (s) => FILTER === "all" || (FILTER === "seat" && hasSeat(s)) || (FILTER === "bar" && s.kind === "술집") || (FILTER === "eat" && s.kind !== "술집");
// 만석일 때 같은 골목에서 자리 있는 옆 가게 하나(여유 먼저, 그다음 늦게까지 여는 곳)
function neighborOf(s, pool) {
  return pool.filter((x) => x.area === s.area && x.id !== s.id && hasSeat(x) && openNow(x))
    .sort((x, y) => ((y.seat.level === "여유") - (x.seat.level === "여유")) || ((y.until ?? 0) - (x.until ?? 0)))[0] || null;
}
const neighborHtml = (s, pool) => {
  if (!isFull(s)) return "";
  const n = neighborOf(s, pool);
  return n ? `<span class="g-nb-hint">자리 있는 옆 가게: <span class="nw"><b>${esc(n.name)}</b>(${esc(n.seat.level)})</span></span>` : "";
};

// 골목마다 다른 밤하늘 색(골목 카드·첫 화면 바탕)
const HUES = { POI068: 262, POI025: 218 };
const hueOf = (id) => HUES[id] ?? ([...String(id)].reduce((s, c) => s + c.charCodeAt(0), 0) * 37) % 360;
const lateBusy = (a) => { const v = NIGHT.filter((h) => h >= 23).map((h) => a.hours[h]?.index).filter((x) => x != null); return busy(v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null); };

// ── 맨 위 탭 둘 ──
function setTab(t, { scroll = true } = {}) {
  TAB = t === "open" ? "open" : "event";
  document.querySelectorAll(".g-mode").forEach((b) => { const on = b.dataset.tab === TAB; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; });
  $("#gPaneEvent").hidden = TAB !== "event"; $("#gPaneOpen").hidden = TAB !== "open";
  const u = new URL(location.href); u.searchParams.set("tab", TAB); history.replaceState(null, "", u);
  if (!AREAS.length) return;
  if (TAB === "event") renderEventPane(); else renderOpenPane();
  if (scroll) window.scrollTo({ top: 0 });
}
document.querySelectorAll(".g-mode").forEach((b) => b.onclick = () => setTab(b.dataset.tab));
// 탭 사이 화살표 이동(키보드)
$(".g-modes-in").addEventListener("keydown", (e) => { if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return; e.preventDefault(); setTab(TAB === "event" ? "open" : "event"); document.querySelector(".g-mode.on")?.focus(); });
document.querySelectorAll("[data-go-tab]").forEach((b) => b.onclick = () => setTab(b.dataset.goTab));

// ── ① 행사 골목 ──
function renderEventPane() {
  const formed = eventAreas();
  renderBig(); renderExt();
  $("#gNoFormed").hidden = formed.length > 0;
  $("#gEventBody").hidden = formed.length === 0;
  if (!formed.length) return;
  if (!formed.some((a) => a.id === AREA)) AREA = formed[0].id;
  renderChips(); renderAll(true);
}
function renderChips() {
  const box = $("#gChips");
  box.innerHTML = eventAreas().map((a) => {
    const n = storesOf(a).length, lb = lateBusy(a);
    return `<button type="button" role="radio" class="g-chip" data-id="${esc(a.id)}" aria-checked="false" style="--h:${hueOf(a.id)}">
      <span class="g-chip-top"><i class="g-live" aria-hidden="true"></i><span class="g-chip-tag">${a.pledge.count}곳 약속</span></span>
      <b>${esc(a.short || a.label)}</b>
      <small>${n ? `가게 ${n}곳` : "여는 곳 아직 없음"}${lb.key !== "none" ? `, 자정 뒤 ${lb.label}` : ""}</small>
    </button>`;
  }).join("");
  box.querySelectorAll(".g-chip").forEach((b) => b.onclick = () => setArea(b.dataset.id));
  syncChips();
}
function syncChips() {
  const a = curArea();
  $("#gChips").querySelectorAll(".g-chip").forEach((b) => { const on = b.dataset.id === a.id; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); if (on) b.scrollIntoView?.({ block: "nearest", inline: "nearest" }); });
}
function setArea(id) {
  AREA = id; localStorage.setItem(LS_AREA, id); AFTER = null;
  syncChips(); renderAll(true);
}

// 고른 골목 한 줄 요약(골목 칩 바로 밑, 위에 붙어 다님) + 접힌 '오늘 밤 골목 붐빔' 띠
// 늦게까지 여는 마지막 시각(연장 확정 가게 가운데)과 확정 가게 수
function latestOf(list) {
  const open = list.filter((s) => s.status === "open");
  return { latest: open.reduce((m, s) => Math.max(m, s.until ?? 0), 0), openCount: open.length };
}
// 연장 시각 글자: "5곳 모두 밤 11시까지 · 일부 새벽 2시까지"
function untilText(a, list) {
  const { latest, openCount } = latestOf(list);
  if (!latest) return "늦게 여는 곳 아직 없음";
  const base = minUntil();
  return `<span class="nw">${openCount}곳 모두 <b>${esc(untilLabel(base))}</b>까지</span>${latest > base ? ` · <span class="nw">일부 <b>${esc(untilLabel(latest))}</b>까지</span>` : ""}`;
}
// "성수카페거리 · 5곳 모두 밤 11시까지 · 일부 새벽 2시까지 / 여는 곳 N · 자리 있는 곳 N · 지금 22:59" + 친구에게 보내기(작은 단추)
function renderSummary() {
  const a = curArea(), list = storesOf(a);
  const openN = list.filter(openNow).length, seatN = list.filter((s) => openNow(s) && hasSeat(s)).length;
  $("#gHero").innerHTML = `<div class="g-sum-in">
      <div class="g-sum-row">
        <span class="g-sum-alley">${esc(a.short || a.label)}</span>
        <span class="g-sum-until">${untilText(a, list)}</span>
      </div>
      <div class="g-sum-row">
        <span>여는 곳 <b>${openN}</b></span>
        <span class="g-sum-seat">자리 있는 곳 <b>${seatN}</b></span>
        <span class="g-sum-time">지금 <b>${nowHHMM()}</b></span>
      </div>
    </div>
    <button type="button" class="g-share" id="gShare" aria-label="친구에게 이 골목 보내기" title="친구에게 보내기"><span aria-hidden="true">↗</span></button>`;
  $("#gShare").onclick = () => shareAlley(a);
}
function renderHero() {
  const a = curArea(), list = storesOf(a);
  document.documentElement.style.setProperty("--h", hueOf(a.id));
  renderSummary();
  // 시간 띠(접힌 칸 안): 18시~새벽 2시, 막대 높이 = 붐비는 정도, 금색 = 붐빔, 지금 표시
  const hs = a.hours, now = nowNightH(), vals = NIGHT.map((h) => hs[h]?.index).filter((v) => v != null);
  const top = Math.max(150, ...vals);
  const nowH = NIGHT.includes(now) ? now : null;
  const { latest } = latestOf(list);
  $("#gNight").innerHTML = vals.length ? `
    <div class="g-night-head"><span>${esc(a.short || a.label)} 시간별 붐빔</span><span class="g-night-key"><i class="high"></i>붐빔 <i class="mid"></i>보통 <i class="low"></i>한산</span></div>
    <div class="g-night-bars" role="img" aria-label="${esc(a.label)} 시간별 붐빔: ${NIGHT.map((h) => `${untilLabel(h)} ${busy(hs[h]?.index).label}`).join(", ")}">
      ${NIGHT.map((h) => { const v = hs[h]?.index, b = busy(v); return `<div class="g-nb${h === nowH ? " now" : ""}${latest && h <= latest && h >= 23 ? " open" : ""}">
        <i class="${b.key}" style="height:${v == null ? 6 : Math.max(10, v / top * 100)}%"></i><span>${h === nowH ? "지금" : shortH(h)}</span></div>`; }).join("")}
    </div>` : `<p class="g-night-empty">이 골목 시간별 붐빔 정보가 아직 없어요.<br>가게 목록과 남은 자리는 아래에서 볼 수 있어요.</p>`;
}

// 친구에게 보내기: 지금 골목 주소(?tab=event&area=) — 휴대폰 공유 창이 있으면 먼저, 없으면 복사. 추적 값 없음
let TOAST_T = null;
function toast(msg) { const t = $("#gToast"); t.textContent = msg; t.classList.add("on"); clearTimeout(TOAST_T); TOAST_T = setTimeout(() => t.classList.remove("on"), 2600); }
async function shareAlley(a) {
  const u = new URL(location.href); u.search = ""; u.hash = ""; u.searchParams.set("tab", "event"); u.searchParams.set("area", a.id);
  const url = u.toString(), title = `달빛예보 — 오늘 밤 ${a.label}`;
  if (navigator.share) { try { await navigator.share({ title, url }); return; } catch (e) { if (e?.name === "AbortError") return; } }
  try { await navigator.clipboard.writeText(url); }
  catch { const ta = Object.assign(document.createElement("textarea"), { value: url }); document.body.append(ta); ta.select(); try { document.execCommand("copy"); } catch {} ta.remove(); }
  toast("링크를 복사했어요 — 카톡에 붙여 넣어요");
}

// ── 지도: 네이버 → (인증 실패면) OpenStreetMap. 탭마다 지도 한 장(event: #gMap, open: #gMap2) ──
let NO_NAVER = false;
const MAPS = {
  event: { id: "gMap", box: "#gMapBox", map: null, started: false, openers: {}, center: () => curArea()?.center || [37.5446, 127.0557] },
  open: { id: "gMap2", box: "#gMapBox2", map: null, started: false, openers: {}, center: () => (OPEN_ALL[0] ? [OPEN_ALL[0].lat, OPEN_ALL[0].lng] : AREAS[0]?.center || [37.5446, 127.0557]) },
};
const loadScript = (src) => new Promise((ok, bad) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = bad; document.head.append(s); });
const pinHtml = (cls, label) => `<div class="g-pinwrap"><div class="g-pin ${cls}"></div>${label ? `<span class="g-pin-label">${label}</span>` : ""}</div>`;
// 네이버에 등록 안 된 주소면 인증 실패 → 네이버 지도 칸은 숨기기만 하고(지우면 네이버 코드가 오류) 옆에 새 칸을 만들어 OpenStreetMap
window.navermap_authFailure = () => { NO_NAVER = true; for (const k of Object.keys(MAPS)) if (MAPS[k].started) rebuildMap(k); };
function rebuildMap(key) {
  const sl = MAPS[key], old = document.getElementById(sl.id); if (!old) return;
  sl.map = null; sl.openers = {};
  old.style.visibility = "hidden"; old.removeAttribute("id");
  const fresh = document.createElement("div"); fresh.id = sl.id; fresh.className = "g-map"; fresh.setAttribute("role", "region"); fresh.setAttribute("aria-label", old.getAttribute("aria-label") || "가게 지도");
  old.after(fresh);
  makeMap(fresh, sl.center(), key).then((m) => { sl.map = m; drawMap(key); }).catch((e) => mapFail(key, e));
}
async function makeMap(el, center, key) {
  const sl = MAPS[key];
  if (NAVER_MAP_CLIENT_ID && !NO_NAVER) {
    try {
      if (!window.naver?.maps) await loadScript(`https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(NAVER_MAP_CLIENT_ID)}`);
      if (NO_NAVER) throw new Error("naver");
      const N = window.naver.maps, m = new N.Map(el, { center: new N.LatLng(...center), zoom: 17, zoomControl: true, zoomControlOptions: { position: N.Position.TOP_RIGHT, style: N.ZoomControlStyle.SMALL } });
      const iw = new N.InfoWindow({ content: "", borderWidth: 0, backgroundColor: "transparent", disableAnchor: true, pixelOffset: new N.Point(0, -14) });
      let items = [];
      return { name: "네이버 지도",
        resize() { if (typeof m.autoResize === "function") m.autoResize(); },
        clear() { iw.close(); items.forEach((x) => x.setMap(null)); items = []; },
        center(c, z) { m.panTo(new N.LatLng(...c)); if (z) m.setZoom(z); },
        fit(pts) { if (pts.length < 2) return; const bd = new N.LatLngBounds(new N.LatLng(...pts[0]), new N.LatLng(...pts[0])); pts.forEach((p) => bd.extend(new N.LatLng(...p))); m.fitBounds(bd, { top: 60, right: 90, bottom: 40, left: 40 }); if (m.getZoom() > 18) m.setZoom(18); },
        pin(lat, lng, cls, label, info, id) {
          const mk = new N.Marker({ map: m, position: new N.LatLng(lat, lng), icon: { content: pinHtml(cls, label), anchor: new N.Point(9, 9) } });
          const open = () => { iw.setContent(`<div class="g-iw">${info}</div>`); iw.open(m, mk); };
          if (info) N.Event.addListener(mk, "click", open);
          items.push(mk); sl.openers[id] = open;
        } };
    } catch { NO_NAVER = true; }
  }
  if (!window.L) throw new Error("지도를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 새로고침해 주세요.");
  const L = window.L, m = L.map(el, { scrollWheelZoom: false, zoomControl: true }).setView(center, 17);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 기여자' }).addTo(m);
  const layer = L.layerGroup().addTo(m);
  return { name: "OpenStreetMap",
    resize() { m.invalidateSize(); },
    clear() { layer.clearLayers(); },
    center(c, z) { m.setView(c, z || m.getZoom()); },
    fit(pts) { if (pts.length < 2) return; m.fitBounds(pts, { paddingTopLeft: [40, 60], paddingBottomRight: [110, 40], maxZoom: 18 }); },
    pin(lat, lng, cls, label, info, id) {
      const mk = L.marker([lat, lng], { icon: L.divIcon({ className: "", html: pinHtml(cls, label), iconSize: [0, 0], iconAnchor: [9, 9] }) }).addTo(layer);
      if (info) mk.bindPopup(`<div class="g-iw">${info}</div>`, { closeButton: false });
      sl.openers[id] = () => mk.openPopup();
    } };
}
const mapFail = (key, e) => { const el = document.getElementById(MAPS[key].id); if (el) el.innerHTML = `<div class="g-nomap">${esc(e?.message || "지도를 불러오지 못했어요")}</div>`; };
// 탭이 처음 보일 때 그 탭의 지도를 만든다(한 번만)
function ensureMap(key) {
  const sl = MAPS[key];
  if (sl.map) { sl.map.resize?.(); drawMap(key); return; }
  if (sl.started) return;
  sl.started = true;
  makeMap(document.getElementById(sl.id), sl.center(), key).then((m) => { sl.map = m; drawMap(key); if (NO_NAVER && m.name === "네이버 지도") rebuildMap(key); }).catch((e) => mapFail(key, e));
}
// 지도 칸 크기가 바뀌면(화면 돌림·넓이 바뀜·크게 보기) 지도도 다시 맞춤
for (const k of Object.keys(MAPS)) new ResizeObserver(() => MAPS[k].map?.resize?.()).observe($(MAPS[k].box));
// 지도에 올릴 가게(탭마다 다름)
const mapStores = (key) => (key === "event" ? storesOf(curArea()).filter(passFilter) : openList().filter(openNow));
function drawMap(key) {
  const sl = MAPS[key]; if (!sl.map) return;
  sl.map.clear(); sl.openers = {};
  const list = mapStores(key);
  for (const s of list) {
    if (s.lat == null || s.lng == null) continue;
    const sk = s.seat ? (SEAT[s.seat.level]?.key || "") : "";
    sl.map.pin(s.lat, s.lng, `${s.status === "open" ? "" : "dim"} s-${sk}`, `${esc(s.name)}${s.status !== "usual" ? ` ~${untilLabel(s.until)}` : ""}`, infoHtml(s), s.id);
  }
  const pts = list.filter((s) => s.lat != null && s.lng != null).map((s) => [s.lat, s.lng]);
  if (pts.length > 1) sl.map.fit(pts); else sl.map.center(pts[0] || sl.center(), 17);
}
const drawPins = () => drawMap("event");
const fitArea = () => drawMap("event");
function focusStore(key, id, scroll = true) {
  const sl = MAPS[key], s = mapStores(key).find((x) => x.id === id) || (key === "event" ? storesOf(curArea()) : openList()).find((x) => x.id === id);
  if (!s || !sl.map) return;
  sl.map.center([s.lat, s.lng], 18); sl.openers[s.id]?.();
  if (scroll && matchMedia("(max-width: 1019px)").matches) $(key === "event" ? "#g-map" : "#g-map2").scrollIntoView({ behavior: "smooth", block: "center" });
}
// 지도 크게 보기 / 작게 보기: 칸 높이를 바꾼 뒤 지도에 알리고(resize) 가게가 다 보이게 다시 맞춤
function mapSizeBtn(btnSel, key) {
  const btn = $(btnSel), box = $(MAPS[key].box), sec = key === "event" ? "#g-map" : "#g-map2";
  btn.onclick = () => {
    const big = !box.classList.contains("big");
    box.classList.toggle("big", big); btn.setAttribute("aria-expanded", String(big)); btn.textContent = big ? "지도 작게 보기" : "지도 크게 보기";
    setTimeout(() => { MAPS[key].map?.resize?.(); drawMap(key); }, 80);
    if (big) $(sec).scrollIntoView({ behavior: "smooth", block: "start" });
  };
}
mapSizeBtn("#gMapSize", "event"); mapSizeBtn("#gMapSize2", "open");

const seatBadge = (s, cls = "") => {
  if (!s.seat) return `<span class="g-seat none ${cls}">자리 정보 없음</span>`;
  const k = SEAT[s.seat.level] || { key: "none", dot: "⚪", word: s.seat.level };
  const old = s.seat.at && Date.now() - new Date(s.seat.at).getTime() > 30 * 60e3;
  const when = s.seat.at ? `${agoText(s.seat.at)}${old ? ", 오래됨" : " 갱신"}` : "";
  return `<span class="g-seat ${k.key}${old ? " old" : ""} ${cls}" title="${s.seat.at ? esc(hhmm(s.seat.at)) + " 갱신" : ""}"><i aria-hidden="true"></i><b>${esc(k.word)}</b>${when ? `<small>${esc(when)}</small>` : ""}</span>`;
};
// 가게 상태 글: 손님에겐 '오늘 밤 연장 영업'만(평소 몇 시 마감 같은 평소 영업시간은 안 보여 줌)
const statusWord = () => "오늘 밤 연장 영업";
const infoHtml = (s) => `<b>${esc(s.name)}</b><span>${esc(s.kind)}, 오늘 밤 ${esc(untilLabel(s.until))}까지</span>${seatBadge(s)}`;
const kindIco = (k) => (k === "술집" ? "🍷" : k === "카페" ? "☕" : "🍜");
const kindCls = (k) => (k === "술집" ? "bar" : k === "카페" ? "cafe" : "eat");
const naverLink = (s) => `<a class="g-naver" href="https://map.naver.com/p/search/${encodeURIComponent(s.name)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(s.name)} 네이버 지도에서 길찾기(새 창)">길찾기 ↗</a>`;
// 가게 카드 한 장(①·② 공용). alley=true 면 골목 이름을 같이, pool = 옆집 안내에 쓸 같은 골목 가게들
function storeCard(s, { pool = [], alley = false, after = null, checked = false } = {}) {
  // ②: 자리 상태를 마지막으로 확인한 시각
  const chk = checked ? `<span class="g-store-chk">${s.seat?.at ? `마지막 확인 ${esc(hhmm(s.seat.at))}` : "확인 시각 없음"}</span>` : "";
  const word = `<span class="nw">${esc(statusWord(s))}</span>`;
  // 골목 이름은 따로 한 줄(구절 중간에서 줄이 안 끊기게)
  return `<li class="g-sli"><button type="button" class="g-store ${s.status}${openNow(s) ? "" : " closed"}" data-id="${esc(s.id)}">
      <span class="g-k ${kindCls(s.kind)}" aria-hidden="true">${kindIco(s.kind)}</span>
      <span class="g-store-main">
        ${alley ? `<span class="g-store-alley">${esc(s.areaName)}</span>` : ""}
        <b class="g-store-name">${esc(s.name)}</b>
        <span class="g-store-meta"><span class="nw">${esc(s.kind)},</span> ${word}</span>
        ${seatBadge(s)}${chk}
        ${neighborHtml(s, pool)}
        ${after ? `<span class="g-store-after">행사 끝나고 <b>+${esc(durText(lastH(s) - after.h))}</b> 더 열어요</span>` : ""}
      </span>
      <span class="g-store-until"><strong>${esc(untilLabel(s.until))}</strong><small>${openNow(s) ? "까지" : "영업 끝"}</small></span>
    </button>${naverLink(s)}</li>`;
}

function renderList() {
  const a = curArea(), all = storesOf(a), list = all.filter(passFilter);
  // 설명 글은 문장 단위로 줄을 바꿈(낱말 중간 줄바꿈 없게)
  $("#gStoresSub").innerHTML = all.length ? "자리 있는 곳부터, 늦게까지 여는 순서예요." : esc(a.label);
  const afterN = AFTER ? all.filter(passAfter).length : 0;
  $("#gAfterChip").innerHTML = AFTER ? `<div class="g-afterchip" role="status">
      <span><span aria-hidden="true">🎫</span> <b>${esc(AFTER.name)}</b> 끝난 뒤(${esc(hLabel(AFTER.h))}~) <span class="g-afterchip-n">여는 곳 <b class="n">${afterN}</b></span>${AFTER.assumed ? ` <small>(끝 시각 미정, 22시로 봄)</small>` : ""}</span>
      <button type="button" class="g-afterchip-x" data-clear-after aria-label="행사 끝난 뒤 거르기 풀기">✕</button>
    </div>` : "";
  $("#gAfterChip").querySelector("[data-clear-after]")?.addEventListener("click", clearAfter);
  $("#gList").innerHTML = list.map((s) => storeCard(s, { pool: all, after: AFTER })).join("")
    || `<li class="g-empty">${AFTER && !afterN ? `이 행사 끝난 뒤 여는 가게가 아직 없어요. <button type="button" class="g-link" data-clear-after2>모든 가게 보기</button>` : all.length ? `조건에 맞는 가게가 없어요. <button type="button" class="g-link" data-reset>전체 보기</button>` : "아직 오늘 밤 늦게까지 여는 곳이 없어요.<br>위에서 다른 골목을 골라 보세요."}</li>`;
  $("#gList").querySelectorAll(".g-store").forEach((b) => b.onclick = () => focusStore("event", b.dataset.id));
  $("#gList").querySelector("[data-reset]")?.addEventListener("click", () => setFilter("all"));
  $("#gList").querySelector("[data-clear-after2]")?.addEventListener("click", clearAfter);
}
function applyAfter(key) {
  const ev = EV_REG.get(key); if (!ev) return;
  AFTER = ev;
  if (FILTER !== "all") { FILTER = "all"; $("#gFilters").querySelectorAll("button").forEach((x) => { const on = x.dataset.f === "all"; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); }); }
  syncAfterChips(); renderList(); drawPins();
  $("#g-stores").scrollIntoView({ behavior: "smooth", block: "start" });
}
function clearAfter() { AFTER = null; syncAfterChips(); renderList(); drawPins(); }
// 행사 하나는 골목 2~3개와 엮임(사장님 12-19): 실측 골목(성수 두 곳)은 한 묶음 — 어느 골목을 골라도 성수 행사가 다 보임
const groupIds = (a) => (AREAS.some((x) => x.id === a.id) ? AREAS.map((x) => x.id) : [a.id]);
// 오늘 밤 이 골목(묶음) 행사(늦게 끝나는 순) + 끝 시각(모르면 22시로 봄)
function tonightEvents(a) {
  const d = tonight(), ids = groupIds(a);
  return EVT.filter((e) => ids.includes(e.area) && e.start <= d && d <= e.end && !(e.closed || []).includes(d))
    .map((e) => { const h = endH(e); const key = `ev:${e.id || e.name}`; const r = { key, name: e.name, h: h ?? 22, assumed: h == null, e }; EV_REG.set(key, r); return r; })
    .sort((x, y) => y.h - x.h);
}
const afterCount = (a, h) => storesOf(a).filter((s) => lastH(s) > h).length;
const evIcoOf = (r) => (r.e ? EV_ICON[evKind(r.e.kind)] || "📍" : "📍");
// 행사 고르기: 골목 바로 밑, 가로로 넘기는 칩. 첫 칩 '전체(행사 안 봄)' → 행사 거르기 풀기
function renderAfterSec() {
  const a = curArea(), evs = tonightEvents(a), box = $("#gAfterList");
  $("#gAfterSec").hidden = false;
  if (!evs.length) { box.innerHTML = `<li class="g-empty g-after-empty">오늘 밤 이 골목 근처에 끝나는 행사가 없어요.<br>아래 가게 목록은 그대로 볼 수 있어요.</li>`; return; }
  box.innerHTML = `<li><button type="button" class="g-evchip all" data-after-all aria-pressed="false">
      <span class="g-evchip-top"><span class="g-evchip-ico" aria-hidden="true">🌙</span><span class="g-evchip-end">행사 안 봄</span></span>
      <b class="g-evchip-name">전체</b>
      <span class="g-evchip-n">모든 가게 보기</span>
    </button></li>` + evs.map((r) => {
    const n = afterCount(a, r.h);
    return `<li><button type="button" class="g-evchip${n ? "" : " zero"}" data-after-key="${esc(r.key)}" aria-pressed="false">
      <span class="g-evchip-top"><span class="g-evchip-ico" aria-hidden="true">${evIcoOf(r)}</span><span class="g-evchip-end"><strong>${esc(hLabel(r.h))}</strong> ${r.assumed ? "끝(미정)" : "끝"}</span></span>
      <b class="g-evchip-name">${esc(r.name)}</b>
      <span class="g-evchip-n">${n ? `끝나고 여는 곳 <b>${n}</b>` : "끝나고 여는 곳 없음"}</span>
    </button></li>`;
  }).join("");
  box.querySelectorAll("[data-after-key]").forEach((b) => b.onclick = () => applyAfter(b.dataset.afterKey));
  box.querySelector("[data-after-all]").onclick = clearAfter;
  syncAfterChips();
}
function syncAfterChips() {
  $("#gAfterList").querySelectorAll("button").forEach((b) => {
    const on = AFTER ? b.dataset.afterKey === AFTER.key : b.hasAttribute("data-after-all");
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
  });
}
function renderStores() { renderList(); ensureMap("event"); }

// ── 오늘 밤 행사(한 줄씩) ──
const evKind = (k) => (/공연|뮤지컬|콘서트|연극/.test(k || "") ? "공연" : k || "행사");
const EV_ICON = { 팝업: "🛍️", 전시: "🖼️", 축제: "🎆", 공연: "🎭", 스포츠: "🏅", 클래스: "✍️", 마켓: "🧺" };
const endH = (e) => { const m = String(e.endTime || "").match(/(\d{1,2}):(\d{2})/); if (!m) return null; const h = Number(m[1]) + Number(m[2]) / 60; return h < 6 ? h + 24 : h; };
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// 행사 줄 오른쪽: '끝나고 여는 곳 N' 단추(행사 고르기와 같은 거르기)
const evAfterBtn = (a, r) => {
  if (!r) return "";
  const n = afterCount(a, r.h);
  return `<button type="button" class="g-ev-after${n ? "" : " zero"}" data-after-key="${esc(r.key)}" aria-label="${esc(r.name)} 끝나고 여는 곳 ${n}곳 보기"><small>끝나고 여는 곳</small><b>${n}</b></button>`;
};
// 오늘 밤 끝나는 행사: 한 줄씩(아이콘·이름·끝 시각·단추), 장소·안내는 '자세히'를 펼치면
function renderEvents() {
  const a = curArea(), d = tonight();
  const on = tonightEvents(a);
  const ids = groupIds(a), soon = EVT.filter((e) => ids.includes(e.area) && e.start > d && e.start <= addDays(d, 7));
  const ico = (e) => EV_ICON[evKind(e.kind)] || "📍";
  const art = (e) => e.img
    ? `<img class="g-ev-img" src="${esc(e.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'g-ev-art',textContent:'${ico(e)}'}))">`
    : `<span class="g-ev-art" aria-hidden="true">${ico(e)}</span>`;
  // 행사 한 줄. e = events.json 행사, r = 거르기 열쇠(곧 열릴 행사는 없음)
  const row = (e, r, { upcoming = false, kind = evKind(e.kind) } = {}) => {
    const more = [
      e.place ? `<span class="g-ev-place">장소: ${esc(e.place)}</span>` : "",
      e.period ? `<span>기간: ${esc(e.period)}</span>` : "",
      e.time ? `<span>시간: ${esc(e.time)}</span>` : "",
      e.fee ? `<span>요금: ${esc(e.fee)}</span>` : "",
      e.sub ? `<span>${esc(e.sub)}</span>` : "",
      r?.assumed && !upcoming ? `<span>끝 시각이 안 나와 있어 22시로 봐요</span>` : "",
      e.url ? `<a class="g-ev-link" href="${esc(e.url)}" target="_blank" rel="noopener">행사 안내 열기 ↗</a>` : "",
    ].filter(Boolean);
    return `<li class="g-evrow">
      <div class="g-evrow-main">
        ${art(e)}
        <div class="g-evrow-b">
          <span class="g-ev-kind">${esc(kind)}</span>
          <b>${esc(e.name)}</b>
          ${upcoming ? `<span class="g-ev-time">${Number(e.start.slice(5, 7))}월 ${Number(e.start.slice(8, 10))}일부터</span>` : r ? `<span class="g-ev-end"><strong>${esc(hLabel(r.h))}</strong> ${r.assumed ? "끝(미정)" : "끝"}</span>` : ""}
        </div>
        ${upcoming ? "" : evAfterBtn(a, r)}
      </div>
      ${more.length ? `<details class="g-evrow-more"><summary>자세히</summary><div class="g-evrow-detail">${more.join("")}</div></details>` : ""}
    </li>`;
  };
  let html = on.length
    ? `<ul class="g-evrows">${on.slice(0, 4).map((r) => row(r.e, r)).join("")}</ul>${on.length > 4 ? `<details class="g-evmore"><summary>행사 ${on.length - 4}개 더 보기</summary><ul class="g-evrows">${on.slice(4).map((r) => row(r.e, r)).join("")}</ul></details>` : ""}`
    : `<p class="g-empty">오늘 밤 이 골목에서 열리는 행사 정보가 아직 없어요.</p>`;
  if (soon.length) html += `<h3 class="g-h3">이번 주 곧 열려요</h3><ul class="g-evrows">${soon.map((e) => row(e, null, { upcoming: true })).join("")}</ul>`;
  $("#gEvents").innerHTML = html;
  $("#gEvents").querySelectorAll("[data-after-key]").forEach((x) => x.onclick = () => applyAfter(x.dataset.afterKey));
}

// ── 행사 공동 홍보(사장님이 올린 소식이 있을 때만, 가격·할인 글 없이 노출만) ──
const PROMO_BAD = /할인|쿠폰|상품권|영수증|협찬|무료|공짜|세일|특가|원\s*(빼|깎|할인)|%|퍼센트|1\s*\+\s*1|서비스로/;
// 문장 단위로 나눠 가격·할인 문장만 뺌(의미 단위 줄바꿈 유지)
const cleanPromo = (t) => String(t || "").split(/\n|(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => x && !PROMO_BAD.test(x)).join("\n");
const brText = (s) => esc(s).replace(/\n/g, "<br>");
function renderPromo(boxSel, areaId, key) {
  const box = $(boxSel); if (!box) return;
  const items = loadAds(areaId).map((v) => {
    const title = cleanPromo(v.title) || `${v.storeName || "가게"} 소식`;
    const a = areaById(v.area), st = a?.allStores.find((s) => s.id === v.storeId);
    return { id: v.id, storeId: v.storeId, title, desc: cleanPromo(v.desc), who: [st?.name || v.storeName || "", a?.short || a?.label || ""].filter(Boolean).join(" · "), until: v.until != null && v.until !== "" ? toNightH(v.until) : null };
  });
  box.innerHTML = items.length ? `<section class="g-sec g-promosec" aria-labelledby="${boxSel.slice(1)}H">
      <div class="g-sec-head"><h2 class="g-h2" id="${boxSel.slice(1)}H">행사 공동 홍보</h2><p class="g-sec-sub">행사와 함께 늦게까지 여는 가게 소식이에요.</p></div>
      <div class="g-promos">${items.map((x) => `<button type="button" class="g-promo" data-store="${esc(x.storeId || "")}">
          <span class="g-promo-tag">행사 공동 홍보</span>
          <b>${esc(x.title)} <span class="g-ex-badge">(예시)</span></b>
          ${x.desc ? `<span class="g-promo-desc">${brText(x.desc)}</span>` : ""}
          <span class="g-promo-foot">${esc(x.who)}${x.until ? `${x.who ? " · " : ""}${esc(untilLabel(x.until))}까지` : ""}</span>
        </button>`).join("")}</div>
    </section>` : "";
  box.querySelectorAll("[data-store]").forEach((b) => b.onclick = () => { if (b.dataset.store) focusStore(key, b.dataset.store); });
}

// ── ② 연장영업 가게 찾기 ──
// 골목 순서: 손님 위치를 받았으면 가까운 순, 아니면 기억한 골목(또는 주소의 골목) 먼저
function alleyRank() {
  const ids = AREAS.map((a) => a.id);
  if (GEO) return Object.fromEntries([...AREAS].sort((x, y) => distKm(GEO, x.center) - distKm(GEO, y.center)).map((a, i) => [a.id, i]));
  const first = ids.includes(AREA) ? AREA : null;
  return Object.fromEntries(ids.map((id, i) => [id, id === first ? -1 : i]));
}
// 가까운 골목 → 자리 있는 곳 → 늦게까지 여는 순(영업 끝난 곳은 맨 뒤)
function openList() {
  const rank = alleyRank();
  return OPEN_ALL.filter((s) => OPEN_AREA === "all" || s.area === OPEN_AREA)
    .sort((x, y) => (openNow(y) - openNow(x)) || (rank[x.area] - rank[y.area]) || (hasSeat(y) - hasSeat(x)) || ((y.until ?? 0) - (x.until ?? 0)));
}
// ② 위쪽: 골목째 여는 곳(5곳 약속이 성립된 골목 전부, 행사 없어도) — 가게 수·자리 있는 곳·몇 시까지·지도 보기
function renderOpenAlleys(rank) {
  const formed = formedAreas().sort((x, y) => rank[x.id] - rank[y.id]), ext = []; // 12-19 05:59 사장님: 예정 골목 카드 뺌
  $("#gOpenAlleysSec").hidden = !formed.length && !ext.length;
  if (!formed.length && !ext.length) return;
  $("#gOpenAlleysSub").innerHTML = formed.length ? "가게 5곳이 함께 늦게까지 여는 골목이에요." : "아직 오늘 밤 골목째 여는 곳은 없어요.<br>아래 골목은 행사 밤에 가게 5곳이 함께 열기로 하면 켜져요.";
  // 예정 골목(확장 골목): 짧은 이름 + 긴 이름 + 기준 행사(why)
  const extCards = ext.map((x) => `<li><div class="g-alleycard ext" style="--h:${hueOf(x.id)}">
        <div class="g-alleycard-top"><span class="g-alleycard-tag">예정</span></div>
        <b class="g-alleycard-name">${esc(x.short)}${x.short !== x.label ? ` <span class="g-alleycard-full">${esc(x.label)}</span>` : ""}</b>
        ${extNow(x)}
        ${extWhy(x)}
      </div></li>`).join("");
  $("#gOpenAlleys").innerHTML = formed.map((a) => {
    const list = storesOf(a), open = list.filter((s) => s.status === "open"), nowN = open.filter(openNow).length, seatN = open.filter((s) => openNow(s) && hasSeat(s)).length;
    return `<li><div class="g-alleycard" style="--h:${hueOf(a.id)}">
        <div class="g-alleycard-top"><span class="g-alleycard-tag"><i class="g-live" aria-hidden="true"></i>${a.pledge.count}곳 약속</span><span class="g-alleycard-until">${untilText(a, list)}</span></div>
        <b class="g-alleycard-name">${esc(a.label)}</b>
        <span class="g-alleycard-meta"><span class="nw">가게 ${open.length}곳</span> · <span class="nw">지금 여는 곳 ${nowN}</span> · <span class="nw">자리 있는 곳 ${seatN}</span></span>
        <div class="g-alleycard-act">
          <button type="button" class="g-alleycard-btn" data-alley-map="${esc(a.id)}">지도 보기</button>
          <button type="button" class="g-alleycard-btn ghost" data-alley-list="${esc(a.id)}">이 골목 가게만</button>
        </div>
      </div></li>`;
  }).join("");
  $("#gOpenExt").innerHTML = extCards;
  $("#gOpenAlleys").querySelectorAll("[data-alley-map]").forEach((b) => b.onclick = () => { OPEN_AREA = b.dataset.alleyMap; renderOpenPane(); $("#g-map2").scrollIntoView({ behavior: "smooth", block: "start" }); });
  $("#gOpenAlleys").querySelectorAll("[data-alley-list]").forEach((b) => b.onclick = () => { OPEN_AREA = b.dataset.alleyList; renderOpenPane(); $("#gOpenChips").scrollIntoView({ behavior: "smooth", block: "start" }); });
}
function renderOpenPane() {
  OPEN_ALL = openStoresAll();
  $("#gWhen2").textContent = `${mdw(tonight())} 밤`;
  const rank = alleyRank();
  renderOpenAlleys(rank);
  const alleys = AREAS.filter((a) => OPEN_ALL.some((s) => s.area === a.id)).sort((x, y) => rank[x.id] - rank[y.id]);
  if (OPEN_AREA !== "all" && !alleys.some((a) => a.id === OPEN_AREA)) OPEN_AREA = "all";
  $("#gOpenChips").innerHTML = [`<button type="button" data-a="all" class="${OPEN_AREA === "all" ? "on" : ""}" aria-pressed="${OPEN_AREA === "all"}">전체</button>`,
    ...alleys.map((a) => `<button type="button" data-a="${esc(a.id)}" class="${OPEN_AREA === a.id ? "on" : ""}" aria-pressed="${OPEN_AREA === a.id}">${esc(a.label)}</button>`)].join("");
  $("#gOpenChips").querySelectorAll("button").forEach((b) => b.onclick = () => { OPEN_AREA = b.dataset.a; renderOpenPane(); });
  const list = openList(), now = list.filter(openNow), done = list.filter((s) => !openNow(s));
  $("#gOpenSum").innerHTML = now.length ? `<span>연장영업 중 <b>${now.length}</b>곳</span><span class="g-sum-seat">자리 있는 곳 <b>${now.filter(hasSeat).length}</b></span><span class="g-sum-time">지금 <b>${nowHHMM()}</b></span>${GEO ? `<span class="g-sum-geo">내 위치 기준</span>` : ""}` : "";
  $("#gOpenList").innerHTML = now.map((s) => storeCard(s, { pool: OPEN_ALL, alley: true, checked: true })).join("")
    || `<li class="g-empty">지금 연장영업 중인 가게가 없어요.${OPEN_AREA !== "all" ? ` <button type="button" class="g-link" data-all-alley>다른 골목도 보기</button>` : "<br>조금 뒤에 다시 열어 보세요."}</li>`;
  $("#gOpenList").querySelectorAll(".g-store").forEach((b) => b.onclick = () => focusStore("open", b.dataset.id));
  $("#gOpenList").querySelector("[data-all-alley]")?.addEventListener("click", () => { OPEN_AREA = "all"; renderOpenPane(); });
  $("#gOpenClosed").innerHTML = done.length ? `<details class="g-closedwrap"><summary>오늘 밤 영업이 끝난 곳 ${done.length}</summary><ul class="g-list">${done.map((s) => storeCard(s, { alley: true })).join("")}</ul></details>` : "";
  ensureMap("open");
  renderPromo("#gPromoOpen", null, "open");
}
// 내 위치에서 가까운 순(단추를 눌렀을 때만 위치를 물음)
$("#gNear").onclick = () => {
  if (!navigator.geolocation) { toast("이 기기에서는 위치를 받을 수 없어요"); return; }
  const btn = $("#gNear"); btn.disabled = true; btn.textContent = "위치 확인 중…";
  navigator.geolocation.getCurrentPosition(
    (p) => { GEO = [p.coords.latitude, p.coords.longitude]; btn.disabled = false; btn.textContent = "📍 가까운 순으로 보는 중"; btn.classList.add("on"); renderOpenPane(); toast("가까운 골목부터 보여 줘요"); },
    () => { btn.disabled = false; btn.textContent = "📍 내 위치에서 가까운 순"; toast("위치를 받지 못했어요. 골목 단추로 골라 보세요"); },
    { timeout: 8000, maximumAge: 60e3 });
};

// ① 한 골목 전체 다시 그리기
function renderAll() {
  if (!AREAS.length) return;
  $("#gWhen").textContent = `${mdw(tonight())} 밤`;
  renderHero(); renderAfterSec(); renderStores(); renderEvents(); renderPromo("#gPromoEvent", curArea().id, "event");
}
function setFilter(f) {
  FILTER = f;
  $("#gFilters").querySelectorAll("button").forEach((x) => { const on = x.dataset.f === f; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
  renderList(); drawPins();
}
$("#gFilters").querySelectorAll("button").forEach((b) => b.onclick = () => setFilter(b.dataset.f));

// 지금 보이는 탭만 다시 그림
const renderCurrent = () => { if (TAB === "event") renderEventPane(); else renderOpenPane(); };
// 사장님 화면(다른 탭)이 남은 자리·연장 약속·소식을 바꾸면 바로
addEventListener("storage", (e) => {
  if (e.key === LS_SEATS || e.key === LS_STATE || e.key === null) { buildAreas(); renderCurrent(); }
  else if (e.key === LS_ADS) { if (TAB === "event" && eventAreas().length) renderPromo("#gPromoEvent", curArea().id, "event"); else if (TAB === "open") renderPromo("#gPromoOpen", null, "open"); }
});

await loadAll();
buildAreas();
if (!AREAS.length) {
  $("#gHero").innerHTML = `<p class="g-loading">자료를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 새로고침해 주세요.</p>`;
  $("#gOpenSum").innerHTML = `<p class="g-loading">자료를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 새로고침해 주세요.</p>`;
  setTab(TAB, { scroll: false });
} else {
  if (URL_AREA && AREAS.some((a) => a.id === URL_AREA)) localStorage.setItem(LS_AREA, URL_AREA);
  setTab(TAB, { scroll: false });
}
// 1분마다 '지금' 시각·여는 곳·'N분 전' 글자만 새로(지도 표시는 그대로)
setInterval(() => { if (!AREAS.length) return; if (TAB === "event") { if (eventAreas().length) { renderSummary(); renderList(); } } else renderOpenPane(); }, 60e3);
if (MODE === "server") setInterval(async () => { const v = await getJson("/api/state"); if (v?.areas) { SV = v; buildAreas(); renderCurrent(); } }, 15000);
