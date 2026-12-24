import { describe, expect, it } from "vitest";
import type { PluginContext } from "@paperclipai/plugin-sdk";
import { withCompanyState } from "../src/scoped-state.js";

type Key = { scopeKind: string; scopeId?: string; namespace?: string; stateKey: string };
const id = (k: Key) => `${k.scopeKind}:${k.scopeId ?? ""}:${k.stateKey}`;

function fakeCtx(opts: { refuseInstance?: boolean } = {}) {
  const store = new Map<string, unknown>();
  const state = {
    async get(k: Key) {
      if (opts.refuseInstance && k.scopeKind === "instance") throw new Error("Missing or unknown invocation scope");
      return store.has(id(k)) ? store.get(id(k)) : null;
    },
    async set(k: Key, v: unknown) {
      store.set(id(k), v);
    },
    async delete(k: Key) {
      if (opts.refuseInstance && k.scopeKind === "instance") throw new Error("Missing or unknown invocation scope");
      store.delete(id(k));
    },
  };
  return { ctx: { state, marker: 1 } as unknown as PluginContext, store };
}

describe("withCompanyState", () => {
  it("stores instance-scope keys in the company scope", async () => {
    const { ctx, store } = fakeCtx();
    const s = withCompanyState(ctx, () => "co1");
    await s.state.set({ scopeKind: "instance", stateKey: "a" }, 5);
    expect([...store.keys()]).toEqual(["company:co1:a"]);
    expect(await s.state.get({ scopeKind: "instance", stateKey: "a" })).toBe(5);
  });

  it("leaves other scopes alone and keeps the rest of the context", async () => {
    const { ctx, store } = fakeCtx();
    const s = withCompanyState(ctx, () => "co1");
    await s.state.set({ scopeKind: "company", scopeId: "co2", stateKey: "b" }, 1);
    expect([...store.keys()]).toEqual(["company:co2:b"]);
    expect((s as unknown as { marker: number }).marker).toBe(1);
  });

  it("passes instance scope through until the company is known", async () => {
    const { ctx, store } = fakeCtx();
    const s = withCompanyState(ctx, () => null);
    await s.state.set({ scopeKind: "instance", stateKey: "a" }, 1);
    expect([...store.keys()]).toEqual(["instance::a"]);
  });

  it("copies an old instance entry into the company scope on first read", async () => {
    const { ctx, store } = fakeCtx();
    store.set("instance::offset", 42);
    const s = withCompanyState(ctx, () => "co1");
    expect(await s.state.get({ scopeKind: "instance", stateKey: "offset" })).toBe(42);
    expect(store.get("company:co1:offset")).toBe(42);
  });

  it("treats a refused instance read as 'not migrated'", async () => {
    const { ctx } = fakeCtx({ refuseInstance: true });
    const s = withCompanyState(ctx, () => "co1");
    expect(await s.state.get({ scopeKind: "instance", stateKey: "x" })).toBeNull();
  });

  it("does not read a deleted key back from the old entry", async () => {
    const { ctx, store } = fakeCtx({ refuseInstance: true });
    store.set("instance::gone", "old");
    store.set("company:co1:gone", "new");
    const s = withCompanyState(ctx, () => "co1");
    await s.state.delete({ scopeKind: "instance", stateKey: "gone" });
    expect(await s.state.get({ scopeKind: "instance", stateKey: "gone" })).toBeNull();
  });
});
