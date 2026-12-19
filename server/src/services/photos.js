// Profile photographs: small JPEG/PNG/WebP data URLs (the browser crops and resizes them to
// 320×320 before upload). Validated by size and file signature, stored in profile_photos,
// and served only to signed-in users allowed to see the person (see routes/profile.js).
import { db } from '../db/index.js';
import { bad, newId } from '../util.js';

export const MAX_PHOTO_BYTES = 300 * 1024;
const SIGNATURES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/webp': (b) => b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP',
};

// Returns the normalised data URL, or throws a 400 with a field error.
export function validatePhoto(value, field = 'photo') {
  const m = typeof value === 'string' ? /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value) : null;
  if (!m) throw bad('Upload a JPEG, PNG or WebP photo', { fields: { [field]: 'Upload a JPEG, PNG or WebP photo' } });
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_PHOTO_BYTES) throw bad('The photo must be smaller than 300 KB', { fields: { [field]: 'The photo must be smaller than 300 KB' } });
  if (!SIGNATURES[m[1]](buf)) throw bad('This file is not a valid image', { fields: { [field]: 'This file is not a valid image' } });
  return `data:${m[1]};base64,${buf.toString('base64')}`;
}

export async function savePhoto(userId, dataUrl) {
  const now = new Date().toISOString();
  const existing = await db().findOne('profilePhotos', { userId });
  if (existing) return db().update('profilePhotos', existing._id, { data: dataUrl, updatedAt: now });
  return db().insert('profilePhotos', { _id: newId(), userId, data: dataUrl, updatedAt: now });
}

export async function removePhoto(userId) {
  await db().removeMany('profilePhotos', { userId });
}

export async function hasPhoto(userId) {
  return (await db().count('profilePhotos', { userId })) > 0;
}

// When the user's photo was last saved (null = no photo). Sent with the account so every
// avatar on the page reloads after the photo is changed.
export async function photoUpdatedAt(userId) {
  const p = await db().findOne('profilePhotos', { userId });
  return p ? (p.updatedAt || 'saved') : null;
}

export async function photoOf(userId) {
  return (await db().findOne('profilePhotos', { userId }))?.data || null;
}
