/* AZAKEI — 本日の億万長者 results board.
   Visitors: reads the records from the Apps Script web app every few seconds.
   Admin (#admin): adds and removes records with the shared passcode. */
(() => {
"use strict";
const CFG = window.AZAKEI_RANKING || {};
const API = String(CFG.scriptUrl || "").trim();
const DEMO = /[?&]demo\b/.test(location.search);
const PAGE_URL = "https://azakeiten.github.io/azakei-ranking/";
const START = 5, PRIZE = 40, TOP_N = 5, POLL_MS = 7000, REST_PER = 15;
const LAST_YEAR = Math.max(0, Number(CFG.lastYearBest) || 0);

const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }, del(k) { try { localStorage.removeItem(k); } catch (e) {} } };
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
const num = (n) => Number(n).toLocaleString("en-US");
// スタート比: change against the 5 chips everyone starts with
const pct = (c) => Math.round((c - START) / START * 100);
const ratio = (c) => { const p = pct(c); return (p > 0 ? "+" : p < 0 ? "−" : "±") + num(Math.abs(p)) + "%"; };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const clean = (e) => ({ id: String(e.id || ""), name: String(e.name || "").slice(0, 20), chips: Math.max(0, Math.floor(Number(e.chips) || 0)), date: /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : "", createdAt: Number(e.createdAt) || 0 });
const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/* ---------- state ---------- */
let entries = [], known = null, fresh = new Set(), topByDay = {};
let filter = null, userPicked = false;
let isAdmin = location.hash === "#admin";
let pass = ls.get("azakei-pass") || "";
let busy = false, pendingDel = null, lastSig = "", failCount = 0, writeSeq = 0;
let findQ = "", restPage = 0, show = null, introDone = false;

const ranked = (date) => entries.filter(e => date === "all" || e.date === date).sort((a, b) => b.chips - a.chips || a.createdAt - b.createdAt);
const rankOf = (list, e) => list.filter(x => x.chips > e.chips).length + 1;
const latestDate = () => entries.reduce((m, e) => e.date > m ? e.date : m, "");
const liveDay = () => entries.some(e => e.date === today()) ? today() : (latestDate() || today());
const matches = (e) => !!findQ && norm(e.name).includes(norm(findQ));
const allDates = () => { const d = [...new Set(entries.map(e => e.date))].sort(); if (!d.length) d.push(today()); return d; };
const dayLabel = (date) => date === "all" ? "通算" : (allDates().indexOf(date) + 1) + "日目";
// 番号: the order in which the player's record came in that day, like a horse's number on the card
function numbers() {
  const by = {}, out = new Map();
  entries.forEach(e => (by[e.date] = by[e.date] || []).push(e));
  Object.values(by).forEach(l => l.sort((a, b) => a.createdAt - b.createdAt).forEach((e, i) => out.set(e.id, i + 1)));
  return out;
}
const gate = (n) => "g" + (((n - 1) % 8) + 1);
// ER: exhibition record — beats the best mark set before it (last year's, then this year's)
function recordIds() {
  const ids = new Set(); let best = LAST_YEAR;
  entries.slice().sort((a, b) => a.createdAt - b.createdAt).forEach(e => { if (LAST_YEAR && e.chips > best) { ids.add(e.id); best = e.chips; } });
  return ids;
}
function bestBefore(e) { return entries.filter(x => x.createdAt < e.createdAt).reduce((m, x) => Math.max(m, x.chips), LAST_YEAR); }

/* ---------- clock ---------- */
function tick() { const d = new Date(); $("clock").textContent = pad(d.getHours()) + ":" + pad(d.getMinutes()); }
tick(); setInterval(tick, 1000);

/* ---------- QR ---------- */
try { if (window.qrcode) { const q = window.qrcode(0, "M"); q.addData(PAGE_URL); q.make(); $("qr").innerHTML = q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); $("qrPanel").hidden = false; } } catch (e) {}

/* ---------- full screen ---------- */
$("fsBtn").onclick = async (ev) => { ev.currentTarget.blur(); try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); else await document.exitFullscreen(); } catch (e) {} };
document.addEventListener("fullscreenchange", () => { document.body.classList.toggle("fs", !!document.fullscreenElement); $("fsBtn").textContent = document.fullscreenElement ? "全画面を終える" : "全画面"; });

