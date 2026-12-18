// 행사 날 함께 여는 가게 [사장님 말 12-18]
//  - 사장님 화면에 주요 행사·작은 행사(팝업·전시·마켓) 목록, 행사 진행 날짜에 미리 동의(내일만이 아니라 그날 전날 21시까지)
//  - 한 행사·한 날짜에 5곳이 동의하면 행사 연계 페이지(가게 목록 + 지도)가 자동으로 생기고, 행사 담당자에게 보낼 링크가 나옴
//  - 정적 시연판: 동의 값은 이 기기 브라우저에만 저장(먼저 동의한 4곳은 가상 가게). 서비스에서는 서버가 여러 기기에 바로 반영
//  - 담당자 링크는 가게 목록을 주소(#ev=)에 담아 서버 없이도 다른 기기에서 열림. 메일은 자동으로 보내지 않음(미리보기·메일 앱 열기만)
//  같은 홈페이지 안의 한 구역(#events-sec) — 다른 페이지로 나누지 않음 [사장님 말 12-18]

const LS = "moon.events.v1";
const NEED = 5;
const $e = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const md = (s) => { const d = new Date(s + "T12:00:00"); return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`; };
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
// 동의 마감 = 그 날짜 전날 21시(본 앱 A안과 같음)
const deadline = (date) => new Date(addDays(date, -1) + "T21:00:00");
// 골목 이름: events.json areaNames가 있으면 그것(확장 골목 8곳 포함), 없으면 성수 둘
const AREA = { POI068: "성수동카페거리", POI025: "뚝섬역" };
const KIND_BADGE = { 대형: "대형 행사", 팝업: "팝업", 전시: "전시", 마켓: "마켓", 공연: "공연", 클래스: "체험", 축제: "축제", 스포츠: "스포츠" };
// 사진이 없거나 못 불러오면 이 그림 칸으로 대신
const KIND_ICON = { 축제: "🎄", 마켓: "🛍️", 대형: "🎄", 공연: "🎭", 뮤지컬: "🎭", 연극: "🎭", 콘서트: "🎤", 클래식: "🎻", 국악: "🪘", 무용: "🩰", 영화: "🎬", 전시: "🖼️", 클래스: "✂️", 팝업: "🏬", 스포츠: "🏅", 배구: "🏐", 스케이트: "⛸️", 마라톤: "🏃" };
const iconOf = (ev) => KIND_ICON[ev.sub] || KIND_ICON[ev.kind] || "📍";
// 성별 칩 글: 원래 값(여성·남녀)을 한눈에 읽히게
const genderChip = (g) => ({ 여성: "여성 많음", 남성: "남성 많음", 남녀: "남녀 고루" }[g] || g);
const range = (ev) => (ev.start === ev.end ? md(ev.start) : `${md(ev.start)} ~ ${md(ev.end)}`);

let DATA = null;      // events.json
let pick = null;      // 고른 날짜
let open = null;      // 동의 입력을 연 행사 id

// ── 저장: { "<행사id>|<날짜>": [ {id,name,kind,lat,lng,sample} ] } ──
function load() { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } }
function save(st) { localStorage.setItem(LS, JSON.stringify(st)); }
// 먼저 동의한 4곳(행사 위치 둘레에 흩어 둠) — 내가 한 곳 더하면 5곳. 12-19 사장님: 실제 가게 이름(seed-stores.json 과 같은 4곳), '가상' 표시 없음
const SEED_NAMES = [["재즈엑스오버", "술집"], ["게방식당", "식당"], ["우야꼬", "술집"], ["브루잉 세레모니", "카페"]];
function seedFor(ev) {
  // 서울숲·한강 쪽 행사는 서쪽이 공원·강이라 가게 자리는 동·북쪽(골목)으로 둠
  const off = [[0.0010, 0.0012], [-0.0006, 0.0016], [0.0014, 0.0004], [0.0004, 0.0021]];
  return SEED_NAMES.map(([n, k], i) => ({ id: `seed-${ev.id}-${i}`, name: n, kind: k,
    lat: ev.lat + off[i][0], lng: ev.lng + off[i][1], sample: false }));
}
// 동의 가능 날짜는 내일 하루만(12-19, 사장님) — 앱이 'moon:night'(V.night)로 알려 줌, 없으면 달력 기준 내일
let NIGHT_ONLY = null;
window.addEventListener("moon:night", (e) => { NIGHT_ONLY = e.detail || null; render(); });
const canJoinDay = (d) => d === (NIGHT_ONLY || window.MOON_NIGHT) || d === addDays(ymd(new Date()), 1);
function list(st, ev, date) {
  const k = `${ev.id}|${date}`;
  if (!st[k]) st[k] = seedFor(ev);
  return st[k];
}
// 본 화면 '우리 가게'를 이미 넣었으면 그 이름·업종을 그대로 씀
function myStore() {
  try {
    const id = localStorage.getItem("moon.store");
    const s = JSON.parse(localStorage.getItem("moon.state.v2") || "null");
    const st = s?.stores?.find?.((x) => x.id === id) || (s?.stores && !Array.isArray(s.stores) ? s.stores[id] : null);
    return st ? { name: st.name, kind: st.kind || "식당" } : null;
  } catch { return null; }
}

// ── 행사 연계 페이지 주소: 목록을 주소에 담음(서버 없이 담당자 기기에서 열림) ──
const b64 = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o))));
const unb64 = (s) => JSON.parse(decodeURIComponent(escape(atob(s))));
function pageLink(ev, date, shops) {
  const pay = { e: ev.id, d: date, s: shops.map((x) => [x.name, x.kind, +x.lat.toFixed(5), +x.lng.toFixed(5), x.sample ? 1 : 0, x.until || 0]) };
  return `${location.origin}${location.pathname}#ev=${b64(pay)}`;
}

