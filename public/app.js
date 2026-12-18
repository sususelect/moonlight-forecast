import { bucket, won } from "/lib/core.mjs";
import { makeView, seedState, upsertStore, setPledge, setSales } from "/lib/view.mjs";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let V = null;
let myId = localStorage.getItem("moon.store") || null;

// 두 가지로 돈다: 노트북 서버(/api, 여러 휴대폰이 같은 상태) / 인터넷 정적판(bundle.json, 보는 사람 브라우저마다 따로 — 로그인 없음)
let B = null; // 정적판 자료 { cfg, forecast, actuals, preview, seed, baseline }
const LS = "moon.state.v1";
const loadLocal = () => { try { return JSON.parse(localStorage.getItem(LS)) || seedState(B.seed); } catch { return seedState(B.seed); } };
async function detectMode() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") || "").includes("json")) return;
  } catch {}
  B = await (await fetch("/bundle.json", { cache: "no-store" })).json();
}
function localApi(path, data) {
  const st = loadLocal();
  const mk = (s) => makeView(B.cfg, B.forecast, B.actuals, s, B.baseline, B.preview);
  if (path === "/api/state") return mk(st);
  if (path === "/api/reset") { localStorage.removeItem(LS); return mk(seedState(B.seed)); }
  const r = path === "/api/store" ? upsertStore(st, B.cfg, data) : path === "/api/pledge" ? setPledge(st, data) : setSales(st, data);
  if (r.error) throw new Error(r.error);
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
function toast(msg) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}
const peak = (fc) => {
  const hs = Object.entries(fc?.hours || {}).filter(([h]) => Number(h) >= 21);
  return hs.reduce((m, [h, v]) => (v.index != null && (m == null || v.index > m.index) ? { hour: Number(h), index: v.index } : m), null);
};
const t5 = (s) => (!s ? "-" : s === "예시" ? "예시" : String(s).replace("T", " ").slice(5, 16));
const tagName = (s) => `${esc(s.name)}${s.sample ? " · 가상" : ""}`;
const hoursRow = (fc) => Object.entries(fc?.hours || {}).map(([h, v]) => `<div>${h}시<b>${v.index ?? "-"}</b></div>`).join("");

