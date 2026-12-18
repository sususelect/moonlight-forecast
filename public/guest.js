// 달빛예보 손님 화면 — "오늘 밤, 어디까지 열려 있지?"
// 사장님 화면(app.js)과 같은 자료를 읽기만 한다(가져다 쓰지 않고 필요한 부분만 옮겨 적음).
//   - 노트북 서버: /api/state(화면 상태) / 인터넷 정적판: /bundle.json + 이 기기 localStorage 'moon.state.v2'
//   - 남은 자리: localStorage 'moon.seats.v1'(사장님 화면이 씀) — 다른 탭에서 바뀌면 storage 이벤트로 바로 반영
//   - 사장님 광고·패키지: localStorage 'moon.ads.v1'(사장님 화면이 씀) — 같은 방식으로 바로 반영
//   - 확장 골목: /alleys.json(없으면 성수 두 골목만), 행사: /events.json

const NAVER_MAP_CLIENT_ID = "wvnbyf37za"; // app.js 와 같은 네이버 클라우드 Maps Client ID(ncpKeyId)
const NIGHT = [18, 19, 20, 21, 22, 23, 24, 25, 26];
const PLEDGE_MIN = 5;
const KINDS = { 식당: { maxUntil: 23, close: 21 }, 카페: { maxUntil: 23, close: 21 }, 술집: { maxUntil: 27, close: 24 } };
const CENTER_FALLBACK = { POI068: [37.5432, 127.0559], POI025: [37.5474, 127.0473] };
const LS_STATE = "moon.state.v2", LS_SEATS = "moon.seats.v1", LS_AREA = "moon.guest.area";
// 사장님 화면이 쓰는 광고·패키지: { "<adId>": { type:"광고"|"패키지", storeId, storeName, area, title, desc, price, until, max, period:"tonight"|"week", at } }
const LS_ADS = "moon.ads.v1";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DOW = "일월화수목금토";
const mdw = (s) => `${Number(s.slice(5, 7))}월 ${Number(s.slice(8, 10))}일 ${DOW[new Date(s + "T12:00:00").getDay()]}요일`;
const getJson = async (u) => { try { const r = await fetch(u, { cache: "no-store" }); return r.ok && (r.headers.get("content-type") || "").includes("json") ? await r.json() : null; } catch { return null; } };
const kindOf = (k) => { const s = String(k || ""); if (KINDS[s]) return s; if (/주점|술|바|호프|포차|이자카야|펍|와인/.test(s)) return "술집"; if (/카페|디저트|커피|베이커리/.test(s)) return "카페"; return "식당"; };
const busy = (v) => (v == null ? { key: "none", label: "자료 없음" } : v >= 115 ? { key: "high", label: "붐빔" } : v >= 85 ? { key: "mid", label: "보통" } : { key: "low", label: "한산" });
const shortH = (h) => (h === 24 ? "0시" : h > 24 ? `${h - 24}시` : `${h}시`);
// 마감 시각 글자: 23 → 밤 11시, 24 → 자정, 26 → 새벽 2시
const untilLabel = (h) => (h == null ? "" : h === 24 ? "자정" : h > 24 ? `새벽 ${h - 24}시` : h >= 18 ? `밤 ${h - 12}시` : `${h}시`);
// alleys.json 의 until 이 "02:00" 같은 글자여도 밤 시각(26)으로
const toNightH = (u) => { if (u == null || u === "") return null; if (typeof u === "number") return u; const m = String(u).match(/(\d{1,2})(?::(\d{2}))?/); if (!m) return null; const h = Number(m[1]); return h < 12 ? h + 24 : h; };
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const nowNightH = () => { const h = new Date().getHours(); return h < 6 ? h + 24 : h; };
// 지금 시각(밤 시각, 분 포함): 새벽 1시 30분 → 25.5
const nowNightF = () => nowNightH() + new Date().getMinutes() / 60;
const nowHHMM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
// 남은 자리 갱신이 얼마나 지났는지: 방금 / 12분 전 / 2시간 전 / 12/17 23:10
const agoText = (iso) => {
  const t = new Date(iso).getTime(); if (Number.isNaN(t)) return "";
  const m = Math.floor((Date.now() - t) / 60e3);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}시간 전`;
  const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${hhmm(iso)}`;
};
// 밤 기준 날짜(새벽 6시 전은 전날 밤): 광고 '오늘 밤만' 판단용
const nightDate = (t) => { const d = new Date(t - 6 * 3600e3); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const won = (n) => `${Number(n).toLocaleString("ko-KR")}원`;

// ── 자료 ──
let MODE = "static", B = null, SV = null; // SV = 노트북 서버 화면 상태
let ALLEYS = null, EVT = [];
let AREAS = [];
const STAR = "POI076";
// 주소 ?area=POI076 이 있으면 그 골목이 먼저(사장님 화면 링크), 없으면 이 기기에 기억한 골목
const URL_AREA = new URLSearchParams(location.search).get("area");
let AREA = URL_AREA || localStorage.getItem(LS_AREA) || null;
let FILTER = "all";
// '행사 끝나고 갈 곳' 거르기: { key, name, h(끝 시각, 밤 시각), assumed(끝 시각 몰라 22시로 봄) } 또는 null
let AFTER = null;
const EV_REG = new Map(); // 행사 열쇠 → { key, name, h, assumed }

async function loadAll() {
  // 인터넷 정적판이면 bundle.json 이 있음 → 없을 때만 노트북 서버(/api/state)로
  B = await getJson("/bundle.json");
  if (!B) { SV = await getJson("/api/state"); if (SV?.areas) MODE = "server"; else SV = null; }
  const [al, ev] = await Promise.all([getJson("/alleys.json"), getJson("/events.json")]);
  ALLEYS = al && Array.isArray(al.alleys) ? al : null;
  EVT = ev?.events || [];
}
const tonight = () => (SV?.night || B?.cfg?.night || new Date().toISOString().slice(0, 10));

// 정적판 가게 상태 = app.js loadLocal() 과 같게: 이 기기에 넣은 값, 없으면 예시 가게(seed)
function loadStores() {
  if (MODE === "server") return SV.stores || [];
  const seed = () => structuredClone(B?.seed?.stores || []);
  try { const st = JSON.parse(localStorage.getItem(LS_STATE)); return st?.stores || seed(); } catch { return seed(); }
}
const loadSeats = () => { try { return JSON.parse(localStorage.getItem(LS_SEATS)) || {}; } catch { return {}; } };
// 사장님 광고·패키지 중 이 골목 것, 기간 지난 것은 뺌(오늘 밤만 = 같은 밤, 이번 주 = 7일 안)
function loadAds(areaId, stores) {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(LS_ADS)) || {}; } catch { raw = {}; }
  if (!raw || typeof raw !== "object") return [];
  const now = Date.now(), today = nightDate(now);
  return Object.entries(raw).map(([id, v]) => ({ ...(v && typeof v === "object" ? v : {}), id }))
    .filter((v) => (v.type === "광고" || v.type === "패키지") && (v.title || v.desc))
    .filter((v) => (v.area ? v.area === areaId : stores.some((s) => s.id === v.storeId)))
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
  const sample = MODE === "server" ? SV.sample : B?.forecast?.sample;
  const live = cfgAreas.map((a) => {
    const mine = stores.filter((s) => s.area === a.id);
    const pledged = mine.filter((s) => s.pledged);
    const c = centers[a.id]?.center;
    return {
      id: a.id, label: a.label, short: a.label.replace(/동?카페거리$/, "카페거리"), live: true,
      center: Array.isArray(c) ? c : c ? [c.lat, c.lng] : CENTER_FALLBACK[a.id] || [37.5446, 127.0557],
      hours: liveHours(a.id),
      srcNote: sample ? "예시 값(실제 수집 전)" : "서울시 실시간 도시데이터 인구 예측을 평소 같은 요일과 견줌(100 = 평소), 지난 시간은 실측",
      allStores: mine,
      pledge: { count: pledged.length, formed: pledged.length >= PLEDGE_MIN },
      extra: null,
    };
  });
  const exp = (ALLEYS?.alleys || []).filter((x) => !live.some((l) => l.id === x.id)).map((x) => ({
    id: x.id, label: x.label, short: x.short || x.label, live: false, center: x.center || [37.5446, 127.0557],
    hours: Object.fromEntries(NIGHT.filter((h) => x.hours?.[h]?.index != null).map((h) => [h, { index: x.hours[h].index, src: "예보" }])),
    srcNote: ALLEYS.source ? String(ALLEYS.source).split(" — ")[0] : "확장 시연용 값(E)",
    method: ALLEYS.method || "",
    allStores: [], pledge: null, extra: x,
  }));
  // 용리단길(POI076)은 발표 이야기의 첫 골목(불꽃축제 끝난 밤) → 확장 골목 맨 앞에
  exp.sort((x, y) => (y.id === STAR) - (x.id === STAR));
  AREAS = [...live, ...exp];
}
const curArea = () => AREAS.find((a) => a.id === AREA) || AREAS[0];

