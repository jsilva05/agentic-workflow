import { describe, expect, it } from "vitest";
import { createList, createStore } from "./lists.js";
import { createShareLink, getSharedList } from "./share.js";

const DAY = 24 * 60 * 60 * 1000;

describe("share links", () => {
  it("lets the owner create a link and nobody else", () => {
    const store = createStore();
    const list = createList(store, "ana", "Groceries");
    expect(createShareLink(store, list.id, "ana", 0)).toMatch(/^[0-9a-f]{32}$/);
    expect(() => createShareLink(store, list.id, "bo", 0)).toThrow(/owner/);
  });

  it("expires exactly 7 days after creation", () => {
    const store = createStore();
    const list = createList(store, "ana", "Groceries");
    const token = createShareLink(store, list.id, "ana", 0);
    expect(getSharedList(store, token, 7 * DAY - 1)).toMatchObject({ title: "Groceries" });
    expect(getSharedList(store, token, 7 * DAY)).toBe("expired");
  });

  it("returns not_found for an unknown token", () => {
    expect(getSharedList(createStore(), "nope", 0)).toBe("not_found");
  });

  it("replaces the old link when a new one is created", () => {
    const store = createStore();
    const list = createList(store, "ana", "Groceries");
    const first = createShareLink(store, list.id, "ana", 0);
    createShareLink(store, list.id, "ana", 1);
    expect(getSharedList(store, first, 2)).toBe("not_found");
  });
});