function dates() {
  const from = addDays(ymd(new Date()), 1);   // 내일부터(오늘 밤 동의 마감은 어제 21시라 지남)
  const all = new Set();
  for (const ev of DATA.events.filter((e) => !AREA_F || e.area === AREA_F)) for (let d = ev.start > from ? ev.start : from; d <= ev.end; d = addDays(d, 1)) all.add(d);
  return [...all].sort().slice(0, 10);
}
// 페이지 위 공통 지역 필터(앱이 window 'moon:area' 이벤트로 POI 코드를 보냄, null·"all"이면 전체)
let AREA_F = null;
window.addEventListener("moon:area", (e) => { AREA_F = e.detail && e.detail !== "all" ? e.detail : null; open = null; render(); });
const eventsOn = (date) => DATA.events.filter((e) => e.start <= date && date <= e.end && !(e.closed || []).includes(date) && (!AREA_F || e.area === AREA_F))
  .sort((a, b) => (a.size === b.size ? 0 : a.size === "mega" ? -1 : 1) || String(a.endTime).localeCompare(String(b.endTime)));

// 종류 묶음: 축제·마켓 → 공연·뮤지컬 → 스포츠 → 전시 → 팝업(큰 행사부터 보이게)
//  공연·뮤지컬 칸은 그 골목에 없어도 늘 보임(없으면 다른 골목 안내) [사장님 말 12-18]
const GROUPS = [
  { key: "fest", label: "축제·마켓", kinds: ["축제", "마켓", "대형"], hint: "사람이 가장 많이 모여요" },
  { key: "show", label: "공연·뮤지컬", kinds: ["공연"], hint: "뮤지컬·연극·콘서트·클래식 — 끝나는 시각에 한꺼번에 나와요", always: true },
  { key: "sport", label: "스포츠", kinds: ["스포츠"], hint: "경기·마라톤·스케이트 — 경기 끝나면 관중이 한꺼번에 나와요" },
  { key: "exhibit", label: "전시·체험", kinds: ["전시", "클래스"], hint: "낮부터 저녁까지 꾸준히" },
  { key: "popup", label: "팝업", kinds: ["팝업"], hint: "저녁 8~10시에 문 닫는 곳이 많아요" },
];
const groupOf = (ev) => (GROUPS.find((g) => g.kinds.includes(ev.kind)) || GROUPS.find((g) => g.key === "popup")).key;
// ── 거르기(12-18 밤, 사장님 말): 종류별 요약 칸을 빼고 행사 종류·연령대·성별 단추로 거름(여러 개 고르기)
//  같은 줄 안 = 하나라도 맞으면(또는), 줄끼리 = 모두 맞아야(그리고), 아무것도 안 고른 줄 = 전부. 연령대·성별은 행사 '주 타깃(예정)' 값
const AGES = ["10대", "20대", "30대", "40대", "50대+"];
const GENDERS = ["남성", "여성"];
const F = { kind: new Set(), age: new Set(), gen: new Set() };
const agesOf = (t) => {
  const s = String(t?.age || "");
  if (/전\s*연령/.test(s)) return AGES;
  const m = s.match(/(\d)0\s*(?:~\s*(\d)0)?\s*대/); if (!m) return [];
  const lo = Number(m[1]), hi = Number(m[2] || m[1]), out = new Set();
  for (let d = lo; d <= hi; d++) out.add(d >= 5 ? "50대+" : `${d}0대`);
  return [...out];
};
const gensOf = (t) => { const g = String(t?.gender || ""); return /남녀/.test(g) ? GENDERS : /여성/.test(g) ? ["여성"] : /남성/.test(g) ? ["남성"] : []; };
const fit = (ev) => (!F.kind.size || F.kind.has(groupOf(ev)))
  && (!F.age.size || agesOf(ev.target).some((a) => F.age.has(a)))
  && (!F.gen.size || gensOf(ev.target).some((g) => F.gen.has(g)));