const SEAT = { 여유: { key: "g", dot: "🟢", word: "자리 여유" }, 조금: { key: "y", dot: "🟡", word: "자리 조금" }, 만석: { key: "r", dot: "🔴", word: "만석" } };
const hasSeat = (s) => !!(s.seat && (s.seat.level === "여유" || s.seat.level === "조금"));
// 자리 있는 곳 먼저, 그다음 늦게까지 여는 순
const storeOrder = (x, y) => (hasSeat(y) - hasSeat(x)) || ((y.until ?? 0) - (x.until ?? 0));
const openNow = (s) => (s.close ?? s.until ?? 0) > nowNightF();

// 골목의 '오늘 밤 늦게까지 여는 가게' 목록(지도·목록 공용)
function storesOf(a) {
  const seats = loadSeats();
  const seatOf = (id, fallback) => {
    const s = seats[id];
    if (s && s.level) return { level: s.level, at: s.at };
    return fallback ? { level: fallback, at: null } : null;
  };
  if (!a.live) {
    return (a.extra.stores || []).map((s) => {
      const until = toNightH(s.until);
      return { id: s.id, name: s.name, kind: kindOf(s.kind), lat: s.lat, lng: s.lng, until, close: until,
        seat: seatOf(s.id, typeof s.seat === "string" ? s.seat : s.seat?.level), sample: s.sample !== false, status: "open" };
    }).sort(storeOrder);
  }
  const out = [];
  a.allStores.forEach((s, i) => {
    const seat = seatOf(s.id, typeof s.seat === "string" ? s.seat : s.seat?.level); // moon.seats.v1 먼저, 없으면 예시 가게 자체 seat
    if (!s.pledged && !seat) return; // 연장 약속도, 남은 자리 정보도 없는 가게는 손님 화면에 안 냄
    const kind = kindOf(s.kind), close = Number(s.usualClose) || KINDS[kind].close;
    const pos = s.lat && s.lng ? [s.lat, s.lng] : [a.center[0] + (45 - (s.y ?? 50 - i * 4)) * 0.00004, a.center[1] + ((s.x ?? 30 + i * 6) - 38) * 0.000055];
    const status = s.pledged ? (a.pledge.formed ? "open" : "pending") : "usual";
    const until = s.pledged ? Number(s.until) || close + 1 : close;
    out.push({ id: s.id, name: s.name, kind, lat: pos[0], lng: pos[1], sample: !!s.sample,
      until, close: status === "open" ? until : close, // close = 확실히 여는 마지막 시각(연장 예정은 평소 마감)
      status, seat });
  });
  return out.sort(storeOrder);
}
const lastH = (s) => s.close ?? s.until ?? 0; // 확실히 여는 마지막 시각
const passAfter = (s) => !AFTER || lastH(s) > AFTER.h;
const passFilter = (s) => passAfter(s) && passKind(s);
const passKind = (s) => FILTER === "all" || (FILTER === "seat" && hasSeat(s)) || (FILTER === "bar" && s.kind === "술집") || (FILTER === "eat" && s.kind !== "술집");

