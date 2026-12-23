// Server side of the write API and the change agent. team.mjs hands over three kinds of
// request and keeps everything else. All saving goes through the server's one queue, so a
// program's write and a person's click can never overwrite each other.
import { apply } from "./src/lib/actions.js";
import { redact, can } from "./src/lib/access.js";
import { apiWrite } from "./src/lib/apiWrite.js";
import { tokenLive } from "./src/lib/api.js";
import { changeAgent } from "./agent.mjs";

const MAX_BODY = 1000000;
const answer = (status, body) => ({ status, body });

const TOO_LARGE = answer(413, { error: "Too large. Send at most 1 MB." });

async function readJson(req) {
  let text = "",
    size = 0;
  req.setEncoding("utf8");
  for await (const part of req) {
    size += Buffer.byteLength(part);
    // Read an oversized body to the end without keeping it, so the caller gets an answer
    // instead of a cut connection. Far too large, and the connection is simply closed.
    if (size > 20 * MAX_BODY) return { bad: TOO_LARGE };
    if (size <= MAX_BODY) text += part;
  }
  if (size > MAX_BODY) return { bad: TOO_LARGE };
  if (!text.trim()) return { body: undefined };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { bad: answer(400, { error: "The body is not valid JSON." }) };
  }
}

export async function integrations({ read, save, hash, takeTurn, announce, broadcast, env = process.env }) {
  const agent = await changeAgent(env);

  /** Save a new state and tell webhooks and open screens, as a click on screen does. */
  async function commit(before, after, actor) {
    try {
      await save(after, actor.id, after.audit[0]?.action || "API");
    } catch (e) {
      if (/Stale/.test(e?.message)) return false;
      throw e;
    }
    for (const entry of after.audit) {
      if (entry.id === before.audit[0]?.id) break;
      announce(after, entry);
    }
    broadcast({ type: "workspace.updated", serial: after.serial || 0, actor: actor.name, action: after.audit[0]?.action || "API", at: after.audit[0]?.at || new Date().toISOString() });
    return true;
  }
  const BUSY = answer(409, { error: "Another change was saved at the same moment. Send the request again." });

  /** The token and its person, read again so a token revoked a moment ago stops at once. */
  const signedIn = (state, bearer) => {
    const token = state.apiTokens?.find((x) => x.hash === hash(bearer));
    const user = token && tokenLive(token) && state.users.find((x) => x.id === token.userId && !x.disabled);
    return user ? { token, user } : null;
  };

  /** Run the agent on what this person may see, then save its proposal as a draft that waits for a person. */
  async function draft(userId, notice, via) {
    const state = await read(),
      user = state.users.find((x) => x.id === userId && !x.disabled);
    if (!user || !can(state, user, "gateways")) return answer(403, { error: "Your role cannot use the AI agent. Ask an Admin for the AI permission." });
    const out = await agent.draft(userId, redact(state, user), notice);
    if (!out.ok) return answer(out.status, { error: out.message, steps: out.steps || [] });
    return takeTurn(async () => {
      const latest = await read(),
        now = latest.users.find((x) => x.id === userId && !x.disabled);
      if (!now) return answer(403, { error: "Account unavailable." });
      const r = apply({ ...latest, currentUserId: userId }, "operation", {
        kind: "agentPropose",
        fields: { proposal: out.proposal, notice, source: out.source, steps: out.steps, flags: out.flags },
      });
      if (r.error) return answer(422, { error: r.error });
      if (via) r.state.audit = r.state.audit.map((e, i) => (i < r.state.audit.length - latest.audit.length ? { ...e, via: "API", detail: [e.detail, "by API token " + via].filter(Boolean).join(" · ") } : e));
      if (!(await commit(latest, r.state, now))) return BUSY;
      const seen = redact(r.state, now);
      return { ...answer(201, { data: seen.agentDrafts.find((d) => d.id === r.result) }), state: seen, id: r.result };
    });
  }

  return {
    agent: { mode: agent.mode, model: agent.model },

    /** Any /api/v1 request that is not a GET. */
    async write(req, bearer) {
      const { body, bad } = await readJson(req);
      if (bad) return bad;
      if (/^\/api\/v1\/agent\/drafts\/?(\?|$)/.test(req.url)) {
        const me = signedIn(await read(), bearer);
        if (!me) return answer(401, { error: "This token no longer works." });
        if (req.method !== "POST") return answer(405, { error: "Use POST with { notice }." });
        if (me.token.access !== "write") return answer(403, { error: "This token can only read. Ask an Admin for a token that can write." });
        const { status, body: reply } = await draft(me.user.id, body?.notice, me.token.name);
        return answer(status, reply);
      }
      return takeTurn(async () => {
        const state = await read(),
          me = signedIn(state, bearer);
        if (!me) return answer(401, { error: "This token no longer works." });
        const out = apiWrite(state, me.user, me.token, req.method, req.url, body, {
          key: req.headers["idempotency-key"],
          ifMatch: req.headers["if-match"],
        });
        if (out.state && !(await commit(state, out.state, me.user))) return BUSY;
        return answer(out.status, out.body);
      });
    },

    /** The "Draft with AI" screen. The caller has already checked the session. */
    async fromScreen(userId, body) {
      const out = await draft(userId, body?.notice);
      return answer(out.status, out.state ? { id: out.id, state: out.state } : out.body);
    },
  };
}