/* ---------- data ---------- */
function apply(list) {
  const prevKnown = known;
  entries = list;
  fresh = prevKnown ? new Set(list.filter(e => !prevKnown.has(e.id)).map(e => e.id)) : new Set();
  known = new Set(list.map(e => e.id));
  if (!userPicked || (filter !== "all" && !list.some(e => e.date === filter))) filter = liveDay();

  let news = null;
  const day = liveDay(), top = ranked(day)[0];
  if (top) {
    const prevTop = topByDay[day];
    if (prevKnown && prevTop && prevTop.id !== top.id && fresh.has(top.id)) news = { type: "lead", n: top.name, v: top.chips, pn: prevTop.name, pv: prevTop.chips, day };
    topByDay[day] = { id: top.id, name: top.name, chips: top.chips };
  }
  if (prevKnown && fresh.size && !news) {
    // ランクイン: someone new made the top 5 (shown only when nothing bigger happened)
    const dl = ranked(day);
    const inTop = dl.slice(0, TOP_N).filter(e => fresh.has(e.id)).sort((a, b) => b.chips - a.chips)[0];
    if (inTop) news = { type: "in", r: rankOf(dl, inTop), n: inTop.name, v: inTop.chips };
  }
  if (prevKnown && fresh.size) {
    const rec = recordIds();
    const hit = list.filter(e => fresh.has(e.id) && rec.has(e.id)).sort((a, b) => b.chips - a.chips)[0];
    if (hit) news = { type: "rec", n: hit.name, v: hit.chips, pb: bestBefore(hit), day: hit.date, pn: news && news.type === "lead" && news.n === hit.name ? news.pn : "" };
  }
  render();
  if (news && !show) flash(news);
}

async function load() {
  if (DEMO) return;
  if (!API) { setStatus("記録の保存先が設定されていません（config.js）。"); return; }
  const seq = writeSeq;
  try {
    const r = await fetch(API + (API.includes("?") ? "&" : "?") + "t=" + Date.now(), { cache: "no-store" });
    const j = await r.json();
    if (!j || !j.ok || !Array.isArray(j.entries)) throw new Error("bad");
    failCount = 0; setStatus("");
    if (seq !== writeSeq) return;
    apply(j.entries.map(clean).filter(e => e.id && e.date));
  } catch (e) { if (++failCount >= 2) setStatus("記録を読み込めません。通信を確認しています。"); }
}
let pollTimer = null;
function schedule() { clearTimeout(pollTimer); pollTimer = setTimeout(async () => { if (!document.hidden) await load(); schedule(); }, POLL_MS); }
document.addEventListener("visibilitychange", () => { if (!document.hidden) { load(); schedule(); } });
function setStatus(t) { $("status").textContent = t; }
function setMsg(t, err) { const m = $("msg"); m.textContent = t; m.className = "msg" + (err ? " err" : ""); }

async function post(body) {
  if (body.action !== "check") writeSeq++;
  if (DEMO) return demoPost(body);
  if (!API) throw { code: "no_api" };
  let r;
  try { r = await fetch(API, { method: "POST", body: JSON.stringify(Object.assign({ pass }, body)) }); } catch (e) { throw { code: "network" }; }
  let j; try { j = await r.json(); } catch (e) { throw { code: "network" }; }
  if (!j.ok) throw { code: j.error || "unknown" };
  return j;
}
function errText(code) {
  return ({
    wrong_pass: "合言葉がちがいます。",
    no_pass_set: "保存先に合言葉が登録されていません（スクリプト プロパティの ADMIN_PASS）。",
    no_name: "名前を入れてください。",
    bad_chips: "枚数を0〜99999の数字で入れてください。",
    bad_date: "日付を選んでください。",
    busy: "ほかの入力を処理中です。もう一度押してください。",
    no_api: "記録の保存先が設定されていません（config.js）。",
    network: "通信できませんでした。電波を確認して、もう一度押してください。"
  })[code] || "保存できませんでした。もう一度押してください。";
}

