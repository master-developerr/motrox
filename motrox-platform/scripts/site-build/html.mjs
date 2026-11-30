// A small, dependency-free HTML scanner for the website's own pages (Phase 13: editable content).
//
// It splits a page into tags and text WITHOUT changing a single byte: joining the tokens gives back the page exactly.
// That is what lets the build swap one sentence or one photo and leave everything else identical.
// The pages are machine-written and consistent, so this does not try to be a full browser-grade parser.

export const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

const TOKEN = new RegExp(
  [
    '<!--[\\s\\S]*?-->',
    // whole blocks whose insides are never page text (scripts, styles, icons, templates)
    '<(script|style|svg|noscript|template|textarea)\\b(?:"[^"]*"|\'[^\']*\'|[^>"\'])*>[\\s\\S]*?<\\/\\1\\s*>',
    '<![A-Za-z][^>]*>',
    '<\\/?[A-Za-z][^\\s>/]*(?:"[^"]*"|\'[^\']*\'|[^>"\'])*>',
    '[^<]+',
    '<',
  ].join('|'),
  'g',
);

/** @typedef {{type: 'text'|'open'|'close'|'void'|'skip'|'comment'|'doctype', raw: string, tag?: string, start: number}} Token */

/** Splits a page into tokens. Joining every `raw` gives the page back byte for byte. */
export function tokenize(html) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  let m;
  while ((m = TOKEN.exec(html)) !== null) {
    const raw = m[0];
    let type;
    let tag;
    if (raw.startsWith('<!--')) type = 'comment';
    else if (m[1]) { type = 'skip'; tag = m[1].toLowerCase(); }
    else if (raw.startsWith('<!')) type = 'doctype';
    else if (raw.startsWith('</') && raw.length > 2) { type = 'close'; tag = raw.slice(2).match(/^[A-Za-z][^\s>/]*/)?.[0].toLowerCase(); }
    else if (/^<[A-Za-z]/.test(raw)) {
      tag = raw.slice(1).match(/^[A-Za-z][^\s>/]*/)[0].toLowerCase();
      type = VOID.has(tag) || /\/>$/.test(raw) ? 'void' : 'open';
    } else type = 'text';
    tokens.push({ type, raw, tag, start: m.index });
  }
  return tokens;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Text that goes between tags. */
export function encodeText(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
}

/** Text that goes inside a double-quoted attribute. */
export function encodeAttr(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const attrRe = (name) => new RegExp(`(\\s${name}\\s*=\\s*)("([^"]*)"|'([^']*)'|[^\\s>]+)`, 'i');

/** The decoded value of an attribute in a tag, or null when it is not there. */
export function getAttr(tagRaw, name) {
  const m = tagRaw.match(attrRe(name));
  if (!m) return null;
  return decodeEntities(m[3] ?? m[4] ?? m[2]);
}

/** The attribute's value exactly as written in the page. */
export function getAttrRaw(tagRaw, name) {
  const m = tagRaw.match(attrRe(name));
  return m ? (m[3] ?? m[4] ?? m[2]) : null;
}

/** Sets (or adds) an attribute; `value` is plain text and is escaped here. */
export function setAttr(tagRaw, name, value) {
  const encoded = `"${encodeAttr(value)}"`;
  if (attrRe(name).test(tagRaw)) return tagRaw.replace(attrRe(name), (_m, head) => `${head}${encoded}`);
  return tagRaw.replace(/\s*\/?>$/, (end) => ` ${name}=${encoded}${end}`);
}

export function removeAttr(tagRaw, name) {
  return tagRaw.replace(new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i'), '');
}

/** Removes one word from the class attribute (and the attribute itself when it ends up empty). */
export function removeClass(tagRaw, word) {
  const cls = getAttr(tagRaw, 'class');
  if (cls === null) return tagRaw;
  const rest = cls.split(/\s+/).filter((c) => c && c !== word);
  return rest.length ? setAttr(tagRaw, 'class', rest.join(' ')) : removeAttr(tagRaw, 'class');
}

export const hasClass = (tagRaw, word) => (getAttr(tagRaw, 'class') ?? '').split(/\s+/).includes(word);