const chipRow = (key, label, opts) => `<div class="ev-frow"><span class="ev-fl">${label}</span><div class="ev-fchips">${opts.map(([v, t]) => `<button type="button" class="ev-fc${F[key].has(v) ? " on" : ""}" data-f="${key}" data-v="${esc(v)}" aria-pressed="${F[key].has(v)}">${esc(t)}</button>`).join("")}</div></div>`;

function render() {
  const root = $e("#eventsBox");
  if (!root || !DATA) return;
  const ds = dates();
  if (!pick || !ds.includes(pick)) pick = ds.find((d) => d > ymd(new Date())) || ds[0];
  const st = load();
  const evs = pick ? eventsOn(pick).filter(fit) : [];
  const areaName = AREA_F ? (AREA[AREA_F] || AREA_F) : "모든 골목";
  const culture = evs.some((e) => e.source) || (AREA_F && !["POI068", "POI025"].includes(AREA_F));
  const picked = F.kind.size + F.age.size + F.gen.size;
  root.innerHTML = `
    <p class="ev-where"><b>${esc(areaName)}</b> 행사${AREA_F ? "" : " · 위 골목을 고르면 그 골목만 보여요"}</p>
    ${ds.length ? `<div class="ev-days" role="tablist" aria-label="행사 날짜">${ds.map((d) => { const c = eventsOn(d).filter(fit).length; return `<button type="button" role="tab" aria-selected="${d === pick}" class="${d === pick ? "on" : ""}" data-day="${d}"><b>${md(d)}</b><small>${c ? `${c}건` : "행사 없음"}</small></button>`; }).join("")}</div>` : ""}
    <div class="ev-filter" aria-label="행사 거르기">
      ${chipRow("kind", "행사 종류", GROUPS.map((g) => [g.key, g.label]))}
      ${chipRow("age", `연령대 <small>주 타깃(예정)</small>`, AGES.map((a) => [a, a]))}
      ${chipRow("gen", `성별 <small>주 타깃(예정)</small>`, GENDERS.map((g) => [g, g]))}
    </div>
    <div class="ev-fhead"><b class="ev-n">${evs.length}개</b>${picked ? `<button type="button" class="ev-reset" data-freset>초기화</button>` : ""}<span>${pick ? `${md(pick)} 밤 · 동의 마감 ${md(addDays(pick, -1))} 21시` : "이 골목엔 다가오는 행사가 아직 없어요"}</span></div>
    ${evs.length ? `<div class="ev-list">${evs.map((ev) => card(ev, list(st, ev, pick))).join("")}</div>` : `<div class="ev-empty"><span class="ev-empty-ic" aria-hidden="true">🔎</span><div><b>${AREA_F ? "이 골목엔 이번 주 해당 행사가 없어요" : "이번 주 해당 행사가 없어요"}</b><p>${picked ? "조건을 줄이거나 '초기화'를 눌러 보세요." : "날짜를 바꾸거나 위에서 다른 골목을 골라 보세요."}</p></div></div>`}
    <p class="ev-src">${DATA.targetNote ? esc(DATA.targetNote) + " · " : ""}행사 목록: ${esc(DATA.source)} · 확인 ${esc(DATA.checkedAt)}${culture && DATA.cultureSource ? ` · 확장 골목: ${esc(DATA.cultureSource)}` : ""} · 사진은 각 출처 사이트의 대표 이미지(카드에 출처 표기)</p>`;
  save(st);
  root.querySelectorAll("[data-day]").forEach((b) => b.onclick = () => { pick = b.dataset.day; open = null; render(); });
  root.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => { const s = F[b.dataset.f]; s.has(b.dataset.v) ? s.delete(b.dataset.v) : s.add(b.dataset.v); open = null; render(); });
  root.querySelector("[data-freset]")?.addEventListener("click", () => { F.kind.clear(); F.age.clear(); F.gen.clear(); open = null; render(); });
  root.querySelectorAll("[data-goarea]").forEach((b) => b.onclick = () => goArea(b.dataset.goarea));
  root.querySelectorAll("[data-join]").forEach((b) => b.onclick = () => { open = open === b.dataset.join ? null : b.dataset.join; render(); });
  root.querySelectorAll("form.ev-form").forEach((f) => f.onsubmit = (e) => { e.preventDefault(); join(f.dataset.ev, new FormData(f)); });
  root.querySelectorAll("[data-leave]").forEach((b) => b.onclick = () => leave(b.dataset.leave));
  root.querySelectorAll("[data-page]").forEach((b) => b.onclick = () => {
    const ev = DATA.events.find((x) => x.id === b.dataset.page);
    showPage(ev, pick, list(load(), ev, pick));
  });
}