// 골목마다 다른 밤하늘 색(골목 카드·첫 화면 바탕)
const HUES = { POI068: 262, POI025: 218, POI076: 330, POI007: 288, POI073: 196, POI116: 24, POI067: 160, POI004: 350, POI059: 240, POI071: 300 };
const hueOf = (id) => HUES[id] ?? ([...String(id)].reduce((s, c) => s + c.charCodeAt(0), 0) * 37) % 360;
const lateBusy = (a) => { const v = NIGHT.filter((h) => h >= 23).map((h) => a.hours[h]?.index).filter((x) => x != null); return busy(v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null); };

// ── 골목 고르기 ──
function renderChips() {
  const box = $("#gChips");
  box.innerHTML = AREAS.map((a) => {
    const n = storesOf(a).length, lb = lateBusy(a);
    return `<button type="button" role="radio" class="g-chip${a.id === STAR ? " star" : ""}" data-id="${esc(a.id)}" aria-checked="false" style="--h:${hueOf(a.id)}">
      <span class="g-chip-top">${a.id === STAR ? `<span aria-hidden="true">🎆</span>` : a.live ? `<i class="g-live" aria-hidden="true"></i>` : ""}<span class="g-chip-tag">${a.id === STAR ? "불꽃 뒤 2차" : a.live ? "실시간" : "시연(E)"}</span></span>
      <b>${esc(a.short || a.label)}</b>
      <small>${n ? `가게 ${n}곳` : "가게 정보 없음"}${lb.key !== "none" ? `, 자정 뒤 ${lb.label}` : ""}</small>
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

// ── 첫 화면: 고른 골목 + 오늘 밤 시간 띠 ──
function renderHero() {
  const a = curArea(), list = storesOf(a);
  const openN = list.filter(openNow).length, seatN = list.filter(hasSeat).length;
  const latestOpen = list.filter((s) => s.status === "open").reduce((m, s) => Math.max(m, s.until ?? 0), 0);
  const latestPend = list.filter((s) => s.status === "pending").reduce((m, s) => Math.max(m, s.until ?? 0), 0);
  const latest = latestOpen || latestPend, pendOnly = !latestOpen && !!latestPend;
  document.documentElement.style.setProperty("--h", hueOf(a.id));
  $("#gHero").innerHTML = `
    <p class="g-hero-name">${esc(a.label)}${a.live ? "" : ` <span class="g-e">확장 시연(E)</span>`}</p>
    <p class="g-hero-late">${latest ? `<strong>${esc(untilLabel(latest))}</strong>${pendOnly ? "까지 열 예정인 곳이 있어요" : "까지 여는 곳이 있어요"}` : list.length ? "오늘 밤은 평소 시간까지 여는 곳만 있어요" : "아직 늦게까지 연다고 알린 가게가 없어요"}</p>
    ${pendOnly && a.pledge ? `<p class="g-hero-pend">골목 가게 ${PLEDGE_MIN}곳이 함께 연장하기로 하면 확정돼요. 지금 ${a.pledge.count}곳 모였어요.</p>` : ""}
    <div class="g-hero-cta">
      <a class="g-btn" href="#g-stores">갈 수 있는 곳 ${openN}곳 보기</a>
      <span class="g-hero-seat"><b>${seatN}</b>곳 자리 있음</span>
    </div>`;
  $("#gHero").querySelector(".g-hero-name").insertAdjacentHTML("afterend", `<button type="button" class="g-share" id="gShare">친구에게 보내기</button>`);
  $("#gShare").onclick = () => shareAlley(a);
  // 시간 띠: 18시~새벽 2시, 막대 높이 = 평소보다 붐비는 정도(E), 금색 = 붐빔, 지금 표시
  const hs = a.hours, now = nowNightH(), vals = NIGHT.map((h) => hs[h]?.index).filter((v) => v != null);
  const top = Math.max(150, ...vals);
  const nowH = NIGHT.includes(now) ? now : null;
  $("#gNight").innerHTML = vals.length ? `
    <div class="g-night-head"><span>오늘 밤 골목 붐빔 <span class="g-e">E</span></span><span class="g-night-key"><i class="high"></i>붐빔 <i class="mid"></i>보통 <i class="low"></i>한산</span></div>
    <div class="g-night-bars" role="img" aria-label="${esc(a.label)} 시간별 붐빔: ${NIGHT.map((h) => `${untilLabel(h)} ${busy(hs[h]?.index).label}`).join(", ")}">
      ${NIGHT.map((h) => { const v = hs[h]?.index, b = busy(v); return `<div class="g-nb${h === nowH ? " now" : ""}${latest && h <= latest && h >= 23 ? " open" : ""}">
        <i class="${b.key}" style="height:${v == null ? 6 : Math.max(10, v / top * 100)}%"></i><span>${h === nowH ? "지금" : shortH(h)}</span></div>`; }).join("")}
    </div>` : `<p class="g-night-empty">이 골목 시간별 붐빔 자료가 아직 없어요. 가게 목록과 남은 자리는 아래에서 볼 수 있어요.</p>`;
}

// 친구에게 보내기: 지금 골목 주소(?area=) — 휴대폰 공유 창이 있으면 먼저, 없으면 복사. 추적 값 없음
let TOAST_T = null;
function toast(msg) { const t = $("#gToast"); t.textContent = msg; t.classList.add("on"); clearTimeout(TOAST_T); TOAST_T = setTimeout(() => t.classList.remove("on"), 2600); }
async function shareAlley(a) {
  const u = new URL(location.href); u.search = ""; u.hash = ""; u.searchParams.set("area", a.id);
  const url = u.toString(), title = `달빛예보 — 오늘 밤 ${a.label}`;
  if (navigator.share) { try { await navigator.share({ title, url }); return; } catch (e) { if (e?.name === "AbortError") return; } }
  try { await navigator.clipboard.writeText(url); }
  catch { const ta = Object.assign(document.createElement("textarea"), { value: url }); document.body.append(ta); ta.select(); try { document.execCommand("copy"); } catch {} ta.remove(); }
  toast("링크를 복사했어요 — 카톡에 붙여 넣어요");
}

// 위에 붙어 다니는 작은 띠
function renderNowBar() {
  const a = curArea(), list = storesOf(a);
  $("#gNowBar").innerHTML = `<span class="g-nb-time">지금 <b>${nowHHMM()}</b></span>
    <span class="g-nb-alley">${esc(a.short || a.label)}</span>
    <span>여는 곳 <b>${list.filter(openNow).length}</b></span>
    <span class="g-nb-seat">자리 있는 곳 <b>${list.filter(hasSeat).length}</b></span>`;
}

// ── 지도: 네이버 → (인증 실패면) OpenStreetMap ──
let MAP = null, NO_NAVER = false, MAP_FOR = null;
const loadScript = (src) => new Promise((ok, bad) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = bad; document.head.append(s); });
const pinHtml = (cls, label) => `<div class="g-pinwrap"><div class="g-pin ${cls}"></div>${label ? `<span class="g-pin-label">${label}</span>` : ""}</div>`;
async function makeMap(el, center) {
  if (NAVER_MAP_CLIENT_ID && !NO_NAVER) {
    // 네이버에 등록 안 된 주소면 인증 실패 → 네이버 지도 칸은 숨기기만 하고(지우면 네이버 코드가 오류) 옆에 새 칸을 만들어 OpenStreetMap
    window.navermap_authFailure = () => {
      NO_NAVER = true; MAP = null;
      const box = $("#gMap"); if (!box) return;
      box.style.visibility = "hidden"; box.removeAttribute("id");
      const fresh = document.createElement("div"); fresh.id = "gMap"; fresh.className = "g-map"; fresh.setAttribute("role", "region"); fresh.setAttribute("aria-label", "가게 지도");
      box.after(fresh);
      makeMap(fresh, curArea().center).then((m) => { MAP = m; drawPins(); fitArea(); }).catch(mapFail);
    };
    try {
      if (!window.naver?.maps) await loadScript(`https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(NAVER_MAP_CLIENT_ID)}`);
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
          items.push(mk); OPENERS[id] = open;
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
      OPENERS[id] = () => mk.openPopup();
    } };
}
let OPENERS = {};
const mapFail = (e) => { const el = $("#gMap"); if (el) el.innerHTML = `<div class="g-nomap">${esc(e?.message || "지도를 불러오지 못했어요")}</div>`; };
// 지도 칸 크기가 바뀌면(화면 돌림·넓이 바뀜) 지도도 다시 맞춤
new ResizeObserver(() => MAP?.resize?.()).observe($(".g-mapbox"));

const seatBadge = (s, cls = "") => {
  if (!s.seat) return `<span class="g-seat none ${cls}">자리 정보 없음</span>`;
  const k = SEAT[s.seat.level] || { key: "none", dot: "⚪", word: s.seat.level };
  const old = s.seat.at && Date.now() - new Date(s.seat.at).getTime() > 30 * 60e3;
  const when = s.seat.at ? `${agoText(s.seat.at)}${old ? ", 오래됨" : " 갱신"}` : s.sample ? "시연 값" : "";
  return `<span class="g-seat ${k.key}${old ? " old" : ""} ${cls}" title="${s.seat.at ? esc(hhmm(s.seat.at)) + " 갱신" : ""}"><i aria-hidden="true"></i><b>${esc(k.word)}</b>${when ? `<small>${esc(when)}</small>` : ""}</span>`;
};
// 술집은 보통 이미 늦게 여는 곳이라 '연장'이 아니라 '늦게 여는 곳'으로 보여 줌(타깃은 평소 21~23시에 닫는 식당)
const statusWord = (s) => kindOf(s.kind) === "술집" && s.status !== "pending" ? (s.status === "open" ? "이미 늦게 여는 곳" : "평소 마감") : s.status === "open" ? "연장 확정" : s.status === "pending" ? "연장 예정" : "평소 마감";
const infoHtml = (s, a) => `<b>${esc(s.name)}</b><span>${esc(s.kind)}, ${esc(untilLabel(s.until))}까지${s.status === "pending" ? " 예정" : s.status === "usual" ? "(평소)" : ""}</span>${seatBadge(s)}${s.sample ? `<small>가상(시연용) 가게</small>` : ""}`;
const kindIco = (k) => (k === "술집" ? "🍷" : k === "카페" ? "☕" : "🍜");
const kindCls = (k) => (k === "술집" ? "bar" : k === "카페" ? "cafe" : "eat");

function focusStore(id, scroll = true) {
  const s = storesOf(curArea()).find((x) => x.id === id); if (!s || !MAP) return;
  MAP.center([s.lat, s.lng], 18); OPENERS[s.id]?.();
  if (scroll && matchMedia("(max-width: 1019px)").matches) $("#g-map").scrollIntoView({ behavior: "smooth", block: "center" });
}

function renderList() {
  const a = curArea(), all = storesOf(a), list = all.filter(passFilter);
  $("#gStoresSub").textContent = all.length ? `자리 있는 곳부터, 늦게까지 여는 순서예요.${a.pledge && !a.pledge.formed && all.some((s) => s.status === "pending") ? ` '연장 예정'은 골목 ${PLEDGE_MIN}곳이 모이면 확정돼요(지금 ${a.pledge.count}곳).` : ""}` : a.label;
  const afterN = AFTER ? all.filter(passAfter).length : 0;
  $("#gAfterChip").innerHTML = AFTER ? `<div class="g-afterchip" role="status">
      <span><span aria-hidden="true">🎫</span> <b>${esc(AFTER.name)}</b> 끝난 뒤(${esc(hLabel(AFTER.h))}~) 여는 곳 <b class="n">${afterN}</b>${AFTER.assumed ? ` <small>(끝 시각 미정, 22시로 봄)</small>` : ""}</span>
      <button type="button" class="g-afterchip-x" data-clear-after aria-label="행사 끝난 뒤 거르기 풀기">✕</button>
    </div>` : "";
  $("#gAfterChip").querySelector("[data-clear-after]")?.addEventListener("click", clearAfter);
  $("#gList").innerHTML = list.map((s) => `<li class="g-sli"><button type="button" class="g-store ${s.status}${openNow(s) ? "" : " closed"}" data-id="${esc(s.id)}">
      <span class="g-k ${kindCls(s.kind)}" aria-hidden="true">${kindIco(s.kind)}</span>
      <span class="g-store-main">
        <b class="g-store-name">${esc(s.name)}</b>
        <span class="g-store-meta">${esc(s.kind)}, ${esc(statusWord(s))}${s.sample ? ` <em class="g-virt">가상(시연용)</em>` : ""}</span>
        ${seatBadge(s)}
        ${AFTER ? `<span class="g-store-after">행사 끝나고 <b>+${esc(durText(lastH(s) - AFTER.h))}</b> 더 열어요</span>` : ""}
      </span>
      <span class="g-store-until"><strong>${esc(untilLabel(s.until))}</strong><small>${s.status === "pending" ? "까지 예정" : openNow(s) ? "까지" : "영업 끝"}</small></span>
    </button><a class="g-naver" href="https://map.naver.com/p/search/${encodeURIComponent(s.name)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(s.name)} 네이버 지도에서 검색(새 창)">네이버 지도에서 보기 ↗</a></li>`).join("")
    || `<li class="g-empty">${AFTER && !afterN ? `이 행사 끝난 뒤 여는 가게가 아직 없어요 — 사장님 신청이 모이면 켜져요. <button type="button" class="g-link" data-clear-after2>모든 가게 보기</button>` : all.length ? `조건에 맞는 가게가 없어요. <button type="button" class="g-link" data-reset>전체 보기</button>` : a.live ? "아직 오늘 밤 늦게까지 연다고 알린 가게가 없어요. 위에서 다른 골목을 골라 보세요." : "이 골목 가게 정보를 아직 받지 못했어요. 위에서 다른 골목을 골라 보세요."}</li>`;
  $("#gList").querySelectorAll(".g-store").forEach((b) => b.onclick = () => focusStore(b.dataset.id));
  $("#gList").querySelector("[data-reset]")?.addEventListener("click", () => setFilter("all"));
  $("#gList").querySelector("[data-clear-after2]")?.addEventListener("click", clearAfter);
}
// 21.5 → "21:30", 26 → "02:00"
const hLabel = (h) => { const m = Math.round(h * 60); return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`; };
// 3.5 → "3시간 30분"
const durText = (d) => { const m = Math.max(0, Math.round(d * 60)), hh = Math.floor(m / 60), mm = m % 60; return hh && mm ? `${hh}시간 ${mm}분` : hh ? `${hh}시간` : `${mm}분`; };
function applyAfter(key) {
  const ev = EV_REG.get(key); if (!ev) return;
  AFTER = ev;
  if (FILTER !== "all") { FILTER = "all"; $("#gFilters").querySelectorAll("button").forEach((x) => { const on = x.dataset.f === "all"; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); }); }
  renderList(); drawPins(); fitArea();
  $("#g-stores").scrollIntoView({ behavior: "smooth", block: "start" });
}
function clearAfter() { AFTER = null; renderList(); drawPins(); fitArea(); }
// 오늘 밤 이 골목 행사(늦게 끝나는 순) + 끝 시각(모르면 22시로 봄)
function tonightEvents(a) {
  const d = tonight();
  return EVT.filter((e) => e.area === a.id && e.start <= d && d <= e.end && !(e.closed || []).includes(d))
    .map((e) => { const h = endH(e); const key = `ev:${e.id || e.name}`; const r = { key, name: e.name, h: h ?? 22, assumed: h == null, e }; EV_REG.set(key, r); return r; })
    .sort((x, y) => y.h - x.h);
}
const afterCount = (a, h) => storesOf(a).filter((s) => lastH(s) > h).length;
// 첫 화면 아래 '오늘 밤 행사 끝나고' — 3개까지
function renderAfterSec() {
  const a = curArea(), evs = tonightEvents(a).slice(0, 3);
  $("#gAfterSec").hidden = !evs.length;
  $("#gAfterList").innerHTML = evs.map((r) => {
    const n = afterCount(a, r.h);
    return `<li><button type="button" class="g-after-row${n ? "" : " zero"}" data-after-key="${esc(r.key)}">
      <span class="g-after-time"><strong>${esc(hLabel(r.h))}</strong><small>${r.assumed ? "끝(미정)" : "끝"}</small></span>
      <span class="g-after-name">${esc(r.name)}</span>
      <span class="g-after-n">${n ? `여는 곳 <b>${n}</b>` : "아직 없음"}</span>
    </button></li>`;
  }).join("");
  $("#gAfterList").querySelectorAll("[data-after-key]").forEach((b) => b.onclick = () => applyAfter(b.dataset.afterKey));
}
function renderStores(areaChanged) {
  renderList();
  const a = curArea();
  if (!MAP && !MAP_FOR) {
    MAP_FOR = a.id;
    makeMap($("#gMap"), a.center).then((m) => { MAP = m; drawPins(); fitArea(); }).catch(mapFail);
  } else if (MAP && areaChanged) { MAP.resize?.(); fitArea(); }
  drawPins();
}
const fitArea = () => { if (!MAP) return; const a = curArea(), base = storesOf(a).filter((s) => s.lat != null && s.lng != null), shown = AFTER ? base.filter(passAfter) : base, pts = (shown.length ? shown : base).map((s) => [s.lat, s.lng]); if (pts.length > 1) MAP.fit(pts); else MAP.center(pts[0] || a.center, 17); };
function drawPins() {
  if (!MAP) return;
  const a = curArea();
  MAP.clear(); OPENERS = {};
  for (const s of storesOf(a).filter(passFilter)) {
    if (s.lat == null || s.lng == null) continue;
    const sk = s.seat ? (SEAT[s.seat.level]?.key || "") : "";
    MAP.pin(s.lat, s.lng, `${s.status === "open" ? "" : "dim"} s-${sk}`, `${esc(s.name)}${s.status !== "usual" ? ` ~${untilLabel(s.until)}` : ""}`, infoHtml(s, a), s.id);
  }
}

