// Meta Pixel (Phase 10 addendum). An owner pastes Meta's code in the admin; only the pixel id is kept. At build time the id is
// written into assets/js/config.js, where assets/js/tracking.js reads it and loads Meta's standard pixel after the same
// safeguards as the other measurement tools (listed hosts only, an explicit "No thanks" or Global Privacy Control switches it off).
//
//  * With no pixel (or one switched off) config.js is left exactly as it is in the repository, so nothing changes.
//  * Only a numeric pixel id and a true/false switch ever reach the website: no pasted code, no test code, no token.

const PIXEL_ID = /^[0-9]{10,20}$/;
const ID_LINE = /(metaPixelId:\s*')[0-9]*(')/;
const WAIT_LINE = /(metaWaitConsent:\s*)(true|false)/;

/** Checks the tracking settings in a release. Returns { pixelId, waitConsent } for a pixel that is on, or null for "no pixel". */
export function parseTracking(raw) {
  if (raw === undefined || raw === null) return null;
  const bad = (why) => new Error(`The tracking settings in the release are not valid (${why}), so nothing was published.`);
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad('not an object');
  if (raw.meta_enabled !== true) return null;
  if (typeof raw.meta_pixel_id !== 'string' || !PIXEL_ID.test(raw.meta_pixel_id)) throw bad('the Meta Pixel id must be 10 to 20 digits');
  if (raw.meta_wait_consent !== undefined && typeof raw.meta_wait_consent !== 'boolean') throw bad('the consent switch must be true or false');
  return { pixelId: raw.meta_pixel_id, waitConsent: raw.meta_wait_consent === true };
}

/** Writes the pixel into config.js. Throws if the placeholders are not there exactly once (so a pixel is never half-installed). */
export function applyTracking(configText, tracking) {
  if (!tracking) return configText;
  if (configText.split(/metaPixelId:/).length !== 2 || configText.split(/metaWaitConsent:/).length !== 2 || !ID_LINE.test(configText) || !WAIT_LINE.test(configText)) {
    throw new Error('assets/js/config.js no longer has its Meta Pixel placeholders, so nothing was published.');
  }
  return configText.replace(ID_LINE, `$1${tracking.pixelId}$2`).replace(WAIT_LINE, `$1${tracking.waitConsent}`);
}