// 그 골목에 없는 종류도 칸은 늘 보이고, 그 날(없으면 앞으로 10일) 그 종류가 있는 다른 골목으로 바로 가는 단추
//  처음엔 공연·뮤지컬만 늘 보이게 [사장님 말 12-18] → "전시·체험만 보여" 뒤 모든 종류로 넓힘 [사장님 말 12-18]
const GROUP_IC = { fest: "🎄", show: "🎭", sport: "🏅", exhibit: "🖼️", popup: "🏬" };
function emptyGroup(g) {
  const from = addDays(ymd(new Date()), 1), to = addDays(from, 9);
  const on = (e) => (pick ? e.start <= pick && pick <= e.end : e.start <= to && e.end >= from);
  const cnt = {};
  for (const e of DATA.events) if (groupOf(e) === g.key && e.area !== AREA_F && on(e)) cnt[e.area] = (cnt[e.area] || 0) + 1;
  const others = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return `<div class="ev-empty"><span class="ev-empty-ic" aria-hidden="true">${GROUP_IC[g.key] || "📍"}</span><div>
    <b>${AREA_F ? "이 골목엔" : "모든 골목에"} ${pick ? md(pick) : "이번 주"} ${g.label} 없음</b>
    ${others.length ? `<p>다른 골목 보기</p><div class="ev-go">${others.map(([a, n]) => `<button type="button" class="btn line sm" data-goarea="${esc(a)}">${esc(AREA[a] || a)} ${g.label} ${n}건 →</button>`).join("")}</div>` : `<p>이번 주는 다른 골목에도 없어요. 날짜를 바꿔 보세요.</p>`}
  </div></div>`;
}
// 다른 골목으로: 페이지 위 골목 고르기(본 앱)를 그대로 눌러 화면 전체가 같이 바뀌게, 없으면 이 구역만
function goArea(id) {
  const r = [...document.querySelectorAll("#areaFilter input")].find((x) => x.value === id);
  if (r) { r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); }
  if (AREA_F !== id) { AREA_F = id; open = null; render(); }
  document.getElementById("events-sec")?.scrollIntoView({ block: "start" });
}

function thumb(ev) {
  const credit = ev.imgCredit ? `<small class="ev-cr">사진: ${esc(ev.imgCredit)}</small>` : "";
  return `<div class="ev-thumb k-${groupOf(ev)}"><span class="ev-ic" aria-hidden="true">${iconOf(ev)}</span>${ev.img
    ? `<img src="${esc(ev.img)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.classList.add('ok')" onerror="this.parentNode.classList.add('noimg');this.remove()">${credit}` : ""}</div>`;
}