// ── 오늘 밤 행사(가로로 넘기는 카드) ──
const evKind = (k) => (/공연|뮤지컬|콘서트|연극/.test(k || "") ? "공연" : k || "행사");
const EV_ICON = { 팝업: "🛍️", 전시: "🖼️", 축제: "🎆", 공연: "🎭", 스포츠: "🏅", 클래스: "✍️", 마켓: "🧺" };
const endText = (s) => String(s || "").replace(/\(확인 중\)/, "").split(" · ")[0].trim();
const endH = (e) => { const m = String(e.endTime || "").match(/(\d{1,2}):(\d{2})/); if (!m) return null; const h = Number(m[1]) + Number(m[2]) / 60; return h < 6 ? h + 24 : h; };
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// 행사 카드 아래: 끝 시각 크게 + '끝나고 여는 가게 N곳' 버튼
const evEndBlock = (a, r) => {
  if (!r) return "";
  const n = afterCount(a, r.h);
  return `<span class="g-ev-end"><strong>${esc(hLabel(r.h))}</strong> 끝${r.assumed ? `<small>(끝 시각 미정, 22시로 봄)</small>` : ""}</span>
    <button type="button" class="g-ev-after${n ? "" : " zero"}" data-after-key="${esc(r.key)}">끝나고 여는 가게 ${n}곳</button>`;
};
function renderEvents() {
  const a = curArea(), d = tonight();
  const on = tonightEvents(a).map((r) => r.e);
  const soon = EVT.filter((e) => e.area === a.id && e.start > d && e.start <= addDays(d, 7));
  const art = (e) => e.img
    ? `<img class="g-ev-img" src="${esc(e.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'g-ev-art',textContent:'${EV_ICON[evKind(e.kind)] || "📍"}'}))">`
    : `<div class="g-ev-art" aria-hidden="true">${EV_ICON[evKind(e.kind)] || "📍"}</div>`;
  const card = (e, upcoming) => {
    const r = upcoming ? null : EV_REG.get(`ev:${e.id || e.name}`);
    return `<article class="g-ev">
      ${art(e)}
      <div class="g-ev-b">
        <span class="g-ev-kind">${esc(evKind(e.kind))}</span>
        <b>${esc(e.name)}</b>
        ${e.place ? `<span class="g-ev-place">${esc(e.place)}</span>` : ""}
        ${upcoming ? `<span class="g-ev-time">${Number(e.start.slice(5, 7))}월 ${Number(e.start.slice(8, 10))}일부터</span>` : evEndBlock(a, r)}
        ${e.url ? `<a class="g-ev-link" href="${esc(e.url)}" target="_blank" rel="noopener">행사 안내 열기</a>` : ""}
        ${e.imgCredit ? `<small class="g-ev-cr">사진: ${esc(e.imgCredit)}</small>` : ""}
      </div>
    </article>`;
  };
  let html = on.length
    ? `<div class="g-rail" role="list">${on.map((e) => `<div role="listitem">${card(e)}</div>`).join("")}</div>`
    : `<p class="g-empty">오늘 밤 이 골목에서 열리는 행사 정보가 아직 없어요.</p>`;
  if (soon.length) html += `<h3 class="g-h3">이번 주 곧 열려요</h3><div class="g-rail" role="list">${soon.map((e) => `<div role="listitem">${card(e, true)}</div>`).join("")}</div>`;
  // 확장 골목: alleys.json 의 근처 문화행사(events.json 에 이미 있는 이름은 빼고)
  const ex = (a.extra?.events || []).filter((x) => !EVT.some((e) => e.name === x.name));
  if (ex.length) html += `<h3 class="g-h3">근처 문화행사</h3><div class="g-rail" role="list">${ex.map((e) => {
    const r = { key: `x:${e.name}`, name: e.name, h: 22, assumed: true }; EV_REG.set(r.key, r);
    return `<div role="listitem"><article class="g-ev"><div class="g-ev-art" aria-hidden="true">📍</div><div class="g-ev-b"><span class="g-ev-kind">문화행사</span><b>${esc(e.name)}</b>${e.period ? `<span class="g-ev-place">${esc(e.period)}</span>` : ""}${evEndBlock(a, r)}</div></article></div>`;
  }).join("")}</div>`;
  $("#gEvents").innerHTML = html;
  $("#gEvents").querySelectorAll("[data-after-key]").forEach((x) => x.onclick = () => applyAfter(x.dataset.afterKey));
}

