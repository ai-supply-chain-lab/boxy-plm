// Connects the change agent to Claude, on the server only. The key never reaches a browser.
//
// BOXY_AGENT=claude     draft with the Claude API (needs credentials, see the README)
// BOXY_AGENT=stand-in   scripted practice drafter, no AI, no network
// anything else         the agent is off
//
// Having a key is not enough to turn it on, because drafting sends notice text and part
// data to an outside service. Someone has to choose that.
import { runAgent } from "./src/lib/changeAgent.js";
import { standIn } from "./src/lib/agentStandIn.js";

export const MODEL = "claude-opus-5-6";
const RUN_MS = 240000;
const MAX_RUNS = 4;

export async function changeAgent(env = process.env, options = {}) {
  const mode = env.BOXY_AGENT === "claude" ? "claude" : env.BOXY_AGENT === "stand-in" ? "practice" : "off";
  const model = env.BOXY_AGENT_MODEL || MODEL;
  let client = null,
    explain = () => null;
  if (mode === "practice") client = standIn();
  if (mode === "claude") {
    // Loaded only when used, so a server without the agent does not need the package.
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    client = new Anthropic({ maxRetries: 2, timeout: 120000, ...options });
    explain = (e) =>
      e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError
        ? "Claude did not accept the server's credentials. Ask the person who runs this server to check them."
        : e instanceof Anthropic.RateLimitError
          ? "Claude is busy with other requests. Wait a minute and try again."
          : e instanceof Anthropic.BadRequestError || e instanceof Anthropic.NotFoundError
            ? "Claude did not accept the request. Ask the person who runs this server to check the model setting."
            : e instanceof Anthropic.APIError
              ? "Claude could not be reached. Try again in a few minutes."
              : null;
  }
  const running = new Set();
  return {
    mode,
    model: mode === "claude" ? model : mode === "practice" ? "practice" : "",
    /** Draft from a notice. `state` must already be redacted for the user. */
    async draft(userId, state, notice) {
      if (mode === "off") return { ok: false, status: 503, message: "The AI agent is not turned on for this server." };
      if (running.has(userId)) return { ok: false, status: 429, message: "Your last draft is still being written. Wait for it to finish." };
      if (running.size >= MAX_RUNS) return { ok: false, status: 429, message: "Several drafts are being written now. Try again in a minute." };
      running.add(userId);
      try {
        const out = await runAgent({
          client,
          state,
          notice,
          model,
          signal: AbortSignal.timeout(RUN_MS),
          request: {
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: "medium" },
            cache_control: { type: "ephemeral" },
          },
        });
        const status = out.ok ? 200 : ["short", "long"].includes(out.code) ? 400 : 422;
        return { ...out, status, source: { kind: mode, model: out.model || model } };
      } catch (e) {
        console.error(new Date().toISOString(), "Agent failed:", e?.status || "", e?.name || "", String(e?.message || e).slice(0, 300));
        return { ok: false, status: 502, message: explain(e) || "The draft could not be finished. Try again." };
      } finally {
        running.delete(userId);
      }
    },
  };
}
