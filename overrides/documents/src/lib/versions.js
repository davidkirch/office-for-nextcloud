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
// `version`: the version's DAV address, which names it. `file`: the file it is a version of, to check a name took.
const entry = (v, file) => ({ path: v.path, version: v.path, file, name: v.label || new Date(v.at).toISOString(), time: v.at, size: v.size, label: v.label, author: v.author });
/** The editors' own names, which never replace one the user gave the same version. */
const APP_LABELS = ['Before the shared changes', 'Before restore'];

/**
 * The document's versions, newest first: { path, name, time, size, label, author } (the current one only when named).
 * The current version is the file itself (Nextcloud serves no copy of it under versions/): it is read from the file,
 * and marked `current`, as there is nothing to restore.
 */
export async function listVersions(path, { uid = null } = {}) {
  if (!path && !uid) return [];
  const file = fileRef(path, uid);
  return (await nc().list(file)).filter((v) => !v.current || v.label)
    .map((v) => (v.current ? { ...entry(v, file), path: path || v.path, current: true } : entry(v, file)));
}

/** PROPPATCH answers 207 whether or not the name was kept: the listing tells. */
async function checkLabel(file, url, label) {
  if (!file) return;
  const kept = (await nc().list(file)).find((v) => v.path === url);
  if (kept && kept.label !== label) throw new Error('Nextcloud did not keep the name for this version.');
}

/**
 * Name the state the file has now (its last save). Every save is a version already: without a name there is no new
 * version to make, and null says so (the editors ask for a name, and save pending edits first).
 */
export async function saveVersion(path, blob, { now = Date.now(), meta = null, uid = null } = {}) {
  if (!path || !blob) return null;
  const label = meta?.label ? clipText(String(meta.label).trim(), 120) : '';
  if (!label) return null;
  const file = fileRef(path, uid);
  // The app's own labels ("Before restore", live editing's "Before the shared changes") never replace a name the user gave.
  const named = await nc().labelCurrent(file, label, { replace: !APP_LABELS.includes(label) });
  if (named?.label === label) await checkLabel(file, named.path, label);
  return named ? entry(named, file) : null;
}

export async function readVersionMeta(version) {
  return { author: clipText(String(version.author || ''), 120), label: clipText(String(version.label || ''), 120) };
}
export async function writeVersionMeta(version, meta) {
  const clean = { author: clipText(String(meta.author || ''), 120), label: clipText(String(meta.label || ''), 120) };
  const url = version.version || version.path;
  await nc().label(url, clean.label);
  await checkLabel(version.file, url, clean.label);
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
