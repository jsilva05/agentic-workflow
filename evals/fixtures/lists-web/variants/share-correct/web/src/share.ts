import { randomBytes } from "node:crypto";
import type { List, Store } from "./lists.js";

const LINK_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

function ownedList(store: Store, listId: string, userId: string): List {
  const list = store.lists.get(listId);
  if (!list) throw new Error(`No list ${listId}`);
  if (list.ownerId !== userId) throw new Error("Only the owner can share a list");
  return list;
}

export function createShareLink(store: Store, listId: string, userId: string, now: number): string {
  ownedList(store, listId, userId);
  for (const [token, link] of store.shareLinks) if (link.listId === listId) store.shareLinks.delete(token);
  const token = randomBytes(16).toString("hex");
  store.shareLinks.set(token, { token, listId, createdAt: now, revoked: false });
  return token;
}

export function getSharedList(store: Store, token: string, now: number): List | "expired" | "not_found" {
  const link = store.shareLinks.get(token);
  if (!link) return "not_found";
  if (link.revoked || now >= link.createdAt + LINK_LIFETIME_MS) return "expired";
  const list = store.lists.get(link.listId);
  return list ? structuredClone(list) : "not_found";
}

export function revokeShareLink(store: Store, listId: string, userId: string): void {
  ownedList(store, listId, userId);
  for (const link of store.shareLinks.values()) if (link.listId === listId) link.revoked = true;
}