// ── 광고·패키지 ──
// 사장님이 만든 것(moon.ads.v1) + 기본 예시 패키지(시연용). 모두 가상, 결제 없음
function dealItems(a) {
  const stores = storesOf(a), n = a.short || a.label;
  const ads = loadAds(a.id, stores).map((v) => {
    const st = stores.find((s) => s.id === v.storeId);
    return { id: `ad:${v.id}`, owner: true, type: v.type, icon: v.type === "광고" ? "📣" : "🎁",
      title: v.title || `${v.storeName || "가게"} ${v.type}`, desc: v.desc || "",
      price: v.price != null && v.price !== "" && !Number.isNaN(Number(v.price)) ? (Number(v.price) === 0 ? "무료" : won(v.price)) : null,
      until: v.until != null && v.until !== "" ? toNightH(v.until) : null,
      max: v.max != null && v.max !== "" && Number(v.max) > 0 ? Number(v.max) : null,
      period: v.period === "week" ? "이번 주" : "오늘 밤만",
      stores: st ? [st] : [{ id: v.storeId, name: v.storeName || "가게", missing: true }] };
  });
  const pick = (kinds) => { const used = new Set(); return kinds.map((k) => { const s = stores.find((x) => x.kind === k && !used.has(x.id)) || stores.find((x) => !used.has(x.id)); if (s) used.add(s.id); return s; }).filter(Boolean); };
  const demo = [
    { id: "demo1", icon: "🍝", title: `${n} 공연 뒤 늦은 저녁`, desc: "파스타 한 접시와 디저트 가게 케이크 한 조각을 묶었어요(술 제외).", price: "1인 29,000원", until: 23, period: "오늘 밤만", kinds: ["식당", "카페"] },
    { id: "demo2", icon: "🍲", title: `${n} 새벽 국밥 코스`, desc: "늦게 여는 가게 두 곳의 식사 메뉴를 묶었어요(술 제외).", price: "2인 39,000원", until: 26, period: "오늘 밤만", kinds: ["식당", "술집"] },
    { id: "demo3", icon: "🎟️", title: "행사 끝나고 디저트", desc: "근처 행사 입장권을 보여 주면 디저트·무알코올 음료 1,000원을 빼 드려요.", price: "1인 무료 쿠폰", until: null, period: "오늘 밤만", kinds: ["카페"] },
  ].map((p) => ({ ...p, owner: false, type: "패키지", stores: pick(p.kinds) }));
  return { ads: ads.filter((x) => x.type === "광고"), packs: [...ads.filter((x) => x.type === "패키지"), ...demo] };
}
let DEALS = { ads: [], packs: [] };
function renderDeals() {
  const a = curArea();
  DEALS = dealItems(a);
  const adSlot = DEALS.ads.length
    ? DEALS.ads.map((x) => `<button type="button" class="g-ad" data-deal="${esc(x.id)}" aria-haspopup="dialog">
        <span class="g-ad-tag"><span class="g-ad-badge">광고</span>제휴 · 사장님 광고</span>
        <b>${esc(x.title)}</b>
        ${x.desc ? `<span class="g-ad-desc">${esc(x.desc)}</span>` : ""}
        <span class="g-ad-foot">${esc(x.stores[0]?.name || "")}${x.until ? `, ${esc(untilLabel(x.until))}까지` : ""}${x.price ? `, ${esc(x.price)} <small>(가상)</small>` : ""}</span>
      </button>`).join("")
    : `<aside class="g-ad demo" aria-label="광고 자리 예시">
        <span class="g-ad-tag"><span class="g-ad-badge">광고</span>제휴 자리 · 시연용 예시</span>
        <b>골목 가게가 오늘 밤 소식을 알리는 자리예요</b>
        <span class="g-ad-desc">사장님 화면에서 광고를 만들면 이 골목을 보는 손님에게 여기 바로 보여요.</span>
      </aside>`;
  const packs = DEALS.packs.map((p) => `<div role="listitem"><button type="button" class="g-pack${p.owner ? " owner" : ""}" data-deal="${esc(p.id)}" aria-haspopup="dialog">
      <span class="g-pack-top"><span class="g-pack-ico" aria-hidden="true">${p.icon}</span><span class="g-demo-tag">${p.owner ? "사장님 패키지, 가상" : "가상(시연용)"}</span></span>
      <b>${esc(p.title)}</b>
      ${p.desc ? `<span class="g-pack-desc">${esc(p.desc)}</span>` : ""}
      <span class="g-pack-row"><span class="g-price">${p.price ? esc(p.price) : "가격 미정"} <small>(가상)</small></span><span class="g-pack-tag">${p.until ? `${esc(untilLabel(p.until))}까지` : esc(p.period)}</span></span>
      <span class="g-pack-more">자세히 보기</span>
    </button></div>`).join("");
  $("#gDeals").innerHTML = `<div class="g-adslot">${adSlot}</div>
    ${packs ? `<div class="g-rail packs" role="list">${packs}</div>` : `<p class="g-empty">이 골목 패키지가 아직 없어요.</p>`}
    <div class="g-partners" aria-label="제휴·협약 계획">
      <p class="g-partners-h">제휴·협약 <span class="g-e">E</span></p>
      <ul>
        <li>서울 나이트맵·'오늘밤 서울은?' 지도에 '행사 끝나고 여는 곳' 층 <small>(제안 예정·미협의)</small></li>
        <li>서울시 골목 행사·달빛야장·전통시장 야간축제 <small>(제안 예정·미협의)</small></li>
        <li>식자재 플랫폼(식봄·배민상회) <small>(제안 예정·미협의)</small></li>
        <li>행사 주최 측(홈페이지·현장 QR에 이 화면 링크) <small>(제안 예정·미협의)</small></li>
      </ul>
      <p class="g-partners-note">제휴가 늘수록 여는 가게·행사 정보가 늘어요 — 앱 설치 없이 서울시 지도에서 바로 열리는 게 목표</p>
    </div>`;
  $("#gDeals").querySelectorAll("[data-deal]").forEach((b) => b.onclick = () => openSheet(b.dataset.deal, b));
}