/* ---------- render ---------- */
function render(force) {
  document.body.classList.toggle("admin-on", isAdmin);
  $("form").hidden = !isAdmin; $("adminBar").hidden = !isAdmin;
  $("passBox").hidden = !!pass; $("entryBox").hidden = !pass; $("forget").hidden = !pass;
  if (show) return;
  const sig = JSON.stringify([entries, filter, isAdmin, !!pass, busy, pendingDel, findQ]);
  if (!force && sig === lastSig) return;
  lastSig = sig;
  const dates = allDates();
  if (!filter || (filter !== "all" && !dates.includes(filter))) filter = dates[dates.length - 1];
  const list = ranked(filter);
  $("sub").textContent = "麻布経済展　" + dayLabel(filter);
  renderDays(dates);
  renderRows(list);
  renderTicker(list);
  renderFind(list);
  fresh = new Set();
}

function renderDays(dates) {
  const nav = $("days"); nav.textContent = ""; nav.hidden = dates.length < 2;
  if (dates.length < 2) return;
  [...dates.map((d, i) => [d, (i + 1) + "日目"]), ["all", "通算"]].forEach(([v, label]) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "day"; b.textContent = label;
    b.setAttribute("aria-pressed", String(v === filter));
    b.onclick = () => { filter = v; userPicked = v !== liveDay(); restPage = 0; render(true); };
    nav.appendChild(b);
  });
}

function marks(e, rec) {
  const box = document.createElement("span"); box.className = "fl";
  if (e.chips > PRIZE) { const m = document.createElement("span"); m.className = "mark"; m.textContent = "景品"; m.title = "41枚以上"; box.appendChild(m); }
  if (rec.has(e.id)) { const m = document.createElement("span"); m.className = "mark er"; m.textContent = "大会新"; m.title = "前回の最高記録を更新"; box.appendChild(m); }
  return box;
}
function cell(cls, text) { const s = document.createElement("span"); s.className = cls; s.textContent = text; return s; }
function numBox(n) { return cell("no " + gate(n), n); }
function ratioCell(c) { return cell("x" + (pct(c) < 0 ? " dn" : ""), ratio(c)); }