function card(ev, shops) {
  const n = shops.length, done = n >= NEED, mine = shops.find((s) => s.mine);
  const late = new Date() > deadline(pick);
  const me = myStore();
  const t = ev.target;
  const when = ev.endTime ? `<b>${esc(ev.endTime)}</b>에 끝남 → 끝나고 골목으로 올 손님` : ev.time ? `시간 ${esc(ev.time)}` : "끝나는 시각 확인 중";
  return `<article class="ev-card ${done ? "done" : ""}">
    <div class="ev-head">
      ${thumb(ev)}
      <div class="ev-body">
        <div class="ev-top"><span class="ev-badge ${ev.size === "mega" ? "mega" : ""}">${esc(ev.sub || KIND_BADGE[ev.kind] || ev.kind)}</span><span class="ev-area">${esc(AREA[ev.area] || "")}</span></div>
        <h3>${esc(ev.name)}</h3>
        ${t ? `<div class="ev-tg" aria-label="주 타깃(예정):${esc(t.age)}, ${esc(genderChip(t.gender))}"><span class="ev-tgl">주 타깃<sup>(예정)</sup></span><span class="chip age">${esc(t.age)}</span><span class="chip gen ${/여성/.test(t.gender) ? "f" : /남성/.test(t.gender) ? "m" : ""}">${esc(genderChip(t.gender))}</span></div>` : ""}
      </div>
    </div>
    <ul class="ev-info">
      <li><i aria-hidden="true">📍</i><span>${esc(ev.place)}${ev.distKm != null ? ` <small>· 골목 중심에서 ${ev.distKm}km</small>` : ""}</span></li>
      <li><i aria-hidden="true">🗓️</i><span>${range(ev)}${ev.fee ? ` <small>· ${esc(ev.fee)}</small>` : ""}</span></li>
      <li><i aria-hidden="true">⏰</i><span>${when}</span></li>
    </ul>
    ${t?.why ? `<p class="ev-target"><small>타깃 근거(예정): ${esc(t.why)}</small></p>` : ""}
    ${ev.buzz?.month != null ? `<p class="ev-buzz">네이버 검색 최근 30일 <b>${Number(ev.buzz.month).toLocaleString("ko-KR")}회</b>${ev.buzz.at ? ` · ${esc(ev.buzz.at)} 기준` : ""}</p>` : ""}
    <div class="ev-bar" aria-label="동의 ${n}곳 / ${NEED}곳"><i style="width:${Math.min(100, (n / NEED) * 100)}%"></i></div>
    <p class="ev-count">${done ? `<b>${n}곳 동의 — 행사 연계 페이지가 만들어졌어요</b>` : `동의 <b>${n}</b> / ${NEED}곳 · ${NEED - n}곳 더 모이면 성립`}</p>
    <div class="ev-act">
      ${mine ? `<span class="ev-late">동의함</span> <button type="button" class="btn line sm" data-leave="${ev.id}">동의 취소</button>`
        : !canJoinDay(pick) ? `<span class="ev-late">다른 날짜 동의는 추후 개발</span>`
        : late ? `<span class="ev-late">동의 마감이 지났어요</span>`
        : `<button type="button" class="btn gold sm" data-join="${ev.id}">이 행사 날 연장 동의</button>`}
      ${done ? `<button type="button" class="btn line sm" data-page="${ev.id}">행사 연계 페이지 보기</button>` : ""}
      ${ev.url ? `<a class="ev-link" href="${esc(ev.url)}" target="_blank" rel="noopener">행사 정보</a>` : ""}
    </div>
    ${open === ev.id && !mine ? `<form class="ev-form" data-ev="${ev.id}">
      <input name="name" required maxlength="20" placeholder="가게 이름" value="${esc(me?.name || "")}" autocomplete="off">
      <select name="kind">${["식당", "카페", "술집"].map((k) => `<option ${me?.kind === k ? "selected" : ""}>${k}</option>`).join("")}</select>
      <select name="until">${[22, 23, 24, 25, 26].map((h) => `<option value="${h}">${h >= 24 ? `새벽 ${h - 24}시` : `${h}시`}까지</option>`).join("")}</select>
      <button class="btn gold sm" type="submit">동의</button>
    </form>` : ""}
  </article>`;
}

function join(evId, fd) {
  const ev = DATA.events.find((x) => x.id === evId);
  const st = load(), shops = list(st, ev, pick);
  const name = String(fd.get("name") || "").trim();
  if (!name) return;
  shops.push({ id: `me-${Date.now()}`, name, kind: fd.get("kind"), until: +fd.get("until"),
    lat: ev.lat + 0.0017, lng: ev.lng + 0.0011, mine: true });
  save(st); open = null; render();
  if (shops.length === NEED) showPage(ev, pick, shops, true);
}
function leave(evId) {
  const st = load(), k = `${evId}|${pick}`;
  st[k] = (st[k] || []).filter((s) => !s.mine);
  save(st); render();
}