function renderMapTab() {
  $("#areaCards").innerHTML = V.areas.map((a) => {
    const pp = peak(a.preview), pb = bucket(pp?.index);
    const rp = peak(a.forecast), rb = bucket(rp?.index);
    const pct = Math.min(a.pledge.count / V.min, 1) * 100;
    return `<div class="card">
      <h3>${esc(a.label)}</h3>
      <div class="step">① 내일 밤 예보 <span class="note">(전날 ${t5(V.previewAt)})</span> <span class="tag ${pb.key}">${pb.label}</span></div>
      <div class="hours">${hoursRow(a.preview)}</div>
      <div class="note">100 = 평소 같은 요일 같은 시간${a.preview?.eventsTonight ? ` · 내일 밤 근처 행사 ${a.preview.eventsTonight}건` : ""}${a.preview && !a.preview.rainKnown ? " · 내일 밤 강수 정보 없음(보정 안 함)" : ""}</div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="${a.pledge.formed ? "formed" : "wait"}">② ${a.pledge.formed ? `✔ 약속 성립 — ${a.pledge.count}곳이 내일 밤 함께 늦게 엽니다 (그 결과로 발주·근무 확정)` : `내일 연장 ${a.pledge.count}/${V.min}곳 · ${a.pledge.need}곳 더 모이면 성립 (마감 ${V.deadline})`}</div>
      <div class="step" style="margin-top:12px">③ 당일 15시 재확인 <span class="note">(${t5(V.madeAt)})</span> <span class="tag ${rb.key}">${rb.label}</span></div>
      <div class="big">${rp?.index ?? "-"}<small style="font-size:14px;color:var(--sub)"> ${rp ? rp.hour + "시 최고" : ""}</small></div>
      <div class="hours">${hoursRow(a.forecast)}</div>
      ${a.lowAt != null ? `<div class="warn">⚠ ${a.lowAt}시부터 '낮음' — 약속한 가게도 ${a.lowAt}시에 닫기를 권합니다 · 지도 앱 임시 영업시간도 고쳐 주세요</div>` : `<div class="note">재확인 결과 21시 이후 '낮음' 없음 — 약속대로 엽니다</div>`}
    </div>`;
  }).join("");

  $("#maps").innerHTML = V.areas.map((a) => {
    const stores = V.stores.filter((s) => s.area === a.id);
    const dots = stores.map((s) => {
      const on = a.pledge.formed && s.pledged;
      const x = s.x * 3, y = s.y * 2.2;
      return `<g class="${on ? "lit" : ""}">
        ${on ? `<circle cx="${x}" cy="${y}" r="16" fill="#ffd66b" opacity=".18"/>` : ""}
        <circle cx="${x}" cy="${y}" r="${s.id === myId ? 8 : 6}" fill="${on ? "#ffd66b" : s.pledged ? "#8f8a6a" : "#3b4066"}" stroke="${s.id === myId ? "#fff" : "none"}" stroke-width="2"/>
        <text x="${x + 11}" y="${y + 4}" font-size="11" fill="${on ? "#ffe9a8" : "#7d84b0"}">${tagName(s)}${on && s.until ? ` ~${s.until}시` : ""}</text>
      </g>`;
    }).join("");
    return `<div class="map"><h3>${esc(a.label)} ${a.pledge.formed ? "· 내일 밤 불 켜짐" : "· 아직 어두움"}</h3>
      <svg viewBox="0 0 300 220" role="img" aria-label="${esc(a.label)} 가게 지도">
        <path d="M10 70 H290 M10 150 H290 M80 10 V210 M200 10 V210" stroke="#1f2445" stroke-width="14" fill="none"/>
        <path d="M10 70 H290 M10 150 H290 M80 10 V210 M200 10 V210" stroke="#2b3160" stroke-width="1" stroke-dasharray="4 6" fill="none"/>
        ${dots}
      </svg>
      <div class="placelist">
        <div class="note">달빛예보 앱 안 미리보기입니다(지도 앱 공식 '연장영업' 표시는 목표). 지금 지도 앱은 사장님이 날짜를 정해 넣는 '임시 영업시간'뿐이고 반영에 최대 하루가 걸려, 약속을 전날 21시에 정합니다 → 성립하면 넣을 문구를 만들어 드림 · 공식 표시는 '27 시범부터 구와 함께 요청(목표)</div>
        ${stores.filter((s) => s.pledged).slice(0, 5).map((s) => {
          const on = a.pledge.formed;
          const close = s.usualClose || 21;
          return `<div class="place"><b>${tagName(s)}</b>
            ${on ? `<span class="ext">연장영업</span><span class="sub">${s.until || 24}:00에 영업 종료 · 평소 ${close}:00</span>`
                 : `<span class="closed">영업 중 · ${close}:00에 영업 종료</span><span class="sub">연장 약속 ${a.pledge.count}/${V.min}곳</span>`}</div>`;
        }).join("")}
      </div></div>`;
  }).join("");
}

