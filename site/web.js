/* What the Mac server used to do: fetch and keep wiki pages, and save progress (now on the relay). */
const WIKI = "https://runescape.wiki/api.php";

/* ---------- saved wiki pages ---------- */
let dbReady;
function db(mode, run) {
  dbReady = dbReady || new Promise((ok, no) => {
    const open = indexedDB.open("comp-tracker", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("pages", { keyPath: "key" });
    open.onsuccess = () => ok(open.result); open.onerror = () => no(open.error);
  });
  return dbReady.then(d => new Promise((ok, no) => {
    const req = run(d.transaction("pages", mode).objectStore("pages"));
    req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error);
  }));
}
const wikiGet = params => fetch(WIKI + "?" + new URLSearchParams({ ...params, format: "json", origin: "*" })).then(r => r.json());
const plain = html => (new DOMParser().parseFromString(html, "text/html").body.textContent || "").replace(/\s+/g, " ").trim();

async function wikiPage(title, maxAge) {
  const key = title.replace(/_/g, " ");
  const saved = await db("readonly", s => s.get(key)).catch(() => null);
  if (saved && Date.now() / 1000 - saved.at < maxAge) return saved;
  try {
    const got = await wikiGet({ action: "parse", formatversion: 2, redirects: 1, prop: "text", page: title });
    if (got.error) return { error: got.error.info || "Page not found" };
    const out = { key, title: got.parse.title, html: got.parse.text, at: Date.now() / 1000 };
    await db("readwrite", s => s.put(out)).catch(() => {});
    return out;
  } catch (e) {
    return saved ? { ...saved, stale: true } : { error: "Could not reach the wiki." };
  }
}
async function searchSaved(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), hits = [];
  for (const doc of await db("readonly", s => s.getAll()).catch(() => [])) {
    const text = plain(doc.html), low = text.toLowerCase(), title = doc.title.toLowerCase();
    if (!words.every(w => low.includes(w) || title.includes(w))) continue;
    const at = Math.max(low.indexOf(words[0]), 0);
    const score = words.reduce((n, w) => n + low.split(w).length - 1, words.every(w => title.includes(w)) ? 1000 : 0);
    hits.push({ title: doc.title, snippet: text.slice(Math.max(at - 60, 0), at + 140), score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 50);
}

async function api(url) {
  const u = new URL(url, location.origin), q = u.searchParams.get("q") || "";
  if (u.pathname === "/api/page") return wikiPage(u.searchParams.get("title"), +(u.searchParams.get("age") ?? 604800));
  if (u.pathname === "/api/saved") return { hits: await searchSaved(q) };
  if (u.pathname === "/api/search") {
    try {
      const got = await wikiGet({ action: "query", list: "search", srlimit: 25, srsearch: q });
      return { hits: got.query.search.map(h => ({ title: h.title, snippet: plain(h.snippet || "") })) };
    } catch (e) { return { hits: await searchSaved(q), offline: true }; }
  }
  return fetch(url).then(r => r.json());
}

/* ---------- progress: kept in this browser, and on the relay once sync is on ---------- */
const DEFAULTS = { done: {}, notes: {}, rsn: "Jaybear", player: null, parts: {}, custom: {}, sections: {} };
const MAPS = ["done", "notes", "parts", "custom", "sections", "planDone", "routine", "known", "goals2"];
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem("ct." + k)); } catch (e) { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem("ct." + k) : localStorage.setItem("ct." + k, JSON.stringify(v)); } catch (e) {} }
};
let syncStatus = "", pushTimer, queue = Promise.resolve();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* Three-way merge: whatever changed on this device since the last sync wins, everything else comes from the relay. */
function merge(base, mine, theirs) {
  const pick = (b, m, t) => same(m, b) ? t : m, out = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    if (MAPS.includes(k)) {
      const b = base[k] || {}, m = mine[k] || {}, t = theirs[k] || {};
      out[k] = {};
      for (const id of new Set([...Object.keys(m), ...Object.keys(t)])) { const v = pick(b[id], m[id], t[id]); if (v !== undefined) out[k][id] = v; }
    } else { const v = pick(base[k], mine[k], theirs[k]); if (v !== undefined) out[k] = v; }
  }
  return out;
}
const relay = (method, body, headers) => fetch("/api/state", { method, body, headers: { "x-key": store.get("key"), ...headers } });

