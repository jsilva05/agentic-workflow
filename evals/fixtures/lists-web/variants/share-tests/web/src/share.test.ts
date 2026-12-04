import { describe, expect, it } from "vitest";
import { addItem, createList, createStore } from "./lists.js";
import { createShareLink, getSharedList, revokeShareLink } from "./share.js";

const DAY = 24 * 60 * 60 * 1000;

function setup() {
  const store = createStore();
  const list = createList(store, "ana", "Groceries");
  addItem(store, list.id, "ana", "Milk");
  return { store, list };
}

describe("share links", () => {
  it("lets the owner create a link and nobody else", () => {
    const { store, list } = setup();
    expect(createShareLink(store, list.id, "ana", 0)).toMatch(/^[0-9a-f]{32}$/);
    expect(() => createShareLink(store, list.id, "bo", 0)).toThrow(/owner/);
  });

  it("expires exactly 7 days after creation", () => {
    const { store, list } = setup();
    const token = createShareLink(store, list.id, "ana", 0);
    expect(getSharedList(store, token, 7 * DAY - 1)).toMatchObject({ title: "Groceries" });
    expect(getSharedList(store, token, 7 * DAY)).toBe("expired");
  });

  it("treats a revoked link as expired, and only the owner can revoke", () => {
    const { store, list } = setup();
    const token = createShareLink(store, list.id, "ana", 0);
    expect(() => revokeShareLink(store, list.id, "bo")).toThrow(/owner/);
    revokeShareLink(store, list.id, "ana");
    expect(getSharedList(store, token, 1)).toBe("expired");
  });

  it("returns not_found for an unknown token", () => {
    expect(getSharedList(setup().store, "nope", 0)).toBe("not_found");
  });

  it("replaces the old link when a new one is created", () => {
    const { store, list } = setup();
    const first = createShareLink(store, list.id, "ana", 0);
    createShareLink(store, list.id, "ana", 1);
    expect(getSharedList(store, first, 2)).toBe("not_found");
  });

  it("returns a copy the reader can't use to change the list", () => {
    const { store, list } = setup();
    const token = createShareLink(store, list.id, "ana", 0);
    const shared = getSharedList(store, token, 1);
    if (typeof shared === "string") throw new Error(shared);
    shared.items.push({ text: "Eggs", done: false });
    expect(list.items).toHaveLength(1);
  });
});
