/**
 * Version history on Nextcloud's own file versions (replaces upstream src/lib/versions.js at build time;
 * same exports). Nextcloud keeps a version on every save, follows the file through renames and moves, and
 * expires old ones, so the snapshot files upstream writes to Documents/.versions/ are not written at all.
 * A version's name and author are Nextcloud's version label and author, not a .json beside it.
 */
import { clipText } from '../core/text.js';

const nc = () => globalThis.puter.nextcloud.versions;

export const VERSION_INTERVAL_MS = 10 * 60 * 1000;
export const MAX_VERSIONS = 30;
export const VERSIONS_DIR = 'Documents/.versions';
export const ELSEWHERE_VERSIONS_DIR = 'Documents/.versions-by-id';

const fileRef = (path, uid) => (uid ? { path, uid } : path);
const entry = (v) => ({ path: v.path, name: v.label || new Date(v.at).toISOString(), time: v.at, size: v.size, label: v.label, author: v.author });

/** The document's versions, newest first: { path, name, time, size, label, author } (the current one only when named). */
export async function listVersions(path, { uid = null } = {}) {
  if (!path && !uid) return [];
  return (await nc().list(fileRef(path, uid))).filter((v) => !v.current || v.label).map(entry);
}

/** Name the state the file has now (its last save) when a label is given; every save is a version already. */
export async function saveVersion(path, blob, { now = Date.now(), meta = null, uid = null } = {}) {
  if (!path || !blob) return null;
  // The app's own label (live editing's "Before the shared changes") never replaces a name the user gave.
  const label = meta?.label ? clipText(String(meta.label), 120) : '';
  const named = label ? await nc().labelCurrent(fileRef(path, uid), label, { replace: label !== 'Before the shared changes' }) : null;
  return named ? entry(named) : { path: null, name: '', time: now, size: blob.size };
}

export async function readVersionMeta(version) {
  return { author: clipText(String(version.author || ''), 120), label: clipText(String(version.label || ''), 120) };
}
export async function writeVersionMeta(version, meta) {
  const clean = { author: clipText(String(meta.author || ''), 120), label: clipText(String(meta.label || ''), 120) };
  await nc().label(version.path, clean.label);
  return clean;
}
export const metaPath = (versionPath) => versionPath;

/** After a save: there is a version of it already. Resolves the time to count the next one from. */
export async function snapshotIfDue(path, blob, lastTime, { now = Date.now() } = {}) {
  return now;
}
export function shouldSnapshot(lastTime, now, interval = VERSION_INTERVAL_MS) {
  return lastTime == null || now - lastTime >= interval;
}

// Nextcloud keeps a file's versions with the file through renames, moves, deletion (trash) and expiry.
export const versionsFolder = () => null;
export const resolveVersionsFolder = async () => null;
export const clearStaleVersions = async () => {};
export const renameVersions = async () => {};
export const deleteVersions = async () => {};

export function versionName(time) {
  return `${new Date(time).toISOString().replace(/[:.]/g, '-')}.docx`;
}
export const parseVersionTime = () => null;
