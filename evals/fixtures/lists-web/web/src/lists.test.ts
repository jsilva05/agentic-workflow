import { describe, expect, it } from "vitest";
import { addItem, createList, createStore, getList } from "./lists.js";

describe("lists", () => {
  it("creates a list with a trimmed title", () => {
    const store = createStore();
    const list = createList(store, "ana", "  Groceries ");
    expect(getList(store, list.id)).toMatchObject({ ownerId: "ana", title: "Groceries", items: [] });
  });

  it("refuses an empty title", () => {
    expect(() => createList(createStore(), "ana", "  ")).toThrow(/title/);
  });

  it("lets only the owner add items", () => {
    const store = createStore();
    const list = createList(store, "ana", "Groceries");
    addItem(store, list.id, "ana", "Milk");
    expect(list.items).toEqual([{ text: "Milk", done: false }]);
    expect(() => addItem(store, list.id, "bo", "Eggs")).toThrow(/owner/);
  });
});
