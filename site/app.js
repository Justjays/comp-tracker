"use strict";
const LISTS = {
  comp: { name: "Completionist", page: "Completionist Cape (achievement)/Breakdown" },
  trim: { name: "Trimmed", page: "Trimmed Completionist Cape (achievement)/Breakdown" },
  mqc:  { name: "Master Quest", page: "Master Quest Cape (achievement)" }
};
/* Runs on a wiki list page and copies the rows the wiki has marked as completed. */
const BOOKMARK = "javascript:(()=>{const q=s=>[...document.querySelectorAll(s)];const i=q('tr.wikisync-completed[data-rowid]').map(r=>r.dataset.rowid);if(!i.length){alert('Press Look up on the wiki list first.');return}const o=q('table.achievements-table tr[data-rowid]:not(.wikisync-completed)').map(r=>{const t=r.closest('table');const b=[...r.querySelectorAll('li')].filter(l=>l.closest('table')===t).map(l=>{const c=l.cloneNode(true);c.querySelectorAll('ul,ol,table').forEach(n=>n.remove());return c.querySelector('.qc-complete')?'1':'0'}).join('');return b.includes('1')?r.dataset.rowid+'='+b:''}).filter(Boolean);location.href='" + location.origin + "/#import='+encodeURIComponent('COMP:'+i.join(',')+(o.length?';'+o.join(','):''))})()";
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let state = { done: {}, notes: {}, rsn: "Jaybear", player: null, parts: {}, custom: {}, sections: {} };
let lists = {}, view = "home", openCats = new Set(), openReqs = new Set(), filter = "todo", find = "", saveTimer;

