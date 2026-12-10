import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PLACEHOLDER = '__INLINE_SCRIPT_HASHES__';
const NON_EXECUTABLE_TYPES = new Set(['application/json', 'application/ld+json']);

/**
 * Recursively collect all `.html` files under a directory.
 * @param {string} dir
 * @returns {string[]}
 */
function collectHtmlFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...collectHtmlFiles(fullPath));
    } else if (entry.endsWith('.html')) {
      results.push(fullPath);
    }
  }
  return results;
}

/**
 * Extract SHA-256 CSP hashes for executable inline `<script>` blocks.
 * @param {string[]} htmlFiles
 * @returns {string[]}
 */
function extractScriptHashes(htmlFiles) {
  const hashes = new Set();
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

  for (const file of htmlFiles) {
    const html = readFileSync(file, 'utf8');
    for (const match of html.matchAll(scriptRegex)) {
      const attrs = match[1] ?? '';
      const body = match[2] ?? '';
      if (/\bsrc\s*=/i.test(attrs) || !body.trim()) {
        continue;
      }
      const typeMatch = attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i);
      const scriptType = typeMatch?.[1]?.toLowerCase();
      if (scriptType && NON_EXECUTABLE_TYPES.has(scriptType)) {
        continue;
      }
      const digest = createHash('sha256').update(body, 'utf8').digest('base64');
      hashes.add(`'sha256-${digest}'`);
    }
  }

  return [...hashes];
}

const dryRun = process.argv.includes('--dry-run');
const rootDir = process.cwd();
const publicDir = resolve(rootDir, 'front/.output/public');
const firebaseConfigPath = resolve(rootDir, 'firebase.json');

const htmlFiles = collectHtmlFiles(publicDir);
if (htmlFiles.length === 0) {
  throw new Error(`No HTML files found in ${publicDir}. Run pnpm generate first.`);
}

const hashes = extractScriptHashes(htmlFiles);
if (hashes.length === 0) {
  throw new Error(`No executable inline scripts found in ${publicDir}.`);
}

const firebaseConfig = readFileSync(firebaseConfigPath, 'utf8');
if (!firebaseConfig.includes(PLACEHOLDER)) {
  throw new Error(`Placeholder ${PLACEHOLDER} not found in ${firebaseConfigPath}.`);
}

const hashList = hashes.join(' ');
if (dryRun) {
  console.log(`[dry-run] Found ${hashes.length} inline script hash(es): ${hashList}`);
} else {
  const updated = firebaseConfig.replaceAll(PLACEHOLDER, hashList);
  writeFileSync(firebaseConfigPath, updated, 'utf8');
  console.log(`Injected ${hashes.length} inline script hash(es) into ${firebaseConfigPath}.`);
}