function renderStoreTab() {
  $("#areaSel").innerHTML = V.areas.map((a) => `<option value="${a.id}">${esc(a.label)}</option>`).join("");
  const me = V.stores.find((s) => s.id === myId);
  if (!me) { $("#storeResult").hidden = true; return; }
  if ($("#storeResult").contains(document.activeElement) && document.activeElement.tagName === "INPUT") return; // 입력 중엔 새로 그리지 않음
  const f = $("#storeForm");
  for (const k of ["name", "area", "kind", "usualNightSales", "costRate", "laborPerHour", "extraPerHour", "usualClose"]) if (f[k] && document.activeElement !== f[k]) f[k].value = me[k];
  const a = V.areas.find((x) => x.id === me.area);
  const rows = me.be.rows.filter((r) => r.hour >= Number(me.usualClose)).map((r) =>
    `<tr><td>${r.hour}~${r.hour + 1}시</td><td>${r.index ?? "-"}</td><td>${won(r.sales)}</td><td class="${r.profit > 0 ? "plus" : "minus"}">${won(r.profit)}</td></tr>`).join("");
  const until = me.be.recommend ? me.be.until : Number(me.usualClose) + 1;
  const re = me.be2;
  const reLine = !re ? "" : re.recommend
    ? (me.pledged && me.until && re.until < me.until ? `⚠ 재확인: ${re.until}시까지만 남음 → 약속(${me.until}시)보다 일찍 닫기를 권합니다 · 지도 앱 임시 영업시간도 고쳐 주세요` : `재확인: ${re.until}시까지 열면 남습니다(더 남는 돈 ${won(re.total)})`)
    : `⚠ 재확인: 연장하면 손해 — ${me.pledged ? "약속을 했다면 평소 시각에 닫고 지도 앱 임시 영업시간도 지워 주세요" : "평소대로 닫는 게 낫습니다"}`;
  $("#storeResult").hidden = false;
  $("#storeResult").innerHTML = `
    <h2>${esc(me.name)} · 내일 밤 본전선 <span class="note">(전날 15시 예보 기준)</span></h2>
    <div class="verdict">${me.be.recommend ? `🌙 내일 ${me.be.until}시까지 열면 남습니다` : "내일은 평소대로 닫는 게 낫습니다"}</div>
    <div class="note">${me.be.recommend ? `연장으로 더 남는 돈(예상) ${won(me.be.total)}` : "연장 첫 시간부터 인건비·원가를 못 넘김"}</div>
    <table><tr><th>시간</th><th>지수</th><th>예상 매출</th><th>남는 돈</th></tr>${rows}</table>
    <p class="note">예상 매출 = 평소 밤 매출 × 손님 지수 ÷ 100 · 남는 돈 = 예상 매출 × (1 − 원가율) − 인건비 − 기타</p>
    <h3 style="margin-top:14px">${esc(a.label)} 내일 연장 ${a.pledge.count}/${V.min}곳 ${a.pledge.formed ? '<span class="formed">· 성립</span>' : ""}</h3>
    <button id="pledgeBtn" class="primary ${me.pledged ? "off" : ""}">${me.pledged ? "연장 약속 취소" : `내일 연장 (${until}시까지)`}</button>
    ${me.pledged && a.pledge.formed ? `<div class="formed" style="margin-top:8px">지도 앱 '임시 영업시간'에 넣을 문구: 내일 ${me.until || until}:00까지(함께 연장)</div>` : ""}
    <p class="note">${V.deadline}까지 ${V.min}곳이 모이지 않으면 자동 취소 — 혼자 늦게 여는 일은 없습니다. 성립하면 그 결과로 내일 밤 발주·근무를 정하세요.</p>
    ${B ? `<p class="note">이 화면에서 넣고 누른 값은 이 기기 브라우저에만 남고, 대회 제출 배포본은 바뀌지 않습니다.</p>` : ""}
    ${reLine ? `<div class="${reLine.startsWith("⚠") ? "warn" : "note"}" style="margin-top:10px">③ 당일 15시 ${esc(reLine)}</div>` : ""}
    <h3 style="margin-top:14px">다음 날 아침: 어젯밤 9시 이후 매출 넣기</h3>
    <label>실제 매출(원) <input id="salesIn" type="number" min="0" step="10000" value="${me.salesAfter ?? ""}"></label>
    <button id="salesBtn" class="ghost">성적표에 넣기</button>`;
  $("#pledgeBtn").onclick = async () => {
    const before = a.pledge.formed;
    V = await api("/api/pledge", { id: me.id, pledged: !me.pledged, until });
    const now = V.areas.find((x) => x.id === me.area).pledge;
    if (!before && now.formed) toast(`🎉 ${a.label} 약속 성립! 내일 밤 ${now.count}곳이 함께 엽니다`);
    render();
  };
  $("#salesBtn").onclick = async () => { V = await api("/api/sales", { id: me.id, sales: $("#salesIn").value }); toast("성적표에 넣었습니다"); render(); };
}