/* Make wiki HTML safe to show, and point links and pictures at the right place. */
function clean(root) {
  root.querySelectorAll("script,style,iframe,object,embed,form,input,button,link,meta,base,svg").forEach(n => n.remove());
  root.querySelectorAll("*").forEach(n => {
    [...n.attributes].forEach(a => { if (/^on/i.test(a.name) || a.name === "srcset" || a.name === "style" && /url\s*\(|position/i.test(a.value)) n.removeAttribute(a.name); });
  });
  root.querySelectorAll("img").forEach(i => { const s = i.getAttribute("src") || ""; if (s.startsWith("/")) i.setAttribute("src", "https://runescape.wiki" + s); });
  root.querySelectorAll("a[href]").forEach(a => {
    const h = a.getAttribute("href");
    if (h.startsWith("#")) { a.removeAttribute("href"); return; }
    if (h.startsWith("/w/") && !/^\/w\/(File|Special):/.test(h)) {
      let t = h.slice(3).split("#")[0];
      try { t = decodeURIComponent(t); } catch (e) {}
      a.dataset.wiki = t.replace(/_/g, " "); a.setAttribute("href", "#"); return;
    }
    const full = h.startsWith("//") ? "https:" + h : h.startsWith("/") ? "https://runescape.wiki" + h : h;
    if (!/^https?:/i.test(full)) { a.removeAttribute("href"); return; }
    a.setAttribute("href", full); a.target = "_blank"; a.rel = "noopener noreferrer";
  });
  return root;
}
const parseDoc = html => new DOMParser().parseFromString(html, "text/html");

/* Turn a wiki achievement page into a list of requirements. */
function parseList(html) {
  const doc = parseDoc(html), out = [];
  doc.querySelectorAll("table.achievements-table").forEach(table => {
    let node = table, cat = "";
    while (node && !cat) {
      for (let s = node.previousElementSibling; s; s = s.previousElementSibling) {
        const h = s.matches("h2,h3,h4") ? s : s.matches(".mw-heading") ? s.querySelector("h2,h3,h4") : null;
        if (h) { cat = h.textContent.trim(); break; }
      }
      node = node.parentElement;
    }
    const heads = [...table.querySelector("tr").children].map(c => c.textContent.trim());
    const col = n => heads.indexOf(n);
    table.querySelectorAll("tr[data-rowid]").forEach(tr => {
      const c = tr.children, name = c[col("Name")], reqCell = c[col("Requirements")];
      if (!name) return;
      const bare = reqCell ? reqCell.cloneNode(true) : doc.createElement("td");
      bare.querySelectorAll("table,.achievement-req-or").forEach(n => n.remove()); // ironman-only and either/or parts
      const link = name.querySelector("a[href^='/w/']");
      let title = name.textContent.trim();
      if (link) try { title = decodeURIComponent(link.getAttribute("href").slice(3)).replace(/_/g, " "); } catch (e) {}
      const sub = col("Subcategory") > -1 ? c[col("Subcategory")].textContent.trim() : "";
      out.push({
        id: tr.dataset.rowid, name: name.textContent.trim(), title,
        cat: cat && cat !== "Achievements" ? cat : (sub !== "N/A" && sub) || (col("Category") > -1 && c[col("Category")].textContent.trim()) || "Other",
        sub: sub === "N/A" ? "" : sub,
        desc: col("Description") > -1 ? c[col("Description")].textContent.trim() : "",
        reqHtml: reqCell ? clean(reqCell.cloneNode(true)).innerHTML : "",
        parts: cellParts(reqCell),
        skills: [...bare.querySelectorAll(".skillreq[data-skill]")].map(s => [s.dataset.skill, +s.dataset.level]),
        quests: [...bare.querySelectorAll("[data-quest]")].map(s => s.dataset.quest)
      });
    });
  });
  return out;
}

/* Every bullet in a requirement cell is a part that can be ticked. Order matches the live wiki page. */
function cellParts(cell) {
  if (!cell) return [];
  const table = cell.closest("table");
  return [...cell.querySelectorAll("li")].filter(li => li.closest("table") === table).map(li => {
    const copy = li.cloneNode(true);
    copy.querySelectorAll("ul,ol,table").forEach(n => n.remove());
    let depth = 0;
    for (let n = li.parentElement; n && n !== cell; n = n.parentElement) if (n.tagName === "LI") depth++;
    const skill = copy.querySelector(".skillreq[data-skill]"), quest = copy.querySelector("[data-quest]");
    const label = skill ? `${skill.dataset.level} ${skill.dataset.skill}` : copy.textContent.replace(/\s+/g, " ").trim();
    return { label, depth, skill: skill ? [skill.dataset.skill, +skill.dataset.level] : null, quest: quest ? quest.dataset.quest : null };
  });
}
const realPart = x => x.label && x.label !== "None" && !/^See\b/.test(x.label);
/* Rows of the tables on a requirement's own wiki page (collections, books, area sets). */
function pageParts(html) {
  const out = [];
  parseDoc(html).querySelectorAll("table.wikitable").forEach(table => {
    if (/infobox|navbox|messagebox|userstats/.test(table.className)) return;
    table.querySelectorAll("tr").forEach(tr => {
      if (tr.closest("table") !== table || !tr.querySelector("td")) return;
      const words = [...tr.children].map(c => c.textContent.replace(/\s+/g, " ").trim()).filter(t => t && !/^[\d,.%x\s-]+$/.test(t));
      if (words.length) out.push(words.slice(0, 2).join(": ").slice(0, 110));
    });
  });
  return [...new Set(out)];
}
async function loadSections(r) {
  if (state.sections[r.id]) return;
  const got = await api("/api/page?title=" + encodeURIComponent(r.title)).catch(() => ({ error: 1 }));
  if (got.error) return;
  state.sections[r.id] = pageParts(got.html); save(); redrawReq(r.id);
}
function partsOf(r) {
  const seen = new Set(), all = [];
  const add = (x, kind) => { if (!seen.has(x.label)) { seen.add(x.label); all.push({ ...x, kind }); } };
  r.parts.filter(realPart).forEach(x => add(x, "wiki"));
  (state.sections[r.id] || []).forEach(label => add({ label, depth: 0 }, "page"));
  (state.custom[r.id] || []).forEach(label => add({ label, depth: 0 }, "mine"));
  return all;
}
function partDone(r, x, p) {
  if (state.done[r.id] || state.parts[r.id + "|" + x.label] || ach().names.has(normName(x.label))) return true;
  if (!p) return false;
  if (x.quest) return p.quests[x.quest.toLowerCase()] === true;
  return !!(x.skill && p.levels[x.skill[0].toLowerCase()] >= x.skill[1]);
}
let showDoneParts = false;
function partsHtml(r, p) {
  const all = partsOf(r), done = all.filter(x => partDone(r, x, p)).length;
  const shown = showDoneParts ? all : all.filter(x => !partDone(r, x, p));
  return `<div class="parts" data-parts="${r.id}">
  ${all.length ? `<div class="row parts-head"><b>Checklist: ${done} of ${all.length}</b><button type="button" class="btn small" data-act="showParts">${showDoneParts ? "Hide finished" : "Show finished"}</button></div>
  <div class="partlist">${shown.map(x => `<label style="margin-left:${x.depth * 18}px"><input type="checkbox" data-part="${esc(r.id + "|" + x.label)}" ${partDone(r, x, p) ? "checked" : ""}><span>${esc(x.label)}</span></label>`).join("") || `<p class="muted small">Every part is ticked.</p>`}</div>` : ""}
  <form class="row addpart" data-add="${r.id}"><input type="text" placeholder="Add your own step" maxlength="110" aria-label="Add your own step"><button class="btn small">Add</button></form></div>`;
}
function findReq(id) { for (const l of Object.values(lists)) { const r = (l.items || []).find(x => x.id === id); if (r) return r; } }
function redrawReq(id) { const box = document.querySelector(`[data-parts="${id}"]`), r = findReq(id); if (box && r) box.outerHTML = partsHtml(r, playerInfo()); }
/* One-time import: a string of 1s and 0s per requirement, one for each part in wiki order. */
function applyPending() {
  const pending = state.pendingParts;
  if (!pending || Object.values(lists).some(l => !l.items)) return;
  let n = 0;
  Object.entries(pending).forEach(([id, bits]) => {
    const r = findReq(id);
    if (!r) return;
    const table = r.parts.length;
    if (table !== bits.length) console.warn("Part count differs for", r.name, table, bits.length);
    else r.parts.forEach((x, i) => { if (bits[i] === "1") { state.parts[id + "|" + x.label] = true; n++; } });
  });
  delete state.pendingParts; save();
  console.log(`Imported ${n} parts`);
}

async function loadList(key, fresh) {
  const got = await api(`/api/page?title=${encodeURIComponent(LISTS[key].page)}&age=${fresh ? 0 : 86400}`);
  if (got.error) { lists[key] = { error: got.error }; return; }
  const items = parseList(got.html);
  lists[key] = items.length ? { items, at: got.at, stale: got.stale, consider: parseConsider(got.html) } : { error: "The wiki page layout changed, so no requirements were found." };
}

/* ---------- planning: the wiki's "Considerations" (what to start early) ---------- */
const GROUPS = { "Time gated": ["gated", "Time gated"], "Time heavy": ["heavy", "Long grind"], "Minigames & team based activities": ["group", "Group"], "Farming": ["farm", "Farming"] };
function parseConsider(html) {
  const d = parseDoc(html), h = [...d.querySelectorAll("h2")].find(x => /consideration/i.test(x.textContent)), out = [];
  if (!h) return out;
  let n = (h.closest(".mw-heading") || h).nextElementSibling, group = "";
  while (n && !(n.matches("h2") || n.querySelector(":scope > h2"))) {
    const sub = n.matches("h3") ? n : n.querySelector(":scope > h3");
    if (sub) group = sub.textContent.replace(/\[edit.*$/, "").trim();
    if (n.tagName === "TABLE" && GROUPS[group]) [...n.rows].slice(1).forEach(r => {
      const c = [...r.cells].map(x => x.textContent.replace(/\s+/g, " ").trim());
      if (c[0]) out.push({ group: GROUPS[group][0], name: c[0].replace(/ \(achievement\)$/, ""), type: c[1] === "N/A" ? "" : c[1], note: c[2] === "N/A" ? "" : c[2] });
    });
    n = n.nextElementSibling;
  }
  return out;
}
const lower = s => s.toLowerCase();
function considerList() { return (lists.comp && lists.comp.consider) || []; }
function considerState(c, p) {
  const name = lower(c.name);
  for (const l of Object.values(lists)) for (const r of (l.items || [])) if (lower(r.name) === name) return { item: r, done: isDone(r, p) };
  for (const r of ((lists.comp && lists.comp.items) || [])) for (const x of partsOf(r)) if (lower(x.label).includes(name)) return { item: r, done: partDone(r, x, p) };
  return { item: null, done: !!(state.planDone || {})[c.name] };
}
function tagFor(r) { const c = considerList().find(c => lower(c.name) === lower(r.name)); return c ? GROUPS[Object.keys(GROUPS).find(k => GROUPS[k][0] === c.group)] : null; }
let planTab = "gated";
function planCard(p) {
  const all = considerList(); if (!all.length) return `<section class="card plan"><h2>Start these now</h2><p class="muted">Loading the wiki's list of slow requirements…</p></section>`;
  const rows = all.map(c => ({ c, ...considerState(c, p) }));
  const left = g => rows.filter(x => x.c.group === g && !x.done).length;
  const shown = rows.filter(x => x.c.group === planTab && !x.done);
  return `<section class="card plan" id="plan"><h2>Start these now</h2>
  <p class="muted small">The wiki flags these as slow: they're locked behind timers, take months, need other players, or need crops to grow. Starting them early saves weeks at the end.</p>
  <div class="seg" role="group" aria-label="Kind">${Object.values(GROUPS).map(([k, n]) => `<button class="${planTab === k ? "on" : ""}" data-plantab="${k}">${n}<span class="cnt">${left(k)}</span></button>`).join("")}</div>
  ${shown.length ? `<ul class="planlist">${shown.map(({ c, item }) => `<li>${item ? `<button class="pl" data-goto="${Object.keys(lists).find(k => (lists[k].items || []).includes(item))}:${item.id}">` : `<button class="pl" data-plan="${esc(c.name)}" aria-label="Mark ${esc(c.name)} done"><i class="tick"></i>`}
    <span><b>${esc(c.name)}</b>${c.type ? `<span class="muted small">${esc(c.type)}</span>` : ""}${c.note ? `<span class="note small">${esc(c.note.length > 110 ? c.note.slice(0, 108) + "…" : c.note)}</span>` : ""}</span></button></li>`).join("")}</ul>` : `<p class="muted">Nothing left in this group.</p>`}</section>`;
}

/* ---------- daily and weekly routine ---------- */
const ROUTINE = [
  { id: "pof", name: "Player-owned Farm", every: "day", note: "Collect produce, breed and sell", for: ["Bean There, Done That"] },
  { id: "ranch", name: "Ranch Out of Time", every: "day", note: "Collect beans and breed dinosaurs", for: ["Bean There, Done That, Got the Postcard"] },
  { id: "ports", name: "Player-owned Ports", every: "day", note: "Send your ships out again", for: ["Trip to the East", "Walking the Reef"] },
  { id: "invent", name: "Invention tasks", every: "half", note: "New tasks at 00:00 and 12:00 game time", for: ["Invention Gives Me the Blues"] },
  { id: "misc", name: "Managing Miscellania", every: "day", note: "Top up the coffer", for: ["A Periodic Table"] },
  { id: "farm", name: "Farm run", every: "day", note: "Trees, fruit trees and special patches", group: "farm" },
  { id: "penguins", name: "Penguin Hide and Seek", every: "week", note: "Spot all the penguins", for: ["From Ardougne with Love"] },
  { id: "herby", name: "Herby Werby", every: "week", note: "Once per weekly reset", for: ["Bag of Herbs"] }
];
/* Game time is UTC. Days reset at 00:00, weeks on Wednesday at 00:00. */
function lastReset(every, now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (every === "half" && now.getUTCHours() >= 12) d.setUTCHours(12);
  if (every === "week") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 4) % 7));
  return d.getTime();
}
const nextReset = every => lastReset(every) + (every === "half" ? 12 : every === "week" ? 168 : 24) * 3600e3;
const until = t => { const m = Math.max(0, Math.round((t - Date.now()) / 60000)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`; };
function routineHtml(p) {
  const all = considerList();
  const needed = r => r.group ? all.some(c => c.group === r.group && !considerState(c, p).done)
    : !all.length || r.for.some(n => { const c = all.find(c => lower(c.name) === lower(n)); return !c || !considerState(c, p).done; });
  const rows = ROUTINE.filter(needed), done = r => (state.routine || {})[r.id] >= lastReset(r.every);
  const left = rows.filter(r => !done(r)).length;
  return `<h2>Today's routine</h2><p class="muted small">${rows.length ? `${left ? `${left} left this reset.` : "All done for now."} Next daily reset in ${until(nextReset("day"))}, weekly in ${until(nextReset("week"))}.` : "None of your remaining requirements need a routine."}</p>
  <ul class="routine">${rows.map(r => `<li class="${done(r) ? "did" : ""}"><button data-routine="${r.id}" aria-pressed="${done(r)}"><i class="tick"></i><span><b>${r.name}</b><span class="muted small">${r.note}</span></span><em>${done(r) ? `Again in ${until(nextReset(r.every))}` : { day: "Daily", half: "Twice a day", week: "Weekly" }[r.every]}</em></button></li>`).join("")}</ul>`;
}

/* ---------- requirement changes after game updates ---------- */
function checkChanges() {
  state.known = state.known || {};
  const added = [], removed = [];
  for (const [k, l] of Object.entries(lists)) {
    if (!l.items) continue;
    const now = Object.fromEntries(l.items.map(r => [r.id, r.name])), was = state.known[k];
    if (was) { for (const id in now) if (!was[id]) added.push({ k, id, name: now[id] }); for (const id in was) if (!now[id]) removed.push({ k, name: was[id] }); }
    state.known[k] = now;
  }
  if (added.length || removed.length) {
    const c = state.changes || { added: [], removed: [] };
    state.changes = { at: Date.now(), added: [...c.added, ...added], removed: [...c.removed, ...removed] };
  }
  save();
}
function changesHtml() {
  const c = state.changes; if (!c || (!c.added.length && !c.removed.length)) return "";
  return `<section class="notice"><div><h2>The requirements changed</h2>
  <p class="muted small">Since ${new Date(c.at).toLocaleDateString()}, the wiki lists ${c.added.length ? `${c.added.length} new` : ""}${c.added.length && c.removed.length ? " and " : ""}${c.removed.length ? `${c.removed.length} removed` : ""}. Jagex has given grace periods for new requirements before, so check the update news for a deadline.</p>
  <ul>${c.added.map(a => `<li><span class="pill count">New</span><button class="linkish" data-goto="${a.k}:${a.id}">${esc(a.name)}</button> <span class="muted small">${LISTS[a.k].name}</span></li>`).join("")}${c.removed.map(a => `<li><span class="pill">Removed</span>${esc(a.name)} <span class="muted small">${LISTS[a.k].name}</span></li>`).join("")}</ul></div>
  <button class="btn small" data-act="dismissChanges">Got it</button></section>`;
}

/* ---------- progress over time ---------- */
function recordHistory(p) {
  if (!["comp", "trim", "mqc"].every(k => lists[k] && lists[k].items)) return;
  const day = new Date().toLocaleDateString("en-CA"), pt = { d: day };
  for (const k of ["comp", "trim", "mqc"]) { const g = progress(k, p); pt[k] = Math.round(1000 * g.done / g.total) / 10; pt[k + "N"] = g.done; }
  const h = state.history = (state.history || []).filter(x => x.d !== day);
  const last = h[h.length - 1]; h.push(pt); if (h.length > 365) h.splice(0, h.length - 365);
  if (!last || last.comp !== pt.comp || last.trim !== pt.trim || last.mqc !== pt.mqc || last.compN !== pt.compN) save();
}
function historyHtml() {
  const h = state.history || [], lines = [["comp", "#d9b45a"], ["trim", "#e07a5f"], ["mqc", "#a9b4c2"]];
  if (!h.length) return "";
  const vals = h.flatMap(x => [x.comp, x.trim, x.mqc]), lo = Math.max(0, Math.floor(Math.min(...vals) - 3)), hi = Math.min(100, Math.ceil(Math.max(...vals) + 3));
  const W = 600, H = 170, X = i => h.length === 1 ? W / 2 : 8 + i * (W - 16) / (h.length - 1), Y = v => H - 14 - (v - lo) / (hi - lo || 1) * (H - 30);
  const first = h[0], last = h[h.length - 1], gain = k => Math.round((last[k] - first[k]) * 10) / 10;
  return `<section class="card trend"><h2>Progress over time</h2>
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Completion over time">${[lo, (lo + hi) / 2, hi].map(v => `<line x1="0" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${W}" y="${Y(v) - 3}" class="gt">${Math.round(v)}%</text>`).join("")}
  ${lines.map(([k, c]) => `<polyline fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${h.map((x, i) => `${X(i)},${Y(x[k])}`).join(" ")}"/><circle cx="${X(h.length - 1)}" cy="${Y(last[k])}" r="4" fill="${c}"/>`).join("")}</svg>
  <div class="legendrow">${lines.map(([k, c]) => `<span><i style="background:${c}"></i>${LISTS[k].name} ${last[k]}%${h.length > 1 ? ` <em class="${gain(k) > 0 ? "up" : ""}">${gain(k) > 0 ? "+" : ""}${gain(k)}</em>` : ""}</span>`).join("")}</div>
  <p class="muted small">${h.length > 1 ? `Since ${new Date(first.d + "T12:00").toLocaleDateString()}. One point per day you open the tracker.` : "Your chart starts today. A point is added each day you open the tracker."}</p></section>`;
}

/* ---------- quest path: remaining quests in an order you can do them ---------- */
const questReqs = {};   // title -> { quests: [direct prerequisite titles], skills: [[skill, level]] }, read from each quest's wiki page
async function loadQuestReqs(titles) {
  const todo = titles.filter(t => !questReqs[t]);
  for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(async t => {
    const got = await api("/api/page?age=2592000&title=" + encodeURIComponent(t)).catch(() => null);
    if (!got || got.error) { questReqs[t] = { quests: [], skills: [], missing: true }; return; }
    const d = parseDoc(got.html), root = d.querySelector(".questreq li");
    const kids = root ? [...root.querySelectorAll(":scope > ul > li")].map(li => li.querySelector(":scope > a")).filter(Boolean).map(a => a.textContent.trim()) : [];
    const box = d.querySelector(".questreq") ? d.querySelector(".questreq").closest("td,div") || d : d;
    const skills = [...box.querySelectorAll("[data-skill][data-level]")].map(x => [x.dataset.skill, +x.dataset.level]);
    questReqs[t] = { quests: kids, skills };
  }));
}
let questsLoading = false;
function remainingQuests() { return state.player && !Array.isArray(state.player.skills) ? state.player.quests.filter(q => q.status !== "COMPLETED") : []; }
function questOrder(p) {
  const left = remainingQuests(), byName = new Map(left.map(q => [lower(q.title), q]));
  const need = q => (questReqs[q.title] || { quests: [] }).quests.filter(n => byName.has(lower(n))).map(n => byName.get(lower(n)));
  const unlocks = new Map(left.map(q => [q.title, 0]));
  const count = (q, seen = new Set()) => { left.forEach(o => { if (!seen.has(o.title) && need(o).includes(q)) { seen.add(o.title); count(o, seen); } }); return seen.size; };
  left.forEach(q => unlocks.set(q.title, count(q)));
  const placed = new Set(), out = [];
  while (out.length < left.length) {
    const ready = left.filter(q => !placed.has(q.title) && need(q).every(x => placed.has(x.title)));
    const pool = ready.length ? ready : left.filter(q => !placed.has(q.title));   // a loop in the wiki data: take the rest as they are
    pool.sort((a, b) => (b.status === "STARTED") - (a.status === "STARTED") || (b.eligible === true) - (a.eligible === true) || unlocks.get(b.title) - unlocks.get(a.title) || a.title.localeCompare(b.title));
    const q = pool[0]; placed.add(q.title);
    const r = questReqs[q.title] || { skills: [] };
    out.push({ q, before: need(q), unlocks: unlocks.get(q.title), short: r.skills.filter(([s, l]) => p && (lower(s) === "quest points" ? (state.player.qp || 0) : (p.levels[lower(s)] || 0)) < l) });
  }
  return out;
}
let questsAll = false;
function questPathHtml(p) {
  const left = remainingQuests();
  if (!state.player) return "";
  if (!left.length) return `<section class="card quests"><h2>Quest path</h2><p class="muted">Every quest is complete.</p></section>`;
  const unknown = left.map(q => q.title).filter(t => !questReqs[t]);
  if (unknown.length && !questsLoading) { questsLoading = true; loadQuestReqs(unknown).then(() => { questsLoading = false; const el = $("#questpath"); if (el) el.outerHTML = questPathHtml(playerInfo()); }); }
  const order = questOrder(p), shown = questsAll ? order : order.slice(0, 8);
  const status = o => o.q.status === "STARTED" ? ["go", "In progress"] : o.before.length ? ["wait", `After ${o.before.map(x => x.title).join(", ")}`] : o.short.length ? ["wait", `Needs ${o.short.map(([s, l]) => `${l} ${s}`).join(", ")}`] : o.q.eligible ? ["go", "Ready to start"] : ["wait", "Check the requirements"];
  return `<section class="card quests" id="questpath"><h2>Quest path</h2>
  <p class="muted small">${left.length} quests left, in an order that respects each quest's prerequisites. Quests that unlock others come first.${unknown.length ? " Reading quest requirements from the wiki…" : ""}</p>
  <ol class="qpath">${shown.map((o, i) => { const [cls, text] = status(o); return `<li><span class="qn">${i + 1}</span><button class="qbtn" data-wiki="${esc(o.q.title)}"><b>${esc(o.q.title)}</b><span class="qs qs-${cls}">${esc(text)}</span>${o.unlocks ? `<span class="muted small">Unlocks ${o.unlocks} more</span>` : ""}</button></li>`; }).join("")}</ol>
  ${order.length > 8 ? `<button class="btn small" data-act="questsAll">${questsAll ? "Show fewer" : `Show all ${order.length}`}</button>` : ""}</section>`;
}

/* ---------- finish date and pace ---------- */
function paceFor(key, p) {
  const g = progress(key, p), date = (state.goals2 || {})[key], h = (state.history || []).filter(x => x[key + "N"] !== undefined);
  const left = g.total - g.done, out = { g, date, left };
  if (h.length >= 2) {
    const first = h.find(x => (Date.parse(h[h.length - 1].d) - Date.parse(x.d)) / 864e5 <= 28) || h[0], last = h[h.length - 1];
    const days = (Date.parse(last.d) - Date.parse(first.d)) / 864e5;
    if (days >= 3) out.perWeek = (last[key + "N"] - first[key + "N"]) / days * 7;
  }
  if (date) { const weeks = Math.max((Date.parse(date + "T23:59") - Date.now()) / 6048e5, 0.01); out.need = left / weeks; out.weeks = weeks; }
  if (out.perWeek > 0) out.eta = new Date(Date.now() + left / out.perWeek * 6048e5);
  return out;
}
const perWeek = n => n >= 10 ? `${Math.round(n)} a week` : n >= 0.95 ? `${Math.round(n * 10) / 10} a week` : n > 0 ? `1 every ${Math.round(1 / n)} weeks` : "none so far";
function finishHtml(p) {
  if (!lists.comp || !lists.comp.items) return "";
  const row = key => {
    const s = paceFor(key, p);
    let verdict = "";
    if (!s.left) verdict = `<span class="qs qs-go">Complete</span>`;
    else if (s.date && s.weeks <= 0.01) verdict = `<span class="qs qs-wait">That date has passed. Pick a new one.</span>`;
    else if (s.date) verdict = `<span>You need ${perWeek(s.need)}${s.perWeek !== undefined ? `, and you're doing ${perWeek(s.perWeek)}` : ""}.</span> ${s.perWeek === undefined ? `<span class="muted small">Your pace shows after a few days of progress.</span>` : s.perWeek >= s.need ? `<span class="qs qs-go">On pace</span>` : `<span class="qs qs-wait">Behind${s.eta ? `: at this rate, ${s.eta.toLocaleDateString(undefined, { month: "short", year: "numeric" })}` : ""}</span>`}`;
    else verdict = `<span class="muted small">${s.perWeek > 0 ? `At your current pace: ${s.eta.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}.` : "Pick a date to see the pace you need."}</span>`;
    return `<div class="frow"><div class="fhead"><b>${LISTS[key].name}</b><span class="muted small">${s.left} left</span></div>
    <label class="fdate"><span class="muted small">Finish by</span><input type="date" data-goal="${key}" value="${s.date || ""}" min="${new Date().toLocaleDateString("en-CA")}"></label><div class="fverdict">${verdict}</div></div>`;
  };
  return `<section class="card finish"><h2>Finish line</h2>${row("comp")}${row("trim")}</section>`;
}

/* ---------- XP to go ---------- */
function xpAt(level, skill) {
  if (skill === "invention") return { 120: 80618654, 99: 36073511 }[level] || 0;
  let pts = 0; for (let l = 1; l < level; l++) pts += Math.floor(l + 300 * Math.pow(2, l / 7)); return Math.floor(pts / 4);
}
const fmtXp = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n);

/* ---------- player ---------- */
function levelFromXp(xp) { let pts = 0, l = 1; while (l < 120) { pts += Math.floor(l + 300 * Math.pow(2, l / 7)); if (Math.floor(pts / 4) > xp) break; l++; } return l; }
function playerInfo() {
  if (!state.player || Array.isArray(state.player.skills)) return null;
  const levels = {}, rename = { hitpoints: "constitution", runecraft: "runecrafting" };
  Object.entries(state.player.skills).forEach(([k, v]) => { const n = rename[k] || k; levels[n] = n === "invention" ? v.level : Math.max(v.level, levelFromXp(v.fine_xp / 10)); });
  const quests = {};
  state.player.quests.forEach(q => quests[q.title.toLowerCase()] = q.status === "COMPLETED");
  return { levels, quests, allQuests: state.player.quests.length > 0 && state.player.quests.every(q => q.status === "COMPLETED") };
}
function missing(r, p) {
  if (!p) return null;
  const skills = r.skills.filter(([s, l]) => s.toLowerCase() in p.levels && p.levels[s.toLowerCase()] < l).map(([s, l]) => `${s} ${p.levels[s.toLowerCase()]}/${l}`);
  const quests = r.quests.filter(q => p.quests[q.toLowerCase()] === false);
  return { skills, quests, count: skills.length + quests.length };
}
/* ---------- every achievement the wiki marked as done (from List of achievements) ---------- */
const expandRuns = s => (s || "").split(",").filter(Boolean).flatMap(x => { const [a, b] = x.split("-").map(Number); return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a]; });
const toRuns = ids => { const v = [...new Set(ids)].sort((a, b) => a - b), out = []; for (let i = 0; i < v.length; i++) { let j = i; while (v[j + 1] === v[j] + 1) j++; out.push(i === j ? "" + v[i] : v[i] + "-" + v[j]); i = j; } return out.join(","); };
let achMemo = { key: null, ids: new Set(), names: new Set() }, achNameMap = null;
function ach() {
  if (achMemo.key !== state.ach + "|" + !!achNameMap) {
    const ids = new Set(expandRuns(state.ach));
    achMemo = { key: state.ach + "|" + !!achNameMap, ids, names: new Set(achNameMap ? [...ids].map(i => achNameMap[i]).filter(Boolean) : []) };
  }
  return achMemo;
}
const normName = s => s.toLowerCase().replace(/\s*\(achievement\)$/, "").replace(/\s+/g, " ").trim();
function addAch(ids) { const before = ach().ids.size; state.ach = toRuns([...ach().ids, ...ids.map(Number)]); state.achAt = Date.now(); return ach().ids.size - before; }
/* Achievement names come from the wiki's public data, cached for a week. */
async function loadAchNames() {
  try { const c = JSON.parse(localStorage.getItem("ct.achNames") || "null"); if (c && Date.now() - c.at < 7 * 864e5) { achNameMap = c.map; return; } } catch (e) {}
  try {
    const q = "bucket('achievement').select('id','name').limit(10000).run()";
    const got = await fetch("https://runescape.wiki/api.php?action=bucket&format=json&origin=*&query=" + encodeURIComponent(q)).then(r => r.json());
    const map = {}; got.bucket.forEach(x => { map[x.id] = normName(x.name); });
    achNameMap = map; try { localStorage.setItem("ct.achNames", JSON.stringify({ at: Date.now(), map })); } catch (e) {}
  } catch (e) { console.warn("Couldn't load achievement names", e); }
}
function isDone(r, p) {
  if (state.done[r.id] || ach().ids.has(+r.id)) return true;
  if (r.name === "Quest Cape") return !!(p && p.allQuests);
  const nested = r.name === "Master Quest Cape" ? "mqc" : r.name === "Completionist Cape" ? "comp" : null;
  const items = nested && lists[nested] && lists[nested].items;
  return !!(items && items.every(x => isDone(x, p)));
}

/* ---------- sync and import ---------- */
let syncNote = "";
async function syncPlayer() {
  const say = text => { syncNote = text; const el = $("#playerMsg"); if (el) el.textContent = text; };
  if (!state.rsn) return;
  say("Syncing…");
  const got = await api("/api/player?name=" + encodeURIComponent(state.rsn)).catch(() => ({ error: "Could not reach the relay. Check your connection." }));
  if (got.error) return say(got.error);
  state.player = { skills: got.skills, quests: got.quests, qp: got.qp, qpMax: got.qp_max, at: Date.now() }; state.rsn = got.name;
  syncNote = ""; save();
  if (view === "home") render(); else if (view !== "wiki") { drawNav(); $("#cards").innerHTML = listCards(view); }
}
function importCode(code) {
  if (!/^COMP:\d+(,\d+)*(;\d+=[01]+(,\d+=[01]+)*)?$/.test(code)) return "That isn't an import code. It starts with COMP:";
  const [ids, partCode] = code.slice(5).split(";");
  const list = ids.split(","), wasDone = new Set(Object.keys(lists).flatMap(k => (lists[k].items || []).filter(r => isDone(r, playerInfo())).map(r => r.id)));
  const newAch = addAch(list);
  const added = new Set(Object.keys(lists).flatMap(k => (lists[k].items || []).filter(r => !wasDone.has(r.id) && isDone(r, playerInfo())).map(r => r.id)));
  if (partCode) { state.pendingParts = Object.fromEntries(partCode.split(",").map(x => x.split("="))); applyPending(); }
  save(); render();
  return added.size || newAch ? `Imported ${newAch} new achievements. ${added.size} cape requirements are now complete.` : "Up to date. Nothing new to tick.";
}
function statsHtml() {
  const s = state.player;
  if (!s || Array.isArray(s.skills)) return "";
  const goals = state.goals || {}, master = Object.keys(goals).length;
  const rename = { hitpoints: "constitution", runecraft: "runecrafting" };
  const skills = Object.entries(s.skills).map(([k, v]) => { const n = rename[k] || k, goal = goals[n] || 0; return { n, level: v.level, goal, left: goal ? Math.max(0, xpAt(goal, n) - Math.floor(v.fine_xp / 10)) : 0 }; })
    .sort((a, b) => (b.goal - b.level > 0) - (a.goal - a.level > 0) || a.n.localeCompare(b.n));
  const under = skills.filter(x => x.level < x.goal).length, xpLeft = skills.reduce((t, x) => t + (x.level < x.goal ? x.left : 0), 0);
  const finished = s.quests.filter(q => q.status === "COMPLETED").length;
  return `<div class="statline"><div><strong>${finished}</strong><span>of ${s.quests.length} quests</span></div>${s.qp ? `<div><strong>${s.qp}</strong><span>of ${s.qpMax} quest points</span></div>` : ""}${master ? `<div><strong>${under}</strong><span>${under === 1 ? "skill" : "skills"} below your comp target</span></div>` : ""}${xpLeft ? `<div><strong>${fmtXp(xpLeft)}</strong><span>XP to go for Master Skiller</span></div>` : ""}</div>
  <div class="skills">${skills.map(x => `<div class="skill ${x.level < x.goal ? "short" : ""}"><span>${x.n[0].toUpperCase() + x.n.slice(1)}</span><b>${x.level}</b>${x.goal ? ` <small>/ ${x.goal}</small><i><em style="width:${Math.min(100, 100 * x.level / x.goal)}%"></em></i>${x.level < x.goal && x.left ? `<span class="xpleft">${fmtXp(x.left)} XP to go</span>` : ""}` : ""}</div>`).join("")}</div>`;
}

/* Comp skill targets come from the wiki's Master Skiller page. */
async function loadGoals() {
  const got = await api("/api/page?age=86400&title=Master%20Skiller").catch(() => ({ error: 1 }));
  if (got.error) return;
  const goals = {};
  parseDoc(got.html).querySelectorAll("[data-skill][data-level]").forEach(x => { goals[x.dataset.skill.toLowerCase()] = +x.dataset.level; });
  if (Object.keys(goals).length) { state.goals = goals; save(); if (view === "home") render(); }
}

/* ---------- views ---------- */
function progress(key, p) {
  const items = lists[key] && lists[key].items;
  if (!items) return { done: 0, total: 0, pct: 0 };
  const done = items.filter(r => isDone(r, p)).length;
  return { done, total: items.length, pct: Math.floor(100 * done / items.length) };
}
/* Tab icons and cape art are drawn here; no game artwork is used. */
const ICONS = {
  home: '<path d="M3 11 12 3l9 8M6 10v10h12V10M10 20v-6h4v6"/>',
  comp: '<path d="M8 4q4 2 8 0l4 16q-4-2-8 1-4-3-8-1z"/>',
  trim: '<path d="M8 4q4 2 8 0l4 16q-4-2-8 1-4-3-8-1zM9 8q3 1 6 0l2 9q-2-1-5 1-3-2-5-1z"/>',
  mqc: '<path d="M12 3l2.6 5.6 6 .7-4.500 4.100 1.200 6-5.300-3-5.300 3 1.200-6L3.400 9.300l6-.7z"/>',
  wiki: '<path d="M12 6q-4-3-9-1v14q5-2 9 1 4-3 9-1V5q-5-2-9 1zm0 0v14"/>'
};
const icon = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;
function drawNav() {
  const p = playerInfo();
  const tabs = [["home", "Home"], ...Object.entries(LISTS).map(([k, l]) => [k, l.name, progress(k, p).pct]), ["wiki", "Wiki"]];
  $("#nav").innerHTML = `<div class="brand"><span class="mark" aria-hidden="true"></span>Comp Tracker</div>` + tabs.map(([k, n, x]) => `<button data-view="${k}" data-tone="${k}" class="${view === k ? "on" : ""}" ${view === k ? 'aria-current="page"' : ""}>${icon(k)}<span>${n}</span>${x === undefined ? "" : `<em>${x}%</em><i class="navbar" aria-hidden="true"><b style="width:${x}%"></b></i>`}</button>`).join("");
}
/* The game's own cape renders, loaded from the RuneScape Wiki. They belong to Jagex. */
const wikiImage = (file, v) => `https://runescape.wiki/images/thumb/${file}/360px-${file}?${v}`;
const CAPES = {
  comp: wikiImage("Completionist_cape_detail.png", "18cf4"),
  trim: wikiImage("Completionist_cape_%28t%29_detail.png", "6c8eb"),
  mqc: wikiImage("Master_quest_cape_detail.png", "efab6")
};
const cape = (key, pct) => `<img class="cape" src="${CAPES[key]}" alt="${LISTS[key].name} cape"><span class="bar" aria-hidden="true"><i style="width:${pct}%"></i></span>`;
function catBreakdown(key, p) {
  const l = lists[key]; if (!l || !l.items) return "";
  const cats = {}; l.items.forEach(r => (cats[r.cat] = cats[r.cat] || []).push(r));
  return `<ul class="cats">${Object.entries(cats).map(([c, all]) => { const d = all.filter(r => isDone(r, p)).length;
    return `<li class="${d === all.length ? "full" : ""}"><span>${esc(c)}</span><i class="bar"><i style="width:${100 * d / all.length}%"></i></i><em>${d === all.length ? "Done" : `${all.length - d} left`}</em></li>`; }).join("")}</ul>`;
}
function closest(p) {
  const seen = new Set(), out = [];
  for (const [key, l] of Object.entries(lists)) for (const r of (l.items || [])) {
    if (seen.has(r.id) || isDone(r, p)) continue; seen.add(r.id);
    const all = partsOf(r), d = all.filter(x => partDone(r, x, p)).length;
    if (all.length > 1 && d) out.push({ key, r, d, t: all.length, f: d / all.length });
  }
  return out.sort((a, b) => b.f - a.f || (a.t - a.d) - (b.t - b.d)).slice(0, 6);
}
function home() {
  const p = playerInfo(), main = progress("comp", p), err = lists.comp && lists.comp.error, near = closest(p);
  recordHistory(p);
  const capeRing = (k, pct, cls) => `<div class="capering ${cls}" style="--p:${pct}"><img src="${CAPES[k]}" alt="${LISTS[k].name} cape"></div>`;
  return `<section class="hero" data-tone="comp">${capeRing("comp", main.pct, "big")}
  <div class="hero-main"><h1>Completionist cape</h1>
  <p class="bignum">${main.pct}<small>%</small></p>
  <p class="muted">${err ? esc(err) : main.total ? `${main.done} of ${main.total} requirements done. ${main.total - main.done} to go.` : "Loading from the wiki…"}</p>
  ${catBreakdown("comp", p)}
  <button class="btn primary" data-view="comp">Open the list</button></div></section>
  <div class="minor">${["trim", "mqc"].map(k => { const g = progress(k, p); return `<button class="mini-cape" data-view="${k}" data-tone="${k}">${capeRing(k, g.pct, "")}
    <span><b>${LISTS[k].name}</b><strong>${g.pct}%</strong><span class="muted small">${g.total ? `${g.total - g.done} of ${g.total} left` : "Loading…"}</span></span></button>`; }).join("")}</div>
  <p class="muted small credit">Cape images © Jagex, from the RuneScape Wiki.</p>
  <section class="achstrip"><div><b>${ach().ids.size ? `${ach().ids.size.toLocaleString()} achievements imported` : "No achievements imported yet"}</b><span class="muted small">${state.achAt ? `Last updated ${new Date(state.achAt).toLocaleDateString()}. ` : ""}To update: open the List of achievements, press Look up, then click your “Send to tracker” bookmark.</span><span class="small" id="achMsg"></span></div>
  <div class="row"><a class="btn primary" href="https://runescape.wiki/w/List_of_achievements" target="_blank" rel="noopener noreferrer">Open List of achievements</a><button class="btn" data-act="bookmark">Get the bookmark</button></div></section>
  ${changesHtml()}
  <div class="duo plans">${planCard(p)}<section class="card" id="routine">${routineHtml(p)}</section></div>
  <div class="duo"><div class="stack">
  <section class="card next"><h2>Closest to done</h2>${near.length ? `<ol class="near">${near.map(n => `<li><button data-goto="${n.key}:${n.r.id}"><span class="nn"><b>${esc(n.r.name)}</b><span class="muted small">${LISTS[n.key].name}${n.r.sub ? " · " + esc(n.r.sub) : ""}</span></span><i class="bar"><i style="width:${100 * n.f}%"></i></i><em>${n.d}/${n.t}</em></button></li>`).join("")}</ol>` : `<p class="muted">Tick parts inside a requirement and the ones you're nearest to finishing show up here.</p>`}</section>${questPathHtml(p)}</div>
  <div class="stack">${finishHtml(p)}${historyHtml()}<div class="card" data-tone="char"><h2>Your character</h2><form class="row" id="playerForm"><input type="text" id="rsn" value="${esc(state.rsn)}" maxlength="12" aria-label="RuneScape name"><button class="btn primary">Sync</button></form>
  <p class="muted small" id="playerMsg">${esc(syncNote) || (p ? `Synced ${new Date(state.player.at).toLocaleTimeString()}. Syncs every time you open the app.` : "Pulls your skill levels and quests from Jagex.")}</p>${statsHtml()}</div></div></div>
  <details class="tools-drawer"><summary>Import, sync and offline pages</summary><div class="tools-grid">
  <div class="card import"><h2>Import completed achievements</h2>
  <p class="muted small">Jagex doesn't share achievements. Open the wiki's <a href="https://runescape.wiki/w/List_of_achievements" target="_blank" rel="noopener noreferrer">List of achievements</a>, press Look up, then click your “Send to tracker” bookmark. That one page updates all three capes and every checklist step that is an achievement.</p>
  <form class="row" id="importForm"><input type="text" id="code" placeholder="Paste code here" aria-label="Import code"><button class="btn primary">Import</button><button class="btn" type="button" data-act="bookmark">Get the bookmark</button></form>
  <p class="small">Wiki lists: ${Object.values(LISTS).map(l => `<a href="https://runescape.wiki/w/${encodeURIComponent(l.page.replace(/ /g, "_"))}" target="_blank" rel="noopener noreferrer">${l.name}</a>`).join(", ")}</p><p class="muted small" id="importMsg"></p></div>
  ${syncCard()}
  <div class="card" data-tone="library"><h2>Offline library</h2><p class="muted small" style="margin-top:0">Pages you read are saved and searchable without internet.</p><div class="row"><button class="btn primary" data-act="saveAll">Save all guides</button><button class="btn" data-act="refresh">Refresh lists</button></div><p class="muted small" id="saveMsg"></p></div></div></details>`;
}
/* A requirement is a slim tile in the list. Opening it brings up its own journal page. */
function reqStatus(r, p) { return isDone(r, p) ? "done" : partsOf(r).some(x => partDone(r, x, p)) ? "started" : ""; }
const STATUS = { done: "Complete", started: "Started", "": "Not started" };
function ring(done, total, cls = "") {
  const pct = total ? Math.round(100 * done / total) : 0;
  return `<span class="ring ${cls}" style="--p:${pct}" role="img" aria-label="${done} of ${total} done"><b>${cls ? `${done}<small>/${total}</small>` : pct + "%"}</b></span>`;
}
function reqCard(r, p) {
  const m = missing(r, p), done = isDone(r, p), all = partsOf(r), left = all.filter(x => !partDone(r, x, p)).length;
  const tag = !done && tagFor(r), pill = (tag ? `<span class="pill tag">${tag[1]}</span>` : "") + (done || !m ? "" : m.count ? `<span class="pill miss">${m.count} missing</span>` : (r.skills.length || r.quests.length) ? `<span class="pill ready">Levels and quests met</span>` : "");
  const open = openId === r.id;
  return `<div class="req ${reqStatus(r, p)} ${open ? "open" : ""} ${open && justOpened ? "opening" : ""}" data-req="${r.id}"><input type="checkbox" data-tick="${r.id}" ${done ? "checked" : ""} aria-label="Done: ${esc(r.name)}">
  <button class="req-open" data-open="${r.id}" aria-expanded="${open}"><span class="req-text"><b>${esc(r.name)}</b><span class="muted small">${esc(r.sub)}</span>${pill || (!done && all.length > 1) ? `<span class="pills">${pill}${done || all.length < 2 ? "" : `<span class="pill count">${left} parts left</span>`}</span>` : ""}</span>
  <svg class="go" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>${open ? `<div class="req-body">${reqBody(r, p)}</div>` : ""}</div>`;
}
function reqBody(r, p) {
  const m = missing(r, p), all = partsOf(r), done = all.filter(x => partDone(r, x, p)).length, st = reqStatus(r, p);
  return `<div class="rb-top">${all.length > 1 ? ring(done, all.length, "big") : ""}<div class="rb-stat"><span class="status s-${st || "todo"}">${STATUS[st]}</span>
  <p class="desc">${esc(r.desc)}</p></div>
  <div class="rb-acts"><button class="btn small ${isDone(r, p) ? "" : "primary"}" data-act="complete">${isDone(r, p) ? "Mark not complete" : "Mark complete"}</button><button class="btn small" data-wiki="${esc(r.title)}">Read the guide</button></div></div>
  ${m && m.count ? `<section class="dsec"><h3>Still needed</h3><div class="chips">${m.skills.map(x => `<span class="chip">${esc(x)}</span>`).join("")}${m.quests.map(x => `<span class="chip">${esc(x)}</span>`).join("")}</div></section>` : ""}
  <section class="dsec"><h3>Checklist</h3>${partsHtml(r, p)}</section>
  ${r.parts.some(realPart) || !r.reqHtml ? "" : `<section class="dsec"><h3>From the wiki</h3><div class="wiki small">${r.reqHtml}</div></section>`}
  <section class="dsec"><h3>Your notes</h3><textarea data-note="${r.id}" rows="2" placeholder="Anything to remember for this one" aria-label="Notes">${esc(state.notes[r.id] || "")}</textarea></section>`;
}
let openId = null, justOpened = false;
const motionOk = () => document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches;
function morph(change, done) {
  if (!motionOk()) { change(); if (done) done(); return; }
  const t = document.startViewTransition(change); if (done) t.finished.finally(done);
}
/* One requirement open at a time; it grows where it sits and pushes the rest down. */
function openReq(id) {
  const r = findReq(id); if (!r) return;
  const closing = openId === id;
  morph(() => {
    openId = closing ? null : id; justOpened = !closing;
    $("#cards").innerHTML = listCards(view); justOpened = false;
  }, () => {
    const tile = document.querySelector(`.req[data-req="${id}"]`);
    if (!tile) return;
    tile.querySelector(".req-open").focus({ preventScroll: true });
    const b = tile.getBoundingClientRect();
    if (!closing && (b.top < 70 || b.top > innerHeight * .6)) tile.scrollIntoView({ behavior: motionOk() ? "smooth" : "auto", block: "start" });
  });
  if (!closing) loadSections(r);
}
function refreshDrawer() {
  const cards = $("#cards");
  if (cards) cards.innerHTML = listCards(view);
  drawNav();
}
function listCards(key) {
  const l = lists[key];
  if (!l) return `<p class="muted">Loading from the wiki…</p>`;
  if (l.error) return `<div class="card">${esc(l.error)}</div>`;
  const p = playerInfo(), q = find.toLowerCase(), cats = {};
  l.items.forEach(r => (cats[r.cat] = cats[r.cat] || []).push(r));
  return `<div class="grid">${Object.entries(cats).map(([cat, all], index) => {
    const shown = all.filter(r => (!q || (r.name + " " + r.desc + " " + r.sub).toLowerCase().includes(q)) &&
      (filter === "all" || (!isDone(r, p) && (filter !== "ready" || (p && r.reqHtml && !missing(r, p).count)))));
    if (!shown.length) return "";
    const done = all.filter(r => isDone(r, p)).length, id = key + ":" + cat;
    return `<details class="drow cat" data-cat="${esc(id)}" style="view-transition-name:cat-${index}" ${openCats.has(id) || q ? "open" : ""}><summary><div class="cat-text"><h2>${esc(cat)}</h2><div class="left"><strong>${all.length - done}</strong> left of ${all.length}</div></div>${ring(done, all.length)}<div class="bar"><i style="width:${100 * done / all.length}%"></i></div></summary><div class="d-body reqs">${shown.map(r => reqCard(r, p)).join("")}</div></details>`;
  }).join("") || `<p class="muted">Nothing matches.</p>`}</div>`;
}
function listView(key) {
  const g = progress(key, playerInfo());
  return `<header class="listhead" data-tone="${key}"><div class="capering" style="--p:${g.pct}"><img src="${CAPES[key]}" alt=""></div>
  <div><h1>${LISTS[key].name} cape</h1><p class="muted">${g.total ? `<strong class="pctline">${g.pct}%</strong> ${g.done} of ${g.total} done` : "Loading…"}</p></div></header>
  <div class="tools"><input type="search" id="find" placeholder="Search requirements" value="${esc(find)}">
  <div class="seg" role="group" aria-label="Show">${[["todo", "To do"], ["ready", "Ready now"], ["all", "All"]].map(([k, n]) => `<button class="${filter === k ? "on" : ""}" data-filter="${k}" aria-pressed="${filter === k}">${n}</button>`).join("")}</div></div>
  <p class="legend"><span>Not started</span><span>Started</span><span>Complete</span></p><div id="cards">${listCards(key)}</div>`;
}
let wikiHtml = "", wikiTitle = "", wikiQuery = "", history_ = [];
function wikiView() {
  return `<h1>Wiki</h1><form class="row" id="searchForm" style="margin-bottom:16px"><input type="search" id="wq" placeholder="Search the RS3 wiki" value="${esc(wikiQuery)}"><button class="btn primary">Search</button><button class="btn" type="button" data-act="saved">Search saved only</button>${history_.length ? `<button class="btn" type="button" data-act="back">Back</button>` : ""}</form><div class="card">${wikiHtml || `<p class="muted">Search for anything, or open a guide from one of your lists.</p>`}</div>`;
}
function render() {
  drawNav();
  $("#view").innerHTML = view === "home" ? home() : view === "wiki" ? wikiView() : listView(view);
  $("#view").dataset.tone = view;
}
async function openPage(title, push = true) {
  if (push && wikiTitle) history_.push(wikiTitle);
  view = "wiki"; wikiTitle = title; wikiHtml = `<p class="muted">Loading ${esc(title)}…</p>`; render(); scrollTo(0, 0);
  const got = await api("/api/page?title=" + encodeURIComponent(title));
  if (wikiTitle !== title) return;
  wikiHtml = got.error ? esc(got.error) : `<h2>${esc(got.title)}</h2><p class="small muted">${got.stale ? "Offline: saved copy from " : "Saved "}${new Date(got.at * 1000).toLocaleDateString()} · <a href="https://runescape.wiki/w/${encodeURIComponent(got.title.replace(/ /g, "_"))}" target="_blank" rel="noopener noreferrer">Open on the wiki</a></p><div class="wiki">${clean(parseDoc(got.html).body).innerHTML}</div>`;
  render();
}
async function search(savedOnly) {
  wikiQuery = $("#wq").value.trim(); if (!wikiQuery) return;
  if (wikiTitle) history_.push(wikiTitle); wikiTitle = "";
  const got = await api(`/api/${savedOnly ? "saved" : "search"}?q=${encodeURIComponent(wikiQuery)}`);
  wikiHtml = (got.offline ? `<p class="muted small">Wiki unreachable, showing saved pages.</p>` : "") + (got.hits.map(h => `<button class="hit" data-wiki="${esc(h.title)}"><b>${esc(h.title)}</b><div class="small muted">${esc(h.snippet)}</div></button>`).join("") || `<p class="muted">No results.</p>`);
  render();
}

/* ---------- events ---------- */
document.addEventListener("click", async e => {
  const t = e.target.closest("[data-view],[data-wiki],[data-filter],[data-act],[data-tick],[data-part],[data-open],[data-goto],[data-plan],[data-routine],[data-plantab]");
  if (!t) return;
  const d = t.dataset;
  if (d.part) {
    const id = d.part.split("|")[0];
    if (t.checked) state.parts[d.part] = true; else delete state.parts[d.part];
    save(); redrawReq(id); refreshDrawer(); return;
  }
  if (d.tick) {
    e.stopPropagation();
    if (t.checked) state.done[d.tick] = true; else delete state.done[d.tick];
    save(); drawNav(); $("#cards").innerHTML = listCards(view); return;
  }
  e.preventDefault();
  if (d.open) return openReq(d.open);
  if (d.plantab) { planTab = d.plantab; $("#plan").outerHTML = planCard(playerInfo()); return; }
  if (d.plan) { state.planDone = state.planDone || {}; state.planDone[d.plan] = !state.planDone[d.plan]; save(); return render(); }
  if (d.routine) { state.routine = state.routine || {}; const r = ROUTINE.find(x => x.id === d.routine); state.routine[r.id] = state.routine[r.id] >= lastReset(r.every) ? 0 : Date.now(); save(); $("#routine").innerHTML = routineHtml(playerInfo()); return; }
  if (d.act === "questsAll") { questsAll = !questsAll; $("#questpath").outerHTML = questPathHtml(playerInfo()); return; }
  if (d.act === "dismissChanges") { state.changes = null; save(); return render(); }
  if (d.goto) {
    const [key, id] = d.goto.split(":"), r = findReq(id); if (!r) return;
    view = key; filter = "all"; find = ""; openId = id; openCats.add(key + ":" + r.cat); render(); loadSections(r);
    const tile = document.querySelector(`.req[data-req="${id}"]`); if (tile) tile.scrollIntoView({ block: "start" });
    return;
  }
  if (d.act === "complete") { if (state.done[openId]) delete state.done[openId]; else state.done[openId] = true; save(); return refreshDrawer(); }
  if (d.wiki) { openId = null; return openPage(d.wiki); }
  if (d.view) { view = d.view; find = ""; render(); scrollTo(0, 0); }
  if (d.filter) { filter = d.filter; render(); }
  if (d.act === "bookmark") { const say = m => document.querySelectorAll("#importMsg,#achMsg").forEach(el => el.textContent = m);
    navigator.clipboard.writeText(BOOKMARK).then(() => say("Copied. Make a new bookmark called “Send to tracker” and paste this as its address, replacing any older one."), () => prompt("Copy this, then make a bookmark with it as the address", BOOKMARK)); return; }
  if (d.act === "showParts") { showDoneParts = !showDoneParts; return redrawReq(t.closest("[data-parts]").dataset.parts); }
  if (d.act === "back") { const prev = history_.pop(); if (prev) openPage(prev, false); }
  if (d.act === "saved") search(true);
  if (d.act === "refresh") { t.disabled = true; for (const k in LISTS) await loadList(k, true); checkChanges(); render(); }
  if (d.act === "saveAll") {
    t.disabled = true;
    const titles = [...new Set(Object.values(lists).flatMap(l => (l.items || []).map(r => r.title)))];
    let n = 0, failed = 0;
    for (const title of titles) {
      const got = await api("/api/page?title=" + encodeURIComponent(title)).catch(() => ({ error: 1 }));
      n++; if (got.error) failed++;
      const msg = $("#saveMsg"); if (msg) msg.textContent = `${n} of ${titles.length} saved${failed ? `, ${failed} had no page` : ""}`;
      await new Promise(r => setTimeout(r, 300)); // be gentle with the wiki
    }
  }
});
document.addEventListener("submit", async e => {
  e.preventDefault();
  if (e.target.dataset.add) {
    const id = e.target.dataset.add, label = e.target.querySelector("input").value.trim();
    if (label) { (state.custom[id] = state.custom[id] || []).push(label); save(); redrawReq(id); }
    return;
  }
  if (e.target.id === "searchForm") return search(false);
  if (e.target.id === "importForm") {
    const message = importCode($("#code").value.trim());
    $("#importMsg").textContent = message; return;
  }
  if (e.target.id === "playerForm") { state.rsn = $("#rsn").value.trim(); return syncPlayer(); }
});
document.addEventListener("change", e => {
  const k = e.target.dataset && e.target.dataset.goal; if (!k) return;
  state.goals2 = { ...(state.goals2 || {}), [k]: e.target.value || null }; save();
  const el = document.querySelector(".finish"); if (el) el.outerHTML = finishHtml(playerInfo());
});
document.addEventListener("input", e => {
  if (e.target.id === "find") { find = e.target.value; $("#cards").innerHTML = listCards(view); }
  if (e.target.dataset.note) { state.notes[e.target.dataset.note] = e.target.value; save(); }
});
document.addEventListener("toggle", e => {
  const d = e.target;
  if (!d.dataset || !d.dataset.cat || find) return;
  d.open ? openCats.add(d.dataset.cat) : openCats.delete(d.dataset.cat);
}, true);
/* Categories open with an animated reflow; the drawer closes on Esc or a click outside it. */
document.addEventListener("click", e => {
  const s = e.target.closest(".cat>summary");
  if (!s || !motionOk() || e.target.closest("input,button,a")) return;
  e.preventDefault(); const d = s.parentElement;
  morph(() => { d.open = !d.open; });
}, true);
document.addEventListener("keydown", e => { if (e.key === "Escape" && openId && !/INPUT|TEXTAREA/.test(e.target.tagName)) openReq(openId); });
if (!document.startViewTransition) document.documentElement.classList.add("no-vt");

/* Results sent by the bookmark arrive after the # in the address. Ask before using them. */
function checkImport() {
  if (!location.hash.startsWith("#import=")) return;
  const code = decodeURIComponent(location.hash.slice(8));
  history.replaceState(null, "", "/");
  if (confirm("Tick your completed achievements from the wiki?")) alert(importCode(code));
}
window.addEventListener("hashchange", checkImport);

(async () => {
  document.body.classList.add("intro"); setTimeout(() => document.body.classList.remove("intro"), 1600);
  Object.assign(state, store.get("state"));
  takeKey();
  render();
  await sync();
  render();
  await Promise.all([...Object.keys(LISTS).map(k => loadList(k)), loadAchNames()]);
  checkChanges();
  await applyStart();
  applyPending();
  if (view !== "wiki") render(); else drawNav();
  checkImport();
  syncPlayer();
  loadGoals();
})();

/* Keep the routine's countdowns fresh while Home is open. */
setInterval(() => { const el = $("#routine"); if (el && view === "home") el.innerHTML = routineHtml(playerInfo()); }, 60000);
