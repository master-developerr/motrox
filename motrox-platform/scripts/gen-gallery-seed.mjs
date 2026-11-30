#!/usr/bin/env node
// Writes the gallery's starting data (read from gallery.html) into migration 015. Run it after the gallery page
// is changed by a developer, before the migration is applied; a test fails if the two disagree.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractGallery, SEED_END, SEED_START, seedSql } from './site-build/gallery.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const page = path.resolve(here, '..', '..', 'gallery.html');
const file = path.resolve(here, '..', 'supabase', 'migrations', '20261130000015_gallery.sql');
const sqlText = fs.readFileSync(file, 'utf8');
const crlf = sqlText.includes('\r\n');
const t = sqlText.replace(/\r\n/g, '\n');
const a = t.indexOf(SEED_START);
const b = t.indexOf(SEED_END);
if (a < 0 || b < a) throw new Error('The seed markers are missing from the migration.');
const out = t.slice(0, a) + SEED_START + '\n' + seedSql(extractGallery(fs.readFileSync(page, 'utf8'))) + '\n' + t.slice(b);
fs.writeFileSync(file, crlf ? out.replace(/\n/g, '\r\n') : out);
console.log('gallery seed written to', path.relative(process.cwd(), file));
