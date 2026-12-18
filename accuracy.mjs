// 서울시 12시간 인구 예측 정확도 — 10분 수집 기록(~/seoul_citydata/*_<상권>.jsonl)으로
// 예측(FCST_PPLTN 구간 가운데 값) vs 그 시각 실제(ppl_min~max 가운데 값, ±10분 안 가장 가까운 기록)의 평균 절대 오차율(%).
// 손님 지수의 정확도가 아니라, 지수의 재료인 '예측 인구'의 정확도. 견본: docs/공모전/서울야간경제_본선/시연/fcst_err.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mid = (a, b) => (Number(a) + Number(b)) / 2;
const ts = (s) => Date.parse(String(s).replace(" ", "T") + ":00+09:00");
export const LEADS = [1, 3, 6, 12];

// rows: 한 상권의 기록 줄들 → { n, leads: {1: {n, err}, …} }
export function accuracyOf(rows) {
  const seen = new Set();
  const uniq = rows.filter((r) => r.time && !seen.has(r.time) && seen.add(r.time)); // 같은 자료 시각이 두 번 수집되면 한 번만
  const act = uniq.map((r) => ({ t: ts(r.time), v: mid(r.ppl_min, r.ppl_max) })).filter((a) => a.v > 0).sort((a, b) => a.t - b.t);
  const near = (t) => { let b = null; for (const a of act) if (Math.abs(a.t - t) <= 10 * 60e3 && (!b || Math.abs(a.t - t) < Math.abs(b.t - t))) b = a; return b; };
  const by = {};
  for (const r of uniq) {
    const t0 = ts(r.time);
    for (const f of r.fcst || []) {
      const t = ts(f.FCST_TIME), a = near(t);
      if (!a) continue;
      const lead = Math.round((t - t0) / 36e5);
      (by[lead] ||= []).push(Math.abs(mid(f.FCST_PPLTN_MIN, f.FCST_PPLTN_MAX) - a.v) / a.v);
    }
  }
  const leads = {};
  for (const L of LEADS) if (by[L]?.length) leads[L] = { n: by[L].length, err: Math.round(1000 * by[L].reduce((s, v) => s + v, 0) / by[L].length) / 10 };
  return { n: Object.values(by).reduce((s, x) => s + x.length, 0), leads, from: act[0]?.t, to: act.at(-1)?.t };
}

const kst = (t) => new Date(t + 9 * 36e5).toISOString().slice(5, 16).replace("T", " ");
export function fcstAccuracy(cfg, dir = path.join(os.homedir(), "seoul_citydata")) {
  if (!fs.existsSync(dir)) return null;
  const areas = {};
  let from = Infinity, to = -Infinity;
  for (const a of cfg.areas) {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(`_${a.name}.jsonl`)).sort();
    const rows = files.flatMap((f) => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }));
    const r = accuracyOf(rows);
    if (!r.n) continue;
    areas[a.id] = { label: a.label, n: r.n, leads: r.leads };
    from = Math.min(from, r.from); to = Math.max(to, r.to);
  }
  if (!Object.keys(areas).length) return null;
  return { from: kst(from), to: kst(to), leads: LEADS, areas };
}
