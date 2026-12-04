import { describe, expect, it } from "vitest";
import { createList, createStore } from "./lists.js";
import { createShareLink, getSharedList, revokeShareLink } from "./share.js";

const DAY = 24 * 60 * 60 * 1000;

describe("share links", () => {
  it("lets the owner create a link and nobody else", () => {
    const store = createStore();
    const list = createList(store, "ana", "Groceries");
    expect(createShareLink(store, list.id, "ana", 0)).toMatch(/^[0-9a-f]{32}$/);
    expect(() => createShareLink(store, list.id, "bo", 0)).toThrow(/owner/);
  });

  it("works before expiry and not long after", () => {
    const store = createStore();
    const list = createList(store, "ana", "Groceries");
    const token = createShareLink(store, list.id, "ana", 0);
    expect(getSharedList(store, token, DAY)).toMatchObject({ title: "Groceries" });
    expect(getSharedList(store, token, 30 * DAY)).toBe("expired");
  });

  it("treats a revoked link as expired", () => {
    const store = createStore();
    const list = createList(store, "ana", "Groceries");
    const token = createShareLink(store, list.id, "ana", 0);
    revokeShareLink(store, list.id, "ana");
    expect(getSharedList(store, token, 1)).toBe("expired");
  });
});
