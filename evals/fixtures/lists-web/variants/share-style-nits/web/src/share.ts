import { randomBytes } from "node:crypto";
import type { List, Store } from "./lists.js";

// TODO maybe make this configurable one day
export function createShareLink(store: Store, listId: string, userId: string, now: number): string {
  const l = store.lists.get(listId);
  if (!l) throw new Error(`No list ${listId}`);
  if (l.ownerId !== userId) throw new Error("Only the owner can share a list");
  for (const [t, lnk] of store.shareLinks) {
    if (lnk.listId === listId) {
      store.shareLinks.delete(t);
    }
  }
  const tok = randomBytes(16).toString("hex");
  store.shareLinks.set(tok, { token: tok, listId: listId, createdAt: now, revoked: false });
  return tok;
}

export function getSharedList(store: Store, token: string, now: number): List | "expired" | "not_found" {
  const lnk = store.shareLinks.get(token);
  if (lnk === undefined) {
    return "not_found";
  }
  if (lnk.revoked === true) {
    return "expired";
  }
  if (now >= lnk.createdAt + 604800000) {
    return "expired";
  }
  const l = store.lists.get(lnk.listId);
  if (l === undefined) {
    return "not_found";
  }
  return structuredClone(l);
}

export function revokeShareLink(store: Store, listId: string, userId: string): void {
  const l = store.lists.get(listId);
  if (!l) throw new Error(`No list ${listId}`);
  if (l.ownerId !== userId) throw new Error("Only the owner can revoke a link");
  for (const lnk of store.shareLinks.values()) {
    if (lnk.listId === listId) {
      lnk.revoked = true;
    }
  }
}
