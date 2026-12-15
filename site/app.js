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
  if (state.done[r.id] || state.parts[r.id + "|" + x.label]) return true;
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
  lists[key] = items.length ? { items, at: got.at, stale: got.stale } : { error: "The wiki page layout changed, so no requirements were found." };
}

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
function isDone(r, p) {
  if (state.done[r.id]) return true;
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
  const added = new Set(ids.split(",").filter(id => !state.done[id]));
  added.forEach(id => state.done[id] = true);
  if (partCode) { state.pendingParts = Object.fromEntries(partCode.split(",").map(x => x.split("="))); applyPending(); }
  save(); render();
  return added.size ? `Ticked ${added.size} new achievements.` : "Up to date. Nothing new to tick.";
}
function statsHtml() {
  const s = state.player;
  if (!s || Array.isArray(s.skills)) return "";
  const goals = state.goals || {}, master = Object.keys(goals).length;
  const rename = { hitpoints: "constitution", runecraft: "runecrafting" };
  const skills = Object.entries(s.skills).map(([k, v]) => { const n = rename[k] || k; return { n, level: v.level, goal: goals[n] || 0 }; })
    .sort((a, b) => (b.goal - b.level > 0) - (a.goal - a.level > 0) || a.n.localeCompare(b.n));
  const under = skills.filter(x => x.level < x.goal).length;
  const finished = s.quests.filter(q => q.status === "COMPLETED").length;
  return `<div class="statline"><div><strong>${finished}</strong><span>of ${s.quests.length} quests</span></div>${s.qp ? `<div><strong>${s.qp}</strong><span>of ${s.qpMax} quest points</span></div>` : ""}${master ? `<div><strong>${under}</strong><span>${under === 1 ? "skill" : "skills"} below your comp target</span></div>` : ""}</div>
  <div class="skills">${skills.map(x => `<div class="skill ${x.level < x.goal ? "short" : ""}"><span>${x.n[0].toUpperCase() + x.n.slice(1)}</span><b>${x.level}</b>${x.goal ? ` <small>/ ${x.goal}</small><i><em style="width:${Math.min(100, 100 * x.level / x.goal)}%"></em></i>` : ""}</div>`).join("")}</div>`;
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
  <div class="duo">
  <section class="card next"><h2>Closest to done</h2>${near.length ? `<ol class="near">${near.map(n => `<li><button data-goto="${n.key}:${n.r.id}"><span class="nn"><b>${esc(n.r.name)}</b><span class="muted small">${LISTS[n.key].name}${n.r.sub ? " · " + esc(n.r.sub) : ""}</span></span><i class="bar"><i style="width:${100 * n.f}%"></i></i><em>${n.d}/${n.t}</em></button></li>`).join("")}</ol>` : `<p class="muted">Tick parts inside a requirement and the ones you're nearest to finishing show up here.</p>`}</section>
  <div class="card" data-tone="char"><h2>Your character</h2><form class="row" id="playerForm"><input type="text" id="rsn" value="${esc(state.rsn)}" maxlength="12" aria-label="RuneScape name"><button class="btn primary">Sync</button></form>
  <p class="muted small" id="playerMsg">${esc(syncNote) || (p ? `Synced ${new Date(state.player.at).toLocaleTimeString()}. Syncs every time you open the app.` : "Pulls your skill levels and quests from Jagex.")}</p>${statsHtml()}</div></div>
  <details class="tools-drawer"><summary>Import, sync and offline pages</summary><div class="tools-grid">
  <div class="card import"><h2>Import completed achievements</h2>
  <p class="muted small">Jagex doesn't share achievements. Open a wiki list, press Look up, then click your “Send to tracker” bookmark.</p>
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
  const pill = done || !m ? "" : m.count ? `<span class="pill miss">${m.count} missing</span>` : (r.skills.length || r.quests.length) ? `<span class="pill ready">Levels and quests met</span>` : "";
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
  const t = e.target.closest("[data-view],[data-wiki],[data-filter],[data-act],[data-tick],[data-part],[data-open],[data-goto]");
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
  if (d.act === "bookmark") navigator.clipboard.writeText(BOOKMARK).then(() => $("#importMsg").textContent = "Copied. Make a new bookmark and paste this as its address.", () => prompt("Copy this as the bookmark address", BOOKMARK));
  if (d.act === "showParts") { showDoneParts = !showDoneParts; return redrawReq(t.closest("[data-parts]").dataset.parts); }
  if (d.act === "back") { const prev = history_.pop(); if (prev) openPage(prev, false); }
  if (d.act === "saved") search(true);
  if (d.act === "refresh") { t.disabled = true; for (const k in LISTS) await loadList(k, true); render(); }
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
  await Promise.all(Object.keys(LISTS).map(k => loadList(k)));
  await applyStart();
  applyPending();
  if (view !== "wiki") render(); else drawNav();
  checkImport();
  syncPlayer();
  loadGoals();
})();