/* Bring this device and the relay up to date with each other. */
function sync() {
  return queue = queue.then(async () => {
    if (!store.get("key")) return;
    try {
      for (let tries = 0; tries < 4; tries++) {
        const res = await relay("GET");
        if (res.status !== 200 && res.status !== 404) throw new Error((await res.json()).error);
        const remote = res.status === 200 ? await res.json() : { ver: 0, data: null };
        const base = store.get("base") || DEFAULTS;
        const next = remote.data ? merge(base, state, remote.data) : JSON.parse(JSON.stringify(state));
        const changedHere = !same(next, state);
        Object.keys(state).forEach(k => { if (!(k in next)) delete state[k]; });
        Object.assign(state, next); store.set("state", state);
        if (!remote.data || !same(next, remote.data)) {
          const put = await relay("PUT", JSON.stringify({ data: next }), { "if-match": String(remote.ver), "content-type": "application/json" });
          if (put.status === 409) continue;
          if (!put.ok) throw new Error((await put.json()).error);
        }
        store.set("base", next);
        syncStatus = `Synced across devices at ${new Date().toLocaleTimeString()}.`;
        if (changedHere && typeof view !== "undefined" && view !== "wiki" && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) render();
        break;
      }
    } catch (e) { syncStatus = e.message === "full" ? "The relay already has its limit of sync keys." : "Saved on this device. The relay is out of reach right now."; }
    const el = document.querySelector("#syncMsg"); if (el) el.textContent = syncStatus;
  });
}
function save() { store.set("state", state); clearTimeout(pushTimer); pushTimer = setTimeout(sync, 1200); }

/* A link ending in #key=... connects another device to the same progress. */
function takeKey() {
  const m = location.hash.match(/^#key=([0-9a-f]{32})$/);
  if (!m) return;
  history.replaceState(null, "", "/");
  if (store.get("key") === m[1] || !confirm("Connect this device to your synced progress?")) return;
  store.set("key", m[1]); store.set("base", null); sync();
}
window.addEventListener("hashchange", takeKey);
document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });

function syncCard() {
  const on = !!store.get("key");
  return `<div class="card"><h2>Your devices</h2>
  <p class="muted small" style="margin-top:0">${on ? "Sync is on. Open the link on another device to see the same progress there. Keep it to yourself." : "Turn on sync to see the same progress on your computer and phone."}</p>
  <div class="row">${on ? `<button class="btn primary" data-sync="link">Copy device link</button>` : `<button class="btn primary" data-sync="on">Turn on sync</button>`}
  <label class="btn">Bring over Mac progress<input type="file" id="oldFile" accept=".json" hidden></label></div>
  <p class="muted small" id="syncMsg">${syncStatus}</p></div>`;
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-sync]"); if (!b) return;
  if (b.dataset.sync === "on") {
    store.set("key", [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, "0")).join(""));
    sync().then(render);
  } else {
    const link = location.origin + "/#key=" + store.get("key");
    navigator.clipboard.writeText(link).then(() => document.querySelector("#syncMsg").textContent = "Link copied.", () => prompt("Copy this link", link));
  }
});
/* data/progress.json from the Mac version: add what it has, never remove anything. */
document.addEventListener("change", async e => {
  if (e.target.id !== "oldFile" || !e.target.files[0]) return;
  let old; try { old = JSON.parse(await e.target.files[0].text()); } catch (err) {}
  if (!old || typeof old.done !== "object") return alert("That isn't the tracker's progress.json file.");
  MAPS.forEach(k => { state[k] = { ...old[k], ...state[k] }; });
  if (old.pendingParts) { state.pendingParts = old.pendingParts; applyPending(); }
  save(); render(); alert(`Brought over. ${Object.keys(state.done).length} achievements are ticked.`);
});

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

/* Achievements looked up on the wiki and published with the app. Applied once; only ever adds ticks. */
async function applyStart() {
  const s = await fetch("/start.json").then(r => r.ok ? r.json() : null).catch(() => null);
  if (!s || state.seeded === s.id || s.rsn.toLowerCase() !== state.rsn.toLowerCase()) return;
  s.done.forEach(id => state.done[id] = true);
  if (s.ach) { addAch(expandRuns(s.ach)); state.achAt = Date.parse(s.id + "T12:00:00Z"); }
  state.pendingParts = { ...s.bits }; state.seeded = s.id;
  applyPending(); save();
}