// ── 행사 연계 페이지(같은 홈페이지 안 덮개 화면) ──
let map = null;
function showPage(ev, date, shops, fresh = false, fromLink = false) {
  const link = fromLink ? location.href : pageLink(ev, date, shops);
  const mail = `제목: [달빛예보] ${ev.name} ${md(date)} 끝나고 함께 늦게 여는 ${AREA[ev.area] || "성수"} 골목 가게 ${shops.length}곳\n\n`
    + `${ev.organizer ? ev.organizer + " 담당자님께,\n\n" : "행사 담당자님께,\n\n"}`
    + `${md(date)} ${ev.name}이(가) 끝난 뒤 들를 수 있도록 근처 가게 ${shops.length}곳이 함께 늦게 열기로 약속했습니다.\n`
    + `관람객 안내(문자·SNS·현장 안내판)에 아래 페이지를 함께 실어 주시면 좋겠습니다.\n\n${link}\n\n`
    + shops.map((s, i) => `${i + 1}. ${s.name}(${s.kind})`).join("\n") + `\n\n달빛예보 드림`;
  let el = $e("#evPage");
  if (!el) { el = document.createElement("div"); el.id = "evPage"; el.className = "ev-page"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); document.body.append(el); }
  el.innerHTML = `<div class="ev-sheet">
    <button type="button" class="ev-x" aria-label="닫기">닫기 ✕</button>
    ${fresh ? `<p class="ev-fresh">🎉 ${NEED}곳이 모여 행사 연계 페이지가 자동으로 만들어졌어요</p>` : ""}
    <p class="ev-kicker">${esc(AREA[ev.area] || "성수")} · ${md(date)} 밤</p>
    <h2>${esc(ev.name)} 끝나고, 늦게까지 여는 골목 가게 ${shops.length}곳</h2>
    <p class="ev-meta">${esc(ev.place)}${ev.endTime ? ` · ${esc(ev.endTime)}에 끝남` : ""}</p>
    <div class="ev-pg">
      <div id="evMap" class="ev-map" aria-label="동의 가게 지도"></div>
      <ol class="ev-shops">${shops.map((s) => `<li><b>${esc(s.name)}</b><span>${esc(s.kind)}${s.until ? ` · ${s.until >= 24 ? `새벽 ${s.until - 24}시` : `${s.until}시`}까지` : " · 연장 영업"}</span></li>`).join("")}</ol>
    </div>
    ${fromLink ? "" : `<div class="ev-send">
      <h3>행사 담당자에게 보낼 링크</h3>
      <div class="ev-copy"><input readonly value="${esc(link)}" aria-label="행사 연계 페이지 주소"><button type="button" class="btn gold sm" data-copy>복사</button></div>
      <details><summary>보낼 메일 미리보기</summary><textarea readonly rows="9">${esc(mail)}</textarea>
      <p class="ev-src">자동으로 보내지 않아요. 서비스에서는 성립 순간 행사 담당자(행사 등록 때 받은 연락처)에게 이 내용이 갑니다.</p></details>
    </div>`}
  </div>`;
  el.hidden = false;
  document.body.classList.add("ev-lock");
  const close = () => { el.hidden = true; document.body.classList.remove("ev-lock"); if (location.hash.startsWith("#ev=")) history.replaceState(null, "", location.pathname); };
  $e(".ev-x", el).onclick = close;
  el.onclick = (e) => { if (e.target === el) close(); };
  document.addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", k); } });
  const cp = $e("[data-copy]", el);
  if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(link); cp.textContent = "복사됨"; } catch { $e(".ev-copy input", el).select(); } };
  // 지도(Leaflet·OpenStreetMap, 키 없이)
  if (window.L) {
    if (map) { map.remove(); map = null; }
    map = L.map($e("#evMap", el), { scrollWheelZoom: false }).setView([ev.lat, ev.lng], 16);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
    L.circleMarker([ev.lat, ev.lng], { radius: 11, color: "#241b2b", fillColor: "#241b2b", fillOpacity: 0.9 }).addTo(map).bindTooltip(esc(ev.name), { permanent: true, direction: "top" });
    shops.forEach((s, i) => L.circleMarker([s.lat, s.lng], { radius: 9, color: "#a8660f", fillColor: "#e8a33d", fillOpacity: 0.95 })
      .addTo(map).bindTooltip(`${i + 1}. ${esc(s.name)}`, { direction: "right" }));
    setTimeout(() => map.invalidateSize(), 60);
  } else $e("#evMap", el).textContent = "지도를 불러오지 못했어요";
}

// 담당자가 링크로 들어오면 그 페이지를 바로 엶
function fromHash() {
  if (!location.hash.startsWith("#ev=") || !DATA) return;
  try {
    const p = unb64(location.hash.slice(4));
    const ev = DATA.events.find((x) => x.id === p.e);
    if (!ev) return;
    const shops = p.s.map(([name, kind, lat, lng, sample, until]) => ({ name, kind, lat, lng, sample: !!sample, until: until || undefined }));
    showPage(ev, p.d, shops, false, true);
  } catch {}
}