function renderRows(list) {
  const box = $("rows"), rec = recordIds(), nos = numbers();
  const before = new Map(); box.querySelectorAll(".row").forEach(el => before.set(el.dataset.id, el.getBoundingClientRect().top));
  box.textContent = "";
  $("empty").hidden = list.length > 0;
  const intro = !introDone && list.length > 0 && !reduced();
  list.slice(0, TOP_N).forEach((e, idx) => {
    const r = rankOf(list, e);
    const li = document.createElement("li");
    li.className = "row" + (r <= 3 ? " m" + r : "") + (fresh.has(e.id) ? " fresh" : "") + (matches(e) ? " found" : "") + (intro ? " intro" : "");
    if (intro) li.style.setProperty("--i", idx);
    li.dataset.id = e.id;
    const nmc = document.createElement("span"); nmc.className = "nmc";
    const tail = marks(e, rec);
    if (isAdmin && pass) tail.appendChild(delButton(e));
    nmc.append(cell("nm", e.name), tail);
    li.append(cell("rk", r), numBox(nos.get(e.id) || 0), nmc, cell("v", num(e.chips)), ratioCell(e.chips));
    box.appendChild(li);
  });
  if (intro) introDone = true;
  if (!reduced()) box.querySelectorAll(".row").forEach(el => {
    const was = before.get(el.dataset.id); if (was == null) return;
    const dy = was - el.getBoundingClientRect().top; if (Math.abs(dy) < 2) return;
    el.animate([{ transform: "translateY(" + dy + "px)" }, { transform: "none" }], { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)" });
  });
  renderRest(list);
}

function renderRest(list) {
  // visitors see the top 5 only; the admin still needs the rest to correct mistakes
  if (!isAdmin) { $("more").hidden = true; return; }
  const rest = list.slice(TOP_N);
  $("more").hidden = !rest.length;
  if (!rest.length) return;
  const pages = Math.ceil(rest.length / REST_PER);
  const hitAt = findQ ? rest.findIndex(matches) : -1;
  if (hitAt >= 0) restPage = Math.floor(hitAt / REST_PER);
  if (restPage >= pages) restPage = 0;
  const from = restPage * REST_PER;
  $("moreHead").textContent = (TOP_N + 1 + from) + "〜" + (TOP_N + Math.min(from + REST_PER, rest.length)) + "位（管理者のみ表示）";
  const pg = $("pager"); pg.hidden = pages < 2; pg.textContent = (restPage + 1) + " / " + pages + "ページ ▸";
  const ol = $("rest"); ol.textContent = "";
  rest.slice(from, from + REST_PER).forEach(e => {
    const li = document.createElement("li"); if (matches(e)) li.className = "found";
    li.append(cell("rk", rankOf(list, e)), cell("nm", e.name), cell("v", num(e.chips)));
    if (isAdmin && pass) li.appendChild(delButton(e)); else li.appendChild(document.createElement("span"));
    ol.appendChild(li);
  });
}
$("pager").addEventListener("click", (ev) => { ev.currentTarget.blur(); restPage++; renderRest(ranked(filter)); });
setInterval(() => { if (show || findQ || document.hidden) return; const l = ranked(filter); if (l.length > TOP_N + REST_PER) { restPage++; renderRest(l); } }, 9000);

/* 市況: the latest records below the top 5 and the day's totals run along the foot of the board */
function renderTicker(list) {
  const run = $("tickerRun"); run.textContent = "";
  const n = list.length;
  $("ticker").hidden = !n;
  if (!n) return;
  const total = list.reduce((s, e) => s + e.chips, 0);
  const items = list.slice(TOP_N).sort((a, b) => b.createdAt - a.createdAt).slice(0, 12).map(e => {
    const s = document.createElement("span"); s.append(e.name + " " + num(e.chips) + " ");
    const em = document.createElement("em"); const p = pct(e.chips);
    em.textContent = (p < 0 ? "▼" : "▲") + ratio(e.chips); if (p < 0) em.className = "dn";
    s.appendChild(em); return s;
  });
  const facts = ["参加 " + num(n) + "人", "チップ合計 " + num(total) + "枚", "景品獲得 " + num(list.filter(e => e.chips > PRIZE).length) + "人"];
  if (LAST_YEAR) facts.push("前回最高 " + num(LAST_YEAR) + "枚");
  items.push(cell("", facts.join("　")));
  const copy = () => items.forEach(s => run.appendChild(s.cloneNode(true)));
  copy();
  const moving = !reduced();
  if (moving) copy(); // two copies so the loop has no seam
  run.classList.toggle("go", moving);
  run.style.setProperty("--dur", Math.max(20, Math.round(run.textContent.length / 2 * 0.28)) + "s");
}

function renderFind(list) {
  const out = $("findResult");
  if (!findQ) { out.textContent = ""; return; }
  const hit = list.filter(matches);
  out.textContent = hit.length ? rankOf(list, hit[0]) + "位　" + hit[0].name + "　" + num(hit[0].chips) + "枚" : "見つかりません";
}
$("findName").addEventListener("input", (ev) => {
  findQ = ev.target.value.trim(); render(true);
  const first = document.querySelector(".row.found, .rest li.found");
  if (first) first.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
});

/* ---------- news: a ランクイン strip on the board, or a 号外 for a new leader or a record ---------- */
let flashTimer = null, extraTimer = null;
function flash(b) {
  if (b.type === "in") {
    const el = $("flash"); el.textContent = "";
    el.append(cell("k", "ランクイン"), cell("s", b.r + "位　" + b.n + "　" + num(b.v) + "枚"));
    el.hidden = false; el.classList.remove("in"); void el.offsetWidth; el.classList.add("in");
    clearTimeout(flashTimer); flashTimer = setTimeout(() => { el.hidden = true; }, 15000);
    return;
  }
  const now = new Date();
  const ex = $("extra"); ex.textContent = "";
  const gx = document.createElement("div"); gx.className = "gx";
  const top = document.createElement("div"); top.className = "gx-top";
  top.append(cell("gx-k", "号外"), cell("gx-d", "麻布経済展　" + dayLabel(b.day) + "　" + now.getHours() + "時" + pad(now.getMinutes()) + "分"));
  const h = document.createElement("div"); h.className = "gx-h";
  const foot = document.createElement("div"); foot.className = "gx-f";
  const bold = (t) => { const x = document.createElement("b"); x.textContent = t; return x; };
  const lead = b.type === "lead";
  h.append(cell("", (lead ? "首位交代　" : "大会新記録　") + b.n + "、"), document.createElement("br"),
    cell("", lead ? b.pn + "を抜く" : b.pn ? b.pn + "を抜いて首位" : "最高記録を更新"));
  foot.append(bold(lead ? "新しい1位" : "新記録"), cell("gx-v", num(b.v)), bold("枚"),
    cell("gx-o", lead ? "これまでの1位　" + b.pn + " " + num(b.pv) + "枚" : "これまでの最高　" + num(b.pb) + "枚"));
  gx.append(top, h, foot); ex.appendChild(gx);
  ex.hidden = false; document.body.classList.add("extra-on");
  ex.classList.remove("in"); void ex.offsetWidth; ex.classList.add("in");
  clearTimeout(extraTimer); extraTimer = setTimeout(closeExtra, 12000);
}
function closeExtra() { $("extra").hidden = true; document.body.classList.remove("extra-on"); }
$("flash").addEventListener("click", () => { $("flash").hidden = true; });
$("extra").addEventListener("click", closeExtra);

function delButton(e) {
  const del = document.createElement("button"); del.type = "button"; del.className = "del"; del.disabled = busy;
  const armed = pendingDel === e.id;
  del.textContent = armed ? "本当に取消" : "取消";
  if (armed) del.classList.add("confirm");
  del.onclick = async () => {
    if (pendingDel !== e.id) { pendingDel = e.id; render(true); setTimeout(() => { if (pendingDel === e.id) { pendingDel = null; render(true); } }, 4000); return; }
    pendingDel = null; busy = true; render(true);
    try { await post({ action: "delete", id: e.id }); entries = entries.filter(x => x.id !== e.id); if (known) known.delete(e.id); setMsg(e.name + " さんの記録を取り消しました"); }
    catch (err) { setMsg(errText(err.code), true); if (err.code === "wrong_pass") forget(); }
    busy = false; render(true);
  };
  return del;
}

/* ---------- 結果発表: rows come on from 5th to 1st, then the 確定 lamp and the winner's plate ---------- */
function lamps(final) { $("live").classList.toggle("on", !final); $("fixed").classList.toggle("on", final); }
function startShow() {
  if (show || !ranked(filter).length) return;
  render(true);
  $("flash").hidden = true; closeExtra();
  document.body.classList.add("final");
  lamps(true);
  const rows = [...document.querySelectorAll("#rows .row")];
  rows.forEach(r => r.classList.add("wait"));
  const ctl = document.createElement("div"); ctl.className = "show-ctl";
  ctl.innerHTML = '<span>スペースキーかクリックで次へ</span><button class="btn" type="button" data-a="next">次へ</button><button class="btn" type="button" data-a="auto">自動</button><button class="btn" type="button" data-a="end">終了</button>';
  $("empty").after(ctl);
  ctl.addEventListener("click", (ev) => { const a = ev.target.dataset && ev.target.dataset.a; if (ev.target.blur) ev.target.blur(); if (a === "next") revealNext(); else if (a === "auto") toggleAuto(); else if (a === "end") endShow(); });
  show = { rows, list: ranked(filter), ctl, next: rows.length - 1, auto: false, timer: null, busy: false };
  $("showBtn").textContent = "発表を終える";
}
function revealNext() {
  if (!show || show.busy) return;
  const i = show.next;
  if (i < 0) { endShow(); return; }
  show.next--;
  const row = show.rows[i], e = show.list[i];
  const go = () => {
    row.classList.remove("wait"); row.classList.add("enter");
    show.busy = false;
    if (i === 0) {
      show.ctl.querySelector('[data-a="next"]').textContent = "速報に戻る";
      setTimeout(() => { if (show) winnerCard(e, show.list); }, reduced() ? 0 : 1400);
    }
  };
  if (i === 0 && !reduced()) { show.busy = true; setTimeout(go, 1200); } else go();
}
function toggleAuto() {
  if (!show) return;
  show.auto = !show.auto;
  show.ctl.querySelector('[data-a="auto"]').textContent = show.auto ? "止める" : "自動";
  const step = () => {
    if (!show || !show.auto || show.next < 0) return;
    const before = show.next; revealNext();
    const wait = before - 1 === 0 ? 3500 : before - 1 <= 2 ? 2800 : 1400;
    if (show && show.next >= 0) show.timer = setTimeout(step, wait);
  };
  if (show.auto) step(); else clearTimeout(show.timer);
}
/* 優勝: the leader's yellow plate fills the whole board, the rest of the top 5 along the foot */
function winnerCard(e, list) {
  closeWinner();
  const nos = numbers();
  const w = document.createElement("div"); w.className = "winner"; w.id = "winner"; w.setAttribute("role", "dialog"); w.setAttribute("aria-label", "優勝");
  const frame = document.createElement("div"); frame.className = "frame";
  frame.appendChild($("frame").querySelector(".stripe").cloneNode(true));
  const board = document.createElement("div"); board.className = "board";
  const head = document.createElement("div"); head.className = "b-head";
  const t = document.createElement("div"); t.className = "b-title";
  t.append(cell("w-t", "本日の億万長者"), cell("b-sub", "麻布経済展　" + dayLabel(filter) + "　最終結果"));
  head.append(t, cell("lamp fix on", "確定"));
  const plate = document.createElement("div"); plate.className = "w-plate";
  const l = document.createElement("div"); l.className = "w-l"; l.append(cell("", "優勝"), numBox(nos.get(e.id) || 0));
  const mid = document.createElement("div");
  const n = document.createElement("h2"); n.className = "w-n"; n.textContent = e.name;
  mid.append(n, cell("w-x", "スタート5枚から " + ratio(e.chips)));
  plate.append(l, mid, cell("w-v", num(e.chips)));
  board.append(head, plate);
  const rest = list.slice(1, TOP_N);
  if (rest.length) {
    const r = document.createElement("div"); r.className = "w-rest";
    rest.forEach(x => {
      const s = document.createElement("span");
      const i = document.createElement("i"); i.textContent = rankOf(list, x) + "着";
      const b = document.createElement("b"); b.textContent = num(x.chips);
      s.append(i, x.name, b); r.appendChild(s);
    });
    board.appendChild(r);
  }
  frame.appendChild(board); w.appendChild(frame);
  w.addEventListener("click", closeWinner);
  document.body.appendChild(w);
}
function closeWinner() { const w = $("winner"); if (w) w.remove(); }

function endShow() {
  if (!show) return;
  closeWinner();
  clearTimeout(show.timer); show.ctl.remove(); show = null;
  document.body.classList.remove("final");
  lamps(false);
  $("flash").hidden = true;
  $("showBtn").textContent = "結果発表";
  render(true);
}
$("showBtn").onclick = (ev) => { ev.currentTarget.blur(); if (show) endShow(); else startShow(); };
document.addEventListener("keydown", (ev) => {
  if (!show || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test((ev.target && ev.target.tagName) || "")) return;
  if (ev.key === " " || ev.key === "Enter" || ev.key === "ArrowRight") { ev.preventDefault(); revealNext(); }
  else if (ev.key === "Escape") endShow();
  else if (ev.key === "a" || ev.key === "A") toggleAuto();
});

/* ---------- admin ---------- */
$("date").value = today();
document.querySelectorAll(".step").forEach(b => b.onclick = () => { const el = $("chips"); el.value = Math.max(0, (parseInt(el.value, 10) || 0) + Number(b.dataset.step)); });
function forget() { pass = ""; ls.del("azakei-pass"); render(true); }
$("forget").onclick = () => { forget(); setMsg("この端末から合言葉を消しました。"); };
$("passBtn").onclick = async () => {
  const p = $("pass").value.trim(); if (!p) return setMsg("合言葉を入れてください。", true);
  $("passBtn").disabled = true; const keep = pass; pass = p;
  try { await post({ action: "check" }); ls.set("azakei-pass", p); $("pass").value = ""; setMsg("入力できます。"); render(true); $("name").focus(); }
  catch (err) { pass = keep; setMsg(errText(err.code), true); }
  $("passBtn").disabled = false;
};
$("pass").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); $("passBtn").click(); } });
$("form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (busy || !pass) return;
  const name = $("name").value.trim(), chips = parseInt($("chips").value, 10), date = $("date").value;
  if (!name) return setMsg(errText("no_name"), true);
  if (!Number.isFinite(chips) || chips < 0 || chips > 99999) return setMsg(errText("bad_chips"), true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setMsg(errText("bad_date"), true);
  busy = true; $("submit").disabled = true; setMsg("送信しています…");
  try {
    const j = await post({ action: "add", name, chips, date });
    const e = clean(j.entry);
    filter = e.date; userPicked = e.date !== liveDay();
    apply(entries.concat([e]));
    setMsg(e.name + "　" + e.chips + "枚　" + rankOf(ranked(e.date), e) + "位で記録しました");
    $("name").value = ""; $("chips").value = START; $("name").focus();
  } catch (err) { setMsg(errText(err.code), true); if (err.code === "wrong_pass") forget(); }
  busy = false; $("submit").disabled = false; render(true);
});
window.addEventListener("hashchange", () => { isAdmin = location.hash === "#admin"; render(true); });

