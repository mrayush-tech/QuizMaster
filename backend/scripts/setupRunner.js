/*
 * npm run setup:runner
 *
 * One command to get the code runner working, after "docker compose up -d piston":
 *   1. waits until Piston answers          (clear message if the container is not running)
 *   2. installs Python, JavaScript, Java, C and C++     (scripts/installRuntimes.js)
 *   3. runs the real checks against Piston              (scripts/checkExecutor.js)
 *   4. only if they pass: writes CODE_EXECUTION_ENABLED=true and PISTON_URL into backend/.env
 * Restart the backend afterwards.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { normalizeUrl } = require('../services/codeExecutor');

const url = normalizeUrl(process.env.PISTON_URL);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPiston() {
  for (let i = 1; i <= 30; i++) {
    try {
      const r = await fetch(`${url}/api/v2/runtimes`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return true;
    } catch { /* not up yet */ }
    if (i === 1) console.log(`Waiting for Piston at ${url} ...`);
    await sleep(2000);
  }
  return false;
}

const run = (script) => spawnSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit', env: process.env }).status;

function setEnv(file, values) {
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  for (const [k, v] of Object.entries(values)) {
    const re = new RegExp(`^\\s*#?\\s*${k}\\s*=.*$`, 'm');
    text = re.test(text) ? text.replace(re, `${k}=${v}`) : `${text.replace(/\n*$/, '\n')}${k}=${v}\n`;
  }
  fs.writeFileSync(file, text);
}

(async () => {
  if (!(await waitForPiston())) {
    console.error(`\nPiston is NOT reachable at ${url}.\n  1. Start Docker Desktop / the Docker service\n  2. From the project folder run:  docker compose up -d piston\n  3. Check:  docker ps   (piston_api must be "Up")  and  docker logs piston_api\n  4. If PISTON_URL in backend/.env is different, fix it.`);
    process.exit(1);
  }
  console.log('Piston answers.\n');
  if (run('installRuntimes.js') !== 0) { console.error('\nSetup stopped: not all languages could be installed.'); process.exit(1); }
  console.log('');
  if (run('checkExecutor.js') !== 0) { console.error('\nSetup stopped: the checks did not pass, so code execution stays OFF.'); process.exit(1); }

  const envFile = path.join(__dirname, '..', '.env');
  setEnv(envFile, { CODE_EXECUTION_ENABLED: 'true', PISTON_URL: url });
  console.log(`\nbackend/.env updated: CODE_EXECUTION_ENABLED=true, PISTON_URL=${url}\nRestart the backend now (npm run dev / npm start). It prints "Code runner ready" when it works.`);
})();
