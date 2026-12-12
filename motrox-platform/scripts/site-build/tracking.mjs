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

// Google Analytics 4 (same pipeline): the admin keeps only a measurement id (G-...) and a consent switch.
const GA_ID = /^G-[A-Z0-9]{6,14}$/;
const GA_ID_LINE = /(gaId:\s*')[A-Z0-9-]*(')/;
const GA_WAIT_LINE = /(gaWaitConsent:\s*)(true|false)/;

/** Checks the Google Analytics settings in a release. Returns { measurementId, waitConsent } for analytics that is on, or null for "none". */
export function parseAnalytics(raw) {
  if (raw === undefined || raw === null) return null;
  const bad = (why) => new Error(`The tracking settings in the release are not valid (${why}), so nothing was published.`);
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad('not an object');
  if (raw.ga_enabled !== true) return null;
  if (typeof raw.ga_measurement_id !== 'string' || !GA_ID.test(raw.ga_measurement_id)) throw bad('the Google Analytics measurement id must look like G-ABC123XYZ9');
  if (raw.ga_wait_consent !== undefined && typeof raw.ga_wait_consent !== 'boolean') throw bad('the Google Analytics consent switch must be true or false');
  return { measurementId: raw.ga_measurement_id, waitConsent: raw.ga_wait_consent === true };
}

/** Writes the measurement id into config.js. Throws if the placeholders are not there exactly once. */
export function applyAnalytics(configText, analytics) {
  if (!analytics) return configText;
  if (configText.split(/gaId:/).length !== 2 || configText.split(/gaWaitConsent:/).length !== 2 || !GA_ID_LINE.test(configText) || !GA_WAIT_LINE.test(configText)) {
    throw new Error('assets/js/config.js no longer has its Google Analytics placeholders, so nothing was published.');
  }
  return configText.replace(GA_ID_LINE, `$1${analytics.measurementId}$2`).replace(GA_WAIT_LINE, `$1${analytics.waitConsent}`);
}

// Which Google reviews widget the home page shows (same pipeline): the admin keeps one word, 'sociablekit' or 'trustindex'.
// SociableKIT is the default already written in config.js, so only a switch to Trustindex changes anything.
export const REVIEW_WIDGETS = Object.freeze(['sociablekit', 'trustindex']);
const WIDGET_LINE = /(reviewsWidget:\s*')(sociablekit|trustindex)(')/;

/** Checks the reviews widget choice in a release. Returns 'trustindex' when that is chosen, or null for "leave config.js as it is". */
export function parseReviewsWidget(raw) {
  if (raw === undefined || raw === null) return null;
  const bad = (why) => new Error(`The tracking settings in the release are not valid (${why}), so nothing was published.`);
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad('not an object');
  if (raw.reviews_widget === undefined || raw.reviews_widget === null) return null;
  if (!REVIEW_WIDGETS.includes(raw.reviews_widget)) throw bad('the reviews widget must be sociablekit or trustindex');
  return raw.reviews_widget === 'trustindex' ? 'trustindex' : null;
}

/** Writes the choice into config.js. Throws if the line is not there exactly once, so a switch is never half-installed. */
export function applyReviewsWidget(configText, widget) {
  if (!widget) return configText;
  if (configText.split(/reviewsWidget:/).length !== 2 || !WIDGET_LINE.test(configText)) {
    throw new Error('assets/js/config.js no longer has its reviews widget line, so nothing was published.');
  }
  return configText.replace(WIDGET_LINE, `$1${widget}$3`);
}
