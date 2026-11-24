/**
 * Version history on Nextcloud's own file versions (replaces upstream src/lib/versions.js at build time;
 * same exports). Nextcloud keeps a version on every save, follows the file through renames and moves, and
 * expires old ones, so the snapshot files upstream writes to Spreadsheets/.versions/ are not written at all.
 *
 *  automatic snapshots  nothing to do: every save is a version
 *  a labelled snapshot  ("Save version", Before restore, Before overwrite) names the version the file is now
 *  list / read / delete Nextcloud's versions of the file (the current one only when it has a name)
 */

const nc = () => globalThis.puter.nextcloud.versions;

export const VERSIONS_DIR = '.versions';
export const AUTO_VERSION_MS = 10 * 60 * 1000;
export const MAX_VERSIONS = 30;
export const RESTORE_LABEL = 'Before restore';
export const OVERWRITE_LABEL = 'Before overwrite';

const fileOf = (file) => (typeof file === 'string' || !file ? { path: file || null, uid: null } : { path: file.path || null, uid: file.uid || null });
const entry = (v) => ({ name: v.label || new Date(v.at).toISOString(), path: v.path, at: v.at, label: v.label, size: v.size });

/** Snapshots of a document, newest first: [{ name, path, at, label, size }]. */
export async function listVersions(file) {
  const f = fileOf(file);
  if (!f.path && !f.uid) return [];
  return (await nc().list(f)).filter((v) => !v.current || v.label).map(entry);
}

/** The state the file has now becomes a version with `label`; without one, the save already made a version. */
export async function saveVersion(file, blob, label = '', when = new Date()) {
  const f = fileOf(file);
  // The app's own labels never replace a name the user gave the same version.
  const named = label ? await nc().labelCurrent(f, label, { replace: label !== RESTORE_LABEL && label !== OVERWRITE_LABEL }) : null;
  return named ? entry(named) : { name: '', path: null, at: when.getTime(), label, size: blob?.size ?? 0 };
}

export const deleteVersion = (versionPath) => nc().remove(versionPath);
export const readVersion = async (versionPath) => (await nc().read(versionPath)).arrayBuffer();

/** Due as upstream decides; a "snapshot" here costs nothing (see saveVersion). */
export function dueForVersion(lastAt, now = Date.now(), every = AUTO_VERSION_MS) {
  return lastAt == null || now - lastAt >= every;
}

// Nextcloud keeps a file's versions with the file through renames, moves, deletion (trash) and expiry.
export const versionsFolder = () => null;
export const adoptVersionsByUid = async () => false;
export const pruneVersions = async () => 0;
export const removeVersions = async () => false;
export const parkVersions = async () => [];
export const moveVersions = async () => false;

export function versionFileName(when = new Date(), label = '') {
  return `${when.toISOString()}${label ? ` ${label}` : ''}.xlsx`;
}
export const parseVersionName = () => null;