// ── 패키지 자세히(아래에서 올라오는 창) ──
const sheet = $("#gSheet");
let SHEET_OPENER = null;
function openSheet(dealId, opener) {
  const a = curArea(), p = [...DEALS.ads, ...DEALS.packs].find((x) => x.id === dealId); if (!p) return;
  SHEET_OPENER = opener || null;
  const rows = [
    ["가격", `${p.price ? esc(p.price) : "가격 미정"} <small>(가상)</small>`],
    ["언제까지", `${p.until ? `${esc(untilLabel(p.until))}까지, ` : ""}${esc(p.period)}`],
    p.max ? ["수량", `선착순 ${esc(p.max)}명`] : null,
  ].filter(Boolean);
  const storeRow = (s) => s.missing
    ? `<li class="g-sh-store"><div><b>${esc(s.name)}</b><span class="g-store-meta">지도에 없는 가게예요(이 골목 가게 목록에 없음)</span></div></li>`
    : `<li class="g-sh-store"><span class="g-k ${kindCls(s.kind)}" aria-hidden="true">${kindIco(s.kind)}</span>
        <div><b>${esc(s.name)}</b><span class="g-store-meta">${esc(s.kind)}, ${esc(untilLabel(s.until))}까지${s.sample ? ` <em class="g-virt">가상(시연용)</em>` : ""}</span>${seatBadge(s)}</div>
        <button type="button" class="g-sh-loc" data-loc="${esc(s.id)}">위치</button></li>`;
  const first = p.stores.find((s) => !s.missing);
  $("#gSheetBody").innerHTML = `
    <div class="g-sh-grip" aria-hidden="true"></div>
    <div class="g-sh-head">
      <span class="g-demo-tag">${p.type === "광고" ? "광고 · " : ""}${p.owner ? "사장님이 올린 " + esc(p.type) + ", 가상" : "가상(시연용) 패키지"}</span>
      <button type="button" class="g-sh-x" data-close aria-label="닫기">✕</button>
    </div>
    <p class="g-sh-ico" aria-hidden="true">${p.icon}</p>
    <h2 id="gSheetH">${esc(p.title)}</h2>
    ${p.desc ? `<p class="g-sh-desc">${esc(p.desc)}</p>` : ""}
    <dl class="g-sh-dl">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
    <h3 class="g-h3">참여 가게</h3>
    ${p.stores.length ? `<ul class="g-sh-stores">${p.stores.map(storeRow).join("")}</ul>` : `<p class="g-empty">이 골목에 참여 가게 정보가 아직 없어요.</p>`}
    <div class="g-sh-actions">
      <button type="button" class="g-btn ghost" data-loc="${esc(first?.id || "")}"${first ? "" : " disabled"}>가게 위치 보기</button>
      <button type="button" class="g-btn" disabled aria-disabled="true" title="시연용이라 실제 예약·결제는 없어요">예약 (시연용 · 결제 없음)</button>
    </div>
    <p class="g-sh-note">${esc(a.label)} 골목 예시예요. 실제 판매·결제는 없어요.</p>`;
  sheet.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => sheet.close());
  sheet.querySelectorAll("[data-loc]").forEach((b) => b.onclick = () => { const id = b.dataset.loc; if (!id) return; sheet.close(); setTimeout(() => focusStore(id, true), 60); });
  if (first) focusStore(first.id, false); // 뒤의 지도도 그 가게로 옮겨 둠
  sheet.showModal();
  sheet.querySelector(".g-sh-x").focus();
}
sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); }); // 바깥(어두운 곳) 누르면 닫힘
sheet.addEventListener("close", () => { SHEET_OPENER?.focus?.(); SHEET_OPENER = null; });
// 창 안에서만 Tab 이 돌게(간단한 가둠) — Esc 는 dialog 가 닫아 줌
sheet.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const f = [...sheet.querySelectorAll("button:not([disabled]), a[href]")]; if (!f.length) return;
  const i = f.indexOf(document.activeElement);
  if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
});