const CSS = `
.ev-days{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}
.ev-days button{flex:none;border:1px solid var(--line);background:var(--paper);border-radius:12px;padding:8px 14px;font:600 15px var(--font);cursor:pointer;white-space:nowrap;display:grid;gap:2px;text-align:left}
.ev-days button small{font-size:11px;font-weight:500;color:var(--mute)}
.ev-days button.on small{color:#e6dcea}
.ev-group{margin-top:26px}
.ev-where{font-size:15px;color:var(--mute);margin:0 0 10px}.ev-where b{color:var(--ink);font-size:17px}
.ev-head{display:flex;gap:14px;align-items:flex-start}
.ev-thumb{position:relative;flex:none;width:112px;height:112px;border-radius:12px;overflow:hidden;background:var(--alt);display:grid;place-items:center}
.ev-thumb.k-fest{background:linear-gradient(135deg,#31263a,#5a3d4f)}.ev-thumb.k-show{background:linear-gradient(135deg,#241b2b,#4b2f5c)}
.ev-thumb.k-exhibit{background:linear-gradient(135deg,#e9e4ef,#d9d0e3)}.ev-thumb.k-popup{background:linear-gradient(135deg,#fbefdc,#f3d9ae)}.ev-thumb.k-sport{background:linear-gradient(135deg,#dcebf3,#b9d6e6)}
.ev-ic{font-size:42px;line-height:1}
.ev-thumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .25s}.ev-thumb img.ok{opacity:1;background:var(--alt)}
.ev-cr{position:absolute;left:0;right:0;bottom:0;font-size:10px;line-height:1.2;color:#fff;background:linear-gradient(transparent,rgba(20,14,24,.75));padding:10px 6px 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ev-thumb.noimg .ev-cr{display:none}
.ev-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px}
.ev-tg{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:2px}
.ev-tgl{font-size:12px;font-weight:700;color:var(--mute)}.ev-tgl sup{font-size:10px;color:var(--faint);margin-left:1px}
.chip{display:inline-block;border-radius:999px;padding:4px 11px;font-size:14px;font-weight:800;line-height:1.25;white-space:nowrap}
.chip.age{background:var(--night);color:#fff}
.chip.gen{background:var(--alt);color:var(--ink);border:1px solid var(--line)}
.chip.gen.f{background:#fbe6ee;color:#a23e62;border-color:#f3c9d8}.chip.gen.m{background:#e3edf6;color:#3d6386;border-color:#c9dbea}
.ev-info{list-style:none;margin:4px 0 0;padding:0;display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--ink)}
.ev-info li{display:flex;gap:6px;align-items:flex-start;word-break:keep-all;overflow-wrap:anywhere}
.ev-info i{font-style:normal;flex:none;width:18px;text-align:center}
.ev-info small{color:var(--mute);font-size:12.5px}
.ev-info b{color:var(--lamp-d)}
.ev-target{font-size:12.5px;margin:0;color:var(--faint);word-break:keep-all}
.ev-buzz{font-size:13px;color:var(--mute);margin:0}.ev-buzz b{color:var(--lamp-d)}
.ev-empty{display:flex;gap:14px;align-items:center;background:var(--paper);border:1px dashed var(--line);border-radius:var(--r);padding:16px 18px}
.ev-empty-ic{font-size:34px;flex:none;opacity:.7}
.ev-empty b{font-size:16px}.ev-empty p{color:var(--mute);font-size:14px;margin:4px 0 8px}
.ev-go{display:flex;flex-wrap:wrap;gap:8px}
.ev-gh{display:flex;align-items:center;gap:8px;font-size:17px;font-weight:800;margin-bottom:12px}
.ev-gh small{font-size:13px;font-weight:500;color:var(--mute)}
.ev-days button.on{background:var(--night);color:#fff;border-color:var(--night)}
.ev-note{color:var(--mute);margin:14px 0 18px}
.ev-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr));gap:16px}
.ev-card{background:var(--paper);border:1px solid var(--line);border-radius:var(--r);padding:16px;display:flex;flex-direction:column;gap:8px;min-width:0}
.ev-card.done{border-color:var(--lamp);box-shadow:0 0 0 3px var(--lamp-soft)}
.ev-top{display:flex;justify-content:space-between;align-items:center;font-size:13px}
.ev-badge{background:var(--alt);color:var(--ink);border-radius:999px;padding:3px 10px;font-weight:700}
.ev-badge.mega{background:var(--night);color:#fff}
.ev-area{color:var(--faint);white-space:nowrap}
.ev-card h3{font-size:17px;line-height:1.35;letter-spacing:-.02em;word-break:keep-all;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ev-meta{color:var(--mute);font-size:14px;word-break:keep-all}
.ev-meta b{color:var(--ink)}
.ev-bar{height:8px;background:var(--alt);border-radius:99px;overflow:hidden}
.ev-bar i{display:block;height:100%;background:var(--lamp);transition:width .4s}
.ev-count{font-size:14px;word-break:keep-all}
.ev-act{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:auto}
.ev-link{font-size:14px;color:var(--mute)}
.ev-late{font-size:14px;color:var(--faint)}
.ev-form{display:grid;grid-template-columns:1fr auto;gap:8px;margin-top:6px}
.ev-form input,.ev-form select{border:1px solid var(--line);border-radius:var(--rs);padding:9px 10px;font:15px var(--font);min-width:0}
.ev-form input{grid-column:1/-1}
.ev-src{color:var(--faint);font-size:13px;margin-top:16px;word-break:keep-all}
.ev-page{position:fixed;inset:0;background:rgba(36,27,43,.6);z-index:2000;display:flex;align-items:flex-start;justify-content:center;overflow-y:auto;padding:24px 12px}
.ev-page[hidden]{display:none}
body.ev-lock{overflow:hidden}
.ev-sheet{background:var(--paper);border-radius:var(--r);width:min(920px,100%);padding:26px;position:relative}
.ev-x{position:absolute;top:14px;right:14px;border:0;background:var(--alt);border-radius:999px;padding:7px 12px;font:600 14px var(--font);cursor:pointer}
.ev-fresh{background:var(--lamp-soft);color:var(--lamp-d);border-radius:var(--rs);padding:10px 12px;font-weight:700;margin:0 70px 14px 0}
.ev-kicker{color:var(--lamp-d);font-weight:700;font-size:14px}
.ev-sheet h2{font-size:clamp(21px,2.6vw,28px);letter-spacing:-.03em;line-height:1.3;margin:4px 70px 6px 0;word-break:keep-all}
.ev-pg{display:grid;grid-template-columns:1.4fr 1fr;gap:16px;margin-top:16px}
.ev-map{height:340px;border-radius:var(--rs);background:var(--alt)}
.ev-shops{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:10px}
.ev-shops span{display:block;color:var(--mute);font-size:14px}
.ev-send{margin-top:20px;border-top:1px solid var(--line);padding-top:16px}
.ev-send h3{font-size:16px;margin-bottom:8px}
.ev-copy{display:flex;gap:8px}
.ev-copy input{flex:1;min-width:0;border:1px solid var(--line);border-radius:var(--rs);padding:9px 10px;font:13px var(--font)}
.ev-send details{margin-top:10px}
.ev-send textarea{width:100%;margin-top:8px;border:1px solid var(--line);border-radius:var(--rs);padding:10px;font:13px/1.5 var(--font)}
@media (max-width:720px){.ev-pg{grid-template-columns:1fr}.ev-map{height:260px}.ev-sheet{padding:20px}}
@media (max-width:420px){.ev-thumb{width:96px;height:96px}.ev-ic{font-size:36px}.ev-head{gap:12px}.ev-card{padding:14px}.chip{font-size:13px;padding:3px 9px}.ev-gh{flex-wrap:wrap}.ev-gh small{flex-basis:100%}}
`;

async function init() {
  const sec = document.getElementById("events-sec");
  if (!sec) return;
  const style = document.createElement("style"); style.textContent = CSS; document.head.append(style);
  try { DATA = await (await fetch("/events.json", { cache: "no-store" })).json(); } catch { $e("#eventsBox").textContent = "행사 목록을 불러오지 못했어요"; return; }
  Object.assign(AREA, DATA.areaNames || {});
  render();
  fromHash();
  // 같은 기기의 다른 탭에서 동의하면 바로 반영(정적 시연판의 '실시간')
  window.addEventListener("storage", (e) => { if (e.key === LS) render(); });
  window.addEventListener("hashchange", fromHash);
  // '시연 처음으로'를 누르면 행사 동의도 처음으로
  document.getElementById("reset")?.addEventListener("click", () => { localStorage.removeItem(LS); render(); });
}
init();
