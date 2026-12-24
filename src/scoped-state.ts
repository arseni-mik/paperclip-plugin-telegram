import type { PluginContext } from "@paperclipai/plugin-sdk";

type StateClient = PluginContext["state"];
type ScopeKey = Parameters<StateClient["get"]>[0];

/**
 * Since Paperclip 2026.1221 the host admits a worker's own timer, job and polling-loop calls only when they name a
 * company the plugin is configured for. A call at instance scope names none, so the host refuses it with "Missing or
 * unknown invocation scope" as soon as any other invocation is running. That broke every background job and the
 * Telegram polling loop (button presses included).
 *
 * This plugin serves one company, so its state lives in that company's scope. Reads fall back to the old instance
 * entry once and copy it over, so nothing stored before the change is lost.
 */
export function withCompanyState(ctx: PluginContext, getCompanyId: () => string | null): PluginContext {
  const raw = ctx.state;
  // Keys deleted in this process: never read their old instance entry back, even if it could not be deleted.
  const deleted = new Set<string>();
  const idOf = (input: ScopeKey) => `${input.namespace ?? "default"}/${input.stateKey}`;

  const scoped = (input: ScopeKey): ScopeKey => {
    const companyId = getCompanyId();
    if (input.scopeKind !== "instance" || !companyId) return input;
    return { ...input, scopeKind: "company", scopeId: companyId };
  };

  const state: StateClient = {
    async get(input) {
      const next = scoped(input);
      const value = await raw.get(next);
      if (value !== null && value !== undefined) return value;
      if (next === input || deleted.has(idOf(input))) return value;
      // Not stored in company scope yet: look at the old instance entry. It can be refused by the host while other
      // work is running; that only means "not migrated yet", never a failure of the read.
      let old: unknown = null;
      try {
        old = await raw.get(input);
      } catch {
        return value;
      }
      if (old !== null && old !== undefined) {
        try {
          await raw.set(next, old);
        } catch {
          // Copied on a later read.
        }
      }
      return old ?? value;
    },
    set: async (input, value) => {
      deleted.delete(idOf(input));
      await raw.set(scoped(input), value);
    },
    delete: async (input) => {
      const next = scoped(input);
      await raw.delete(next);
      if (next !== input) {
        deleted.add(idOf(input));
        try {
          await raw.delete(input);
        } catch {
          // Left in place; `deleted` keeps it from being read back.
        }
      }
    },
  };

  return { ...ctx, state };
}
