/**
 * Nextcloud build: a file's room is the one Nextcloud has open for it (CollabController), the same for everyone
 * who can open the file, so nothing is remembered per account. Same exports as upstream room-memory.js.
 */
import { SERVER } from './api.js';

const sdk = () => (typeof puter !== 'undefined' ? puter : null);

/** The room open for a file now, or null: opening the file then starts one (views/collab.js, patched). */
export async function rememberedRoom(path) {
  const owner = sdk();
  if (!owner?.nextcloud?.collab || !path) return null;
  const res = await owner.nextcloud.collab({ op: 'find', path });
  if (!res.ok) throw Object.assign(new Error('Could not look up the shared document.'), { status: res.status });
  const { room } = await res.json();
  return room ? { server: SERVER, room } : null;
}

// Nextcloud ties rooms to files itself (the file id), across renames.
export async function rememberRoom() {}
export async function rememberFile() {}
export async function fileOfRoom() { return null; }
export async function moveRoom() {}
export const forgetRoom = async () => {};

/** A shared file was deleted: the people still in its room are told. Best effort. */
export async function endRoom(path) {
  try {
    const room = await rememberedRoom(path);
    if (room) await (await import('./api.js')).call(sdk(), room.server, { op: 'stop', room: room.room });
  } catch (e) { console.warn('[documents] sharing of the deleted document could not be stopped', e); }
}
