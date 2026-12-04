/** Shopping lists, kept in memory. Every function takes the store so tests start clean. */

export interface Item {
  text: string;
  done: boolean;
}

export interface List {
  id: string;
  ownerId: string;
  title: string;
  items: Item[];
}

export interface ShareLink {
  token: string;
  listId: string;
  createdAt: number;
  revoked: boolean;
}

export interface Store {
  lists: Map<string, List>;
  shareLinks: Map<string, ShareLink>;
}

export function createStore(): Store {
  return { lists: new Map(), shareLinks: new Map() };
}

let nextId = 1;

export function createList(store: Store, ownerId: string, title: string): List {
  const trimmed = title.trim();
  if (!trimmed) throw new Error("A list needs a title");
  const list: List = { id: `list-${nextId++}`, ownerId, title: trimmed, items: [] };
  store.lists.set(list.id, list);
  return list;
}

export function getList(store: Store, id: string): List | undefined {
  return store.lists.get(id);
}

export function addItem(store: Store, listId: string, userId: string, text: string): Item {
  const list = store.lists.get(listId);
  if (!list) throw new Error(`No list ${listId}`);
  if (list.ownerId !== userId) throw new Error("Only the owner can change a list");
  const item: Item = { text: text.trim(), done: false };
  list.items.push(item);
  return item;
}