function renderFoot() {
  const a = curArea();
  $("#gSrcArea").innerHTML = `<b>${esc(a.label)}</b>: ${esc(a.srcNote)}${a.live ? "" : ", 확장 골목은 시연용(E)"}${a.extra?.rain != null && a.extra.rain !== "" ? `, ${typeof a.extra.rain === "number" ? `비 올 확률 ${a.extra.rain}%` : esc(a.extra.rain)}` : ""}. 붐빔은 평소보다 15% 넘게 많으면 '붐빔', 15% 넘게 적으면 '한산'이에요.${a.method ? `<br><span class="g-method">${esc(a.method)}</span>` : ""}`;
  const parts = [];
  if (B?.builtAt) parts.push(`자료 묶음 ${B.builtAt}`);
  if (B?.forecast?.madeAt) parts.push(`예보 ${B.forecast.madeAt}`);
  if (ALLEYS?.madeAt) parts.push(`확장 골목 ${ALLEYS.madeAt}`);
  $("#gSrc").textContent = parts.join(", ");
}

function renderAll(areaChanged) {
  if (!AREAS.length) return;
  $("#gWhen").textContent = `${mdw(tonight())} 밤`;
  renderHero(); renderNowBar(); renderAfterSec(); renderStores(areaChanged); renderEvents(); renderDeals(); renderFoot();
}