const mark = (v) => (v == null ? "-" : v ? "✔" : "✖");
const frac = (a, b) => (b ? `${a}/${b}` : "-");
function renderReport() {
  $("#report").innerHTML = V.areas.map((a) => {
    const r = a.report;
    const sum = [["전날 예보(15시)", r.preview], ["당일 재확인(15시)", r.recheck], ["단순 예보(늘 평소 = 100)", r.simple]].map(([n, s]) =>
      `<tr><td>${n}</td><td>${s.judged ? `${s.hits}/${s.judged} (${s.rate}%)` : "-"}</td><td>${frac(s.highRight, s.highSaid)}</td><td>${frac(s.highCaught, s.actualHigh)}</td></tr>`).join("");
    const rows = r.rows.map((x) => `<tr><td>${x.hour}시</td>
      <td>${x.preview ?? "-"} <span class="tag ${x.preview == null ? "none" : bucket(x.preview).key}">${x.pb}</span></td>
      <td>${x.recheck ?? "-"} <span class="tag ${x.recheck == null ? "none" : bucket(x.recheck).key}">${x.rb}</span></td>
      <td>${x.actual ?? "-"} <span class="tag ${x.actual == null ? "none" : bucket(x.actual).key}">${x.ab}</span></td>
      <td>${mark(x.hitP)} / ${mark(x.hitR)}</td></tr>`).join("");
    const mine = V.stores.filter((x) => x.area === a.id && x.salesAfter != null);
    const salesRows = mine.map((x) => {
      const be = x.be2 || x.be;
      const predicted = be.rows.filter((q) => q.hour >= Number(x.usualClose) && q.hour < (x.until || be.until)).reduce((t, q) => t + (q.sales || 0), 0);
      return `<tr><td>${tagName(x)}</td><td>${won(predicted)}</td><td>${won(x.salesAfter)}</td></tr>`;
    }).join("");
    return `<div class="panel">
      <h2>${esc(a.label)} · ${V.night.slice(5)} 하룻밤 성적표</h2>
      <div class="verdict">${r.judged ? `실제 기록 ${r.judged}시간 채점` : "아직 실제 기록 없음 — 그날 21~23시 기록이 들어오면 채워집니다"}</div>
      <table><tr><th>예보</th><th>적중</th><th>'높음' 맞힘</th><th>실제 높음 잡음</th></tr>${sum}</table>
      <table><tr><th>시간</th><th>전날 예보</th><th>재확인</th><th>실제</th><th>판정(전날/재확인)</th></tr>${rows}</table>
      <p class="note">실제 = 그 시간 실시간 도시데이터 인구를 같은 식(평소 대비)으로 계산. 구간이 같으면 맞음(높음 115↑ · 보통 85~114 · 낮음 85↓). 단순 예보는 늘 '보통'이라 '높음'을 미리 잡지 못합니다.</p>
      <p class="note">하룻밤(21~23시) 기록이라 표본이 작습니다 — 시범 운영에서 밤마다 쌓아 누적 공개. 서비스에서는 다음 날 10시에 내지만, 본선은 제출 마감 때문에 12-19 06:30 배포본에 넣었습니다.</p>
      ${salesRows ? `<h3>가게가 넣은 어젯밤 매출</h3><table><tr><th>가게</th><th>예상</th><th>실제</th></tr>${salesRows}</table>` : ""}
    </div>`;
  }).join("");
}

function render() {
  $("#night").textContent = `${V.night.slice(5)}(금) 밤 · 내일 밤 예보 ${t5(V.previewAt)} · 재확인 ${t5(V.madeAt)}`;
  $("#sample").hidden = !V.sample;
  $("#source").textContent = "자료: " + V.source;
  renderMapTab(); renderStoreTab(); renderReport();
}

document.querySelectorAll(".tabs button").forEach((b) => b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.id === "tab-" + b.dataset.tab));
});
$("#storeForm").onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target)); data.id = myId;
  try {
    const s = await api("/api/store", data);
    myId = s.id; localStorage.setItem("moon.store", myId);
    V = await api("/api/state"); render();
    $("#storeResult").scrollIntoView({ behavior: "smooth" });
  } catch (err) { toast(err.message); }
};
$("#reset").onclick = async () => {
  if (!confirm("시연을 처음 상태(예시 가게 8곳)로 되돌릴까요?")) return;
  V = await api("/api/reset", {}); myId = null; localStorage.removeItem("moon.store"); render();
};

// 이번 주·다음 주 밤 달력 (실측 2일 + 시뮬레이션(E))
async function renderCalendar() {
  try {
    const c = await (await fetch("/calendar.json", { cache: "no-store" })).json();
    const cell = (v) => { if (v == null) return `<td class="na">-</td>`; const b = bucket(v); return `<td><span class="tag ${b.key}">${v}</span></td>`; };
    $("#calendar").innerHTML = `<h3>📅 ${esc(c.title)}</h3>
      <table class="caltab"><thead><tr><th>날짜</th>${c.areas.map((a) => `<th>${esc(a)}</th>`).join("")}<th>이유</th></tr></thead><tbody>
      ${c.days.map((d) => `<tr class="${d.kind || "none"}${d.star ? " star" : ""}"><td>${d.star ? "★ " : ""}${d.d}(${d.w})${d.kind === "sim" ? "<sup>E</sup>" : ""}</td>${d.v.map(cell).join("")}<td class="why">${esc(d.why)}</td></tr>`).join("")}
      </tbody></table><div class="note">${esc(c.note)}</div>`;
  } catch { $("#calendar").hidden = true; }
}
renderCalendar();

async function tick() { try { V = await api("/api/state"); render(); } catch (e) { console.error(e); } }
await detectMode();
await tick();
if (!B) setInterval(tick, 5000); // 노트북 서버일 때: 다른 휴대폰에서 누른 약속도 5초 안에 보이게
