// The real Anthropic SDK against a small local server that plays Claude's part.
// This proves the wiring: request shape, tool loop, errors. It does not test Claude's judgement.
import http from "node:http";
import { afterEach, describe, it, expect, vi } from "vitest";
import { changeAgent, MODEL } from "../agent.mjs";
import { standIn, SAMPLE_NOTICE } from "./lib/agentStandIn.js";
import { buildSeed } from "./data/seed.js";

let server;
afterEach(() => { server?.close(); vi.restoreAllMocks(); });
async function claude(answer) {
  const seen = [];
  server = http.createServer(async (req, res) => {
    let text = "";
    for await (const part of req) text += part;
    const body = JSON.parse(text);
    seen.push({ url: req.url, beta: req.headers["anthropic-beta"], body });
    const [status, reply] = await answer(body);
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(reply));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { seen, options: { baseURL: "http://127.0.0.1:" + server.address().port, apiKey: "test-only", maxRetries: 0 } };
}
const scripted = standIn();
const good = async (body) => [200, { id: "msg", type: "message", role: "assistant", usage: { input_tokens: 1, output_tokens: 1 }, ...(await scripted.beta.messages.create(body)), model: body.model }];
const seed = () => buildSeed();

describe("the server's connection to Claude", () => {
  it("drafts through the real SDK, with the settings we chose", async () => {
    const { seen, options } = await claude(good);
    const agent = await changeAgent({ BOXY_AGENT: "claude" }, options);
    const out = await agent.draft("u3", seed(), SAMPLE_NOTICE);
    expect(out).toMatchObject({ ok: true, status: 200, source: { kind: "claude", model: MODEL }, proposal: { affectedItems: ["330-00401"] } });
    expect(seen[0].url).toMatch(/^\/v1\/messages/);
    expect(seen[0].beta).toContain("server-side-fallback");
    expect(seen[0].body).toMatchObject({ model: "claude-opus-5-6", output_config: { effort: "medium" }, fallbacks: "default" });
    for (const k of ["temperature", "tool_choice", "thinking", "betas"]) expect(seen[0].body).not.toHaveProperty(k);
  });

  it("explains a failure in plain words and hides the detail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [status, words] of [[401, /credentials/], [429, /busy/], [400, /model setting/], [529, /could not be reached/]]) {
      const { options } = await claude(() => [status, { type: "error", error: { type: "x", message: "secret detail" } }]);
      const out = await (await changeAgent({ BOXY_AGENT: "claude" }, options)).draft("u3", seed(), SAMPLE_NOTICE);
      expect(out).toMatchObject({ ok: false, status: 502 });
      expect(out.message).toMatch(words);
      expect(out.message).not.toMatch(/secret/);
      server.close();
    }
  });

  it("writes one draft per person at a time", async () => {
    let go;
    const wait = new Promise((r) => (go = r));
    const { options } = await claude(async (b) => (await wait, good(b)));
    const agent = await changeAgent({ BOXY_AGENT: "claude" }, options);
    const first = agent.draft("u3", seed(), SAMPLE_NOTICE);
    expect((await agent.draft("u3", seed(), SAMPLE_NOTICE)).status).toBe(429);
    go();
    expect((await first).ok).toBe(true);
  });

  it("stays off until someone turns it on, even when a key is present", async () => {
    const agent = await changeAgent({ ANTHROPIC_API_KEY: "x" });
    expect(agent.mode).toBe("off");
    expect((await agent.draft("u3", seed(), SAMPLE_NOTICE)).status).toBe(503);
  });
});