function setFilter(f) {
  FILTER = f;
  $("#gFilters").querySelectorAll("button").forEach((x) => { const on = x.dataset.f === f; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
  renderList(); drawPins();
}
$("#gFilters").querySelectorAll("button").forEach((b) => b.onclick = () => setFilter(b.dataset.f));

// 아래 탭: 지금 보이는 구역 표시
const tabs = [...document.querySelectorAll(".g-tabbar a")];
const io = new IntersectionObserver((ents) => {
  for (const en of ents) if (en.isIntersecting) tabs.forEach((t) => t.classList.toggle("on", t.dataset.t === en.target.id));
}, { rootMargin: "-45% 0px -50% 0px" });
["g-alleys", "g-map", "g-events", "g-deals"].forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });

// 사장님 화면(다른 탭)이 남은 자리·연장 약속·광고를 바꾸면 바로
addEventListener("storage", (e) => {
  if (e.key === LS_SEATS || e.key === LS_STATE || e.key === null) { buildAreas(); renderChips(); renderAll(false); }
  else if (e.key === LS_ADS) renderDeals();
});

await loadAll();
buildAreas();
if (!AREAS.length) $("#gHero").innerHTML = `<p class="g-loading">자료를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 새로고침해 주세요.</p>`;
else {
  if (!AREAS.some((a) => a.id === AREA)) AREA = AREAS[0].id;
  else if (URL_AREA) localStorage.setItem(LS_AREA, AREA);
  renderChips(); renderAll(false);
}
// 1분마다 '지금' 시각·여는 곳·'N분 전' 글자만 새로(지도 표시는 그대로)
setInterval(() => { if (AREAS.length) { renderNowBar(); renderList(); } }, 60e3);
if (MODE === "server") setInterval(async () => { const v = await getJson("/api/state"); if (v?.areas) { SV = v; buildAreas(); renderHero(); renderNowBar(); renderAfterSec(); renderStores(false); } }, 15000);
