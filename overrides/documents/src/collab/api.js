/**
 * Nextcloud build of the room requests: the rooms live in Nextcloud (lib/Controller/CollabController.php,
 * through puter.nextcloud.collab), not on a Puter worker. Same exports and protocol as upstream api.js, except
 * that Nextcloud keeps each room's updates as a numbered log without running Yjs: synchronizing asks for the
 * updates after the last one this page received and merges them here into the one update the protocol answers.
 */
import * as Y from 'yjs';
import { decode, encode } from './protocol.js';

export const WORKER_KEY = 'documents-collab-worker-v1';
export const WORKER_BUNDLE = 'worker/documents-worker.js';
export const SERVER = 'nextcloud';

export class CollabError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
  get network() { return this.status === 0; }
}

/** room → the number of the last update this page received. */
const received = new Map();

export async function call(puter, server, input) {
  // A synchronization without a state vector (joining) wants the whole room, from the first update.
  const sync = input.op === 'sync';
  const send = sync ? { op: 'sync', room: input.room, presence: input.presence ?? null, since: input.vector ? received.get(input.room) ?? 0 : 0 } : input;
  let res;
  try { res = await puter.nextcloud.collab(send); }
  catch { throw new CollabError('Could not reach the shared document. Check your connection; changes are kept and sent when it returns.'); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new CollabError(data?.message || 'Could not synchronize this document.', res.status || 500);
  if (!sync) return data;
  received.set(input.room, Math.max(data.seq, send.since));
  const updates = data.updates.map(u => decode(u));
  return { ...data, update: updates.length ? encode(updates.length === 1 ? updates[0] : Y.mergeUpdates(updates)) : '' };
}

export async function prepareCall(puter, server, input) {
  return () => puter.nextcloud.collab(input, { keepalive: true });
}

/** Nextcloud is always there: nothing to deploy. */
export async function deploy() { return SERVER; }
