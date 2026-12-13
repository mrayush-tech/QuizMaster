/*
 * npm run install:runtimes
 *
 * Installs the language runtimes the app supports (Python, JavaScript, Java, C, C++) into your running
 * Piston container using Piston's package API, then lists what is installed.
 * Package names differ slightly between Piston versions, so this script reads the list of available
 * packages from your server and picks the matching ones.
 */
require('dotenv').config();
const URL_ = require('../services/codeExecutor').normalizeUrl(process.env.PISTON_URL); // localhost -> 127.0.0.1 (IPv4)
const headers = { 'Content-Type': 'application/json', ...(process.env.PISTON_AUTH_TOKEN ? { Authorization: process.env.PISTON_AUTH_TOKEN } : {}) };

// wanted runtime name -> possible Piston package names (first one that exists is used)
const WANTED = [
  { runtime: 'python', packages: ['python'] },
  { runtime: 'javascript', packages: ['node', 'javascript'] },
  { runtime: 'java', packages: ['java'] },
  { runtime: 'c', packages: ['gcc', 'c'] },
  { runtime: 'c++', packages: ['gcc', 'c++'] },
];

const call = async (path, method = 'GET', body) => {
  const res = await fetch(URL_ + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
};

const cmpVersion = (a, b) => a.localeCompare(b, undefined, { numeric: true });

async function main() {
  console.log(`Piston at ${URL_}`);
  let runtimes;
  try {
    runtimes = await call('/api/v2/runtimes');
  } catch (e) {
    console.error('Cannot reach Piston. Is the Docker container running? (docker ps)');
    process.exit(1);
  }
  const has = (name, list) => list.some((r) => r.language === name || (r.aliases || []).includes(name));

  const pk = await call('/api/v2/packages');
  if (pk.status !== 200 || !Array.isArray(pk.data)) {
    console.error(`Could not read the package list (HTTP ${pk.status}). You can install runtimes with Piston's CLI instead (see README).`);
    process.exit(1);
  }

  const done = new Set();
  for (const w of WANTED) {
    if (has(w.runtime, runtimes.data)) { console.log(`ok       ${w.runtime} is already installed`); continue; }
    const pkgName = w.packages.find((n) => pk.data.some((p) => p.language === n));
    if (!pkgName) { console.log(`MISSING  no package found for ${w.runtime} (looked for: ${w.packages.join(', ')})`); continue; }
    if (done.has(pkgName)) continue;
    const candidates = pk.data.filter((p) => p.language === pkgName).sort((a, b) => cmpVersion(b.language_version, a.language_version));
    const pick = candidates.find((p) => p.installed) || candidates[0];
    if (pick.installed) { console.log(`ok       package ${pkgName} ${pick.language_version} is installed`); done.add(pkgName); continue; }
    process.stdout.write(`install  ${pkgName} ${pick.language_version} (this can take a few minutes)... `);
    const r = await call('/api/v2/packages', 'POST', { language: pkgName, version: pick.language_version });
    console.log(r.status === 200 ? 'done' : `FAILED (HTTP ${r.status}: ${r.data?.message || 'unknown error'})`);
    done.add(pkgName);
  }

  const after = (await call('/api/v2/runtimes')).data || [];
  console.log('\nInstalled runtimes:');
  after.forEach((r) => console.log(`  ${r.language} ${r.version}`));
  const missing = WANTED.filter((w) => !has(w.runtime, after)).map((w) => w.runtime);
  if (missing.length) { console.log(`\nStill missing: ${missing.join(', ')}`); process.exit(1); }
  console.log('\nAll required runtimes are installed. Next: npm run check:executor');
}
main().catch((e) => { console.error(e.message); process.exit(1); });
