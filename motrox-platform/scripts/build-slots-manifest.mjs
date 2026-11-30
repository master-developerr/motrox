#!/usr/bin/env node
// Regenerates the catalogue of editable text and photos the admin editor reads (apps/admin/public/slots/).
// Run it (npm run slots) after a developer edits any page; a test fails until it has been run.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifest, writeManifest } from './site-build/manifest.mjs';
import { buildPreviews, writePreviews } from './site-build/preview.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const target = path.join(here, '..', 'apps', 'admin', 'public', 'slots');
const manifest = buildManifest(root);
writeManifest(manifest, target);
const previewTarget = path.join(here, '..', 'apps', 'admin', 'public', 'preview');
writePreviews(buildPreviews(root), previewTarget);
const texts = Object.values(manifest.pages).reduce((n, p) => n + p.texts.length, 0);
console.log(`slots: ${manifest.index.length} pages, ${texts} pieces of text, ${manifest.media.length} photo files -> ${path.relative(root, target)} (and a preview of each page -> ${path.relative(root, previewTarget)})`);