/* ---------- demo (?demo) ---------- */
let demoList = [];
function demoPost(body) {
  if (body.action === "check") return Promise.resolve({ ok: true });
  if (body.action === "add") { const e = { id: "d" + Date.now().toString(36), name: body.name, chips: body.chips, date: body.date, createdAt: Date.now() }; demoList.push(e); return Promise.resolve({ ok: true, entry: e }); }
  if (body.action === "delete") { demoList = demoList.filter(e => e.id !== body.id); return Promise.resolve({ ok: true }); }
  return Promise.resolve({ ok: false });
}
if (DEMO) {
  const now0 = Date.now(), y = new Date(now0 - 86400000);
  const yesterday = y.getFullYear() + "-" + pad(y.getMonth() + 1) + "-" + pad(y.getDate());
  const main = [["たろう", 96], ["はなこ", 86], ["けんた", 64], ["ゆうき", 41], ["さくら", 33], ["そうま", 28], ["りん", 22], ["はると", 18], ["あおい", 15], ["みなと", 12], ["ひなた", 9], ["こはる", 7], ["いつき", 3]];
  main.forEach(([n, c], i) => demoList.push({ id: "s" + i, name: n, chips: c, date: today(), createdAt: now0 - (215 - i * 13) * 60000 }));
  ["ゆず", "そうた", "ひかり", "だいち", "まな", "こうき", "あかり", "しょう", "ゆい", "たくみ", "のぞみ", "りく", "ここな", "はやと", "えま", "かずき", "みゆ", "けい"].forEach((n, i) => demoList.push({ id: "f" + i, name: n, chips: [14, 11, 10, 9, 8, 8, 7, 6, 6, 5, 5, 4, 4, 3, 2, 2, 1, 0][i], date: today(), createdAt: now0 - (200 - i * 9) * 60000 }));
  [["そら", 88], ["れん", 54], ["ゆな", 31], ["かい", 12], ["めい", 6]].forEach(([n, c], i) => demoList.push({ id: "y" + i, name: n, chips: c, date: yesterday, createdAt: now0 - 86400000 - i * 1800000 }));
  apply(demoList.slice());
  setTimeout(() => { demoList.push({ id: "s-mid", name: "みお", chips: 52, date: today(), createdAt: Date.now() }); apply(demoList.slice()); }, 4000);
  setTimeout(() => { demoList.push({ id: "s-new", name: "ゆいと", chips: Math.max(LAST_YEAR + 12, 132), date: today(), createdAt: Date.now() }); apply(demoList.slice()); }, 9000);
} else {
  render(true);
  load().then(schedule);
}
})();
