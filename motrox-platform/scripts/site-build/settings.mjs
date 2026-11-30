// Site details (phone, WhatsApp, email, address, opening hours, company) as the website build sees them.
// The same rules are enforced by the database (migration 012) and by the admin form: three layers, one rule.
import { validHours } from './hours.mjs';

/** What the website shows today. The HTML files in the repository always hold exactly these values; the build swaps them. */
export const BASELINE = Object.freeze({
  phone_display: '+971 4 491 8009',
  whatsapp_display: '+971 58 588 2654',
  email: 'info@motroxauto.ae',
  address_line: '19 Street, Al Quoz Industrial Area 1',
  hours: null,
  company_legal_name: null,
  trade_licence: null,
});

const PHONE = /^\+[0-9][0-9 ]{6,18}[0-9]$/;
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const LICENCE = /^[A-Za-z0-9 ./-]{2,60}$/;

export const digitsOf = (display) => display.replace(/\D/g, '');
export const dashedOf = (display) => display.replace(/ /g, '-');

/** Every value the site-wide settings swap, as written in the pages today. */
export const BASELINE_TOKENS = Object.freeze([
  { key: 'phone_display', from: BASELINE.phone_display },
  { key: 'phone_dashed', from: dashedOf(BASELINE.phone_display) },
  { key: 'phone_digits', from: digitsOf(BASELINE.phone_display) },
  { key: 'whatsapp_display', from: BASELINE.whatsapp_display },
  { key: 'whatsapp_digits', from: digitsOf(BASELINE.whatsapp_display) },
  { key: 'email', from: BASELINE.email },
  { key: 'address_line', from: BASELINE.address_line },
]);

function phoneOk(v) {
  if (typeof v !== 'string' || !PHONE.test(v)) return false;
  const n = digitsOf(v).length;
  return n >= 8 && n <= 15;
}

/** Returns the settings in a clean shape, or throws an Error that lists every problem. */
export function validateSettings(input) {
  const problems = [];
  const s = input && typeof input === 'object' ? input : {};
  const out = {};

  if (phoneOk(s.phone_display)) out.phone_display = s.phone_display;
  else problems.push('phone_display must look like +971 4 491 8009');
  if (phoneOk(s.whatsapp_display)) out.whatsapp_display = s.whatsapp_display;
  else problems.push('whatsapp_display must look like +971 58 588 2654');
  if (typeof s.email === 'string' && s.email.length <= 120 && EMAIL.test(s.email)) out.email = s.email;
  else problems.push('email is not a valid address');
  if (typeof s.address_line === 'string' && s.address_line.length >= 5 && s.address_line.length <= 160 && !/[<>"&\\]/.test(s.address_line)) out.address_line = s.address_line;
  else problems.push('address_line must be 5 to 160 characters with no < > " & or backslash');

  out.hours = s.hours ?? null;
  if (!validHours(out.hours)) problems.push('hours must be null or all seven days with valid times');

  const company = s.company_legal_name ?? null;
  if (company === null || (typeof company === 'string' && company.length >= 2 && company.length <= 160 && !/[<>"\\]/.test(company))) out.company_legal_name = company;
  else problems.push('company_legal_name must be 2 to 160 characters with no < > " or backslash');
  const licence = s.trade_licence ?? null;
  if (licence === null || (typeof licence === 'string' && LICENCE.test(licence))) out.trade_licence = licence;
  else problems.push('trade_licence may only use letters, numbers, spaces and . / -');

  if (problems.length) throw new Error('Invalid site settings: ' + problems.join('; '));
  return out;
}
