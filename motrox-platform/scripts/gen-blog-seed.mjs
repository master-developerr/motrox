#!/usr/bin/env node
// Writes the blog's starting data (read from the real blog pages) into migration 016. Run it after a developer
// changes a blog page, before the migration is applied; a test fails if the two disagree.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractBlog, SEED_END, SEED_START, seedSql } from './site-build/blog.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..', '..');
const file = path.resolve(here, '..', 'supabase', 'migrations', '20261130000016_blog.sql');
const read = (p) => fs.readFileSync(path.join(site, p), 'utf8');
const text = fs.readFileSync(file, 'utf8');
const crlf = text.includes('\r\n');
const t = text.replace(/\r\n/g, '\n');
const a = t.indexOf(SEED_START);
const b = t.indexOf(SEED_END);
if (a < 0 || b < a) throw new Error('The seed markers are missing from the migration.');
const out = t.slice(0, a) + SEED_START + '\n' + seedSql(extractBlog(read, read('sitemap.xml'))) + '\n' + t.slice(b);
fs.writeFileSync(file, crlf ? out.replace(/\n/g, '\r\n') : out);
console.log('blog seed written to', path.relative(process.cwd(), file));
