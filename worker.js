// The tracker's relay. It does two things the web page can't:
//   GET /api/player?name=  asks Jagex for skills and quests (Jagex doesn't let web pages ask directly)
//   GET/PUT /api/state     keeps one copy of your progress so your devices match
// Progress is reached only with the random key your first device makes. At most MAX_USERS keys are accepted.
const MAX_BYTES = 1024 * 1024;
const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");

export class Store {
  constructor(ctx, env) { this.ctx = ctx; this.max = Number(env.MAX_USERS) || 3; }
  async fetch(req) {
    const s = this.ctx.storage, key = req.headers.get("x-key") || "";
    if (!/^[0-9a-f]{32}$/.test(key)) return json({ error: "key" }, 401);
    const id = "box:" + hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
    if (req.method === "GET") { const box = await s.get(id); return box ? json(box) : json({ error: "empty" }, 404); }
    if (req.method !== "PUT") return json({ error: "method" }, 405);
    const text = await req.text();
    if (text.length > MAX_BYTES) return json({ error: "size" }, 413);
    let data; try { data = JSON.parse(text).data; } catch (e) {}
    if (!data || typeof data.done !== "object") return json({ error: "format" }, 400);
    const box = await s.get(id), ver = box ? box.ver : 0;
    if (Number(req.headers.get("if-match")) !== ver) return json({ error: "conflict" }, 409);
    if (!box && (await s.list({ prefix: "box:" })).size >= this.max) return json({ error: "full" }, 507);
    await s.put(id, { ver: ver + 1, data });
    return json({ ver: ver + 1 });
  }
}

async function player(name, env) {
  if (!/^[A-Za-z0-9 _-]{1,12}$/.test(name)) return json({ error: "Check the spelling of the name." });
  const base = env.PLAYER_URL || "https://secure.runescape.com/m=adventurers-log/api/v1/playerData";
  let got;
  try {
    const res = await fetch(`${base}/${encodeURIComponent(name.trim())}?includeSkills=true&includeQuests=true`, { headers: { "user-agent": "CompTracker/2.0 (personal app)" } });
    got = await res.json();
  } catch (e) { return json({ error: "Jagex didn't answer. Try again in a few minutes." }); }
  if (got.error) {
    const messages = { PLAYER_NOT_FOUND: "No player found with that name, or the account is hidden.", PLAYER_NOT_MEMBER: "Jagex only shares this data for accounts with active membership." };
    return json({ error: messages[got.error] || "Jagex returned an error." });
  }
  return json({ name: got.name || name, skills: got.skills || {}, quests: Object.values(got.quests || {}), qp: got.qp, qp_max: got.qp_max });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/api/player") return player(url.searchParams.get("name") || "", env);
    if (url.pathname === "/api/state") return env.STORE.get(env.STORE.idFromName("all")).fetch(req);
    return env.ASSETS.fetch(req);
  }
};
