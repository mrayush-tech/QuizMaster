/*
 * Talks to a self-hosted Piston server over HTTP. Student code is NEVER run by Node:
 * it is only sent to the Piston container, which runs it inside an isolated sandbox.
 *
 * Piston API used (documented at https://github.com/engineer-man/piston):
 *   GET  /api/v2/runtimes   list of installed languages
 *   POST /api/v2/execute    run code: { language, version, files, stdin, run_timeout, run_memory_limit, ... }
 */
const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

const MAX_OUTPUT_CHARS = 10000; // we never return/store more than this per stream

// Our language keys -> Piston runtime name and the file name the code is saved as in the sandbox.
// (Java must be called Main.java, so students must name their public class Main.)
const LANGUAGES = {
  python: { piston: 'python', file: 'main.py', label: 'Python' },
  javascript: { piston: 'javascript', file: 'main.js', label: 'JavaScript' },
  java: { piston: 'java', file: 'Main.java', label: 'Java' },
  c: { piston: 'c', file: 'main.c', label: 'C' },
  cpp: { piston: 'c++', file: 'main.cpp', label: 'C++' },
};

// kind: disabled | unavailable | rejected | busy | bad_language | budget
class ExecutorError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'ExecutorError';
    this.kind = kind;
  }
}

// Docker publishes Piston on 127.0.0.1 (IPv4) only. Node resolves "localhost" to ::1 (IPv6) first on many systems, and then
// every request fails with ECONNREFUSED although Piston is running. So "localhost" is always used as 127.0.0.1.
const normalizeUrl = (raw) => String(raw || 'http://127.0.0.1:2000').trim().replace(/\/+$/, '').replace(/^(https?:\/\/)localhost(?=[:/]|$)/i, '$1127.0.0.1');

const config = () => ({
  enabled: ['true', '1', 'yes', 'on'].includes(String(process.env.CODE_EXECUTION_ENABLED || '').trim().toLowerCase()),
  url: normalizeUrl(process.env.PISTON_URL),
  token: process.env.PISTON_AUTH_TOKEN || '',
  compileTimeoutMs: num('EXEC_COMPILE_TIMEOUT_MS', 10000),
  memoryBytes: Math.round(num('EXEC_MEMORY_LIMIT_MB', 512) * 1024 * 1024),
  maxConcurrent: num('EXEC_MAX_CONCURRENT', 4),
  maxQueue: num('EXEC_MAX_QUEUE', 50),
});

const isEnabled = () => config().enabled;

const languageSpec = (key) => {
  let map = LANGUAGES;
  if (process.env.PISTON_LANGUAGE_MAP) {
    try {
      const custom = JSON.parse(process.env.PISTON_LANGUAGE_MAP); // e.g. {"cpp":"cpp"} to use another Piston name
      map = Object.fromEntries(Object.entries(LANGUAGES).map(([k, v]) => [k, { ...v, piston: custom[k] || v.piston }]));
    } catch { /* ignore a broken override */ }
  }
  const spec = map[key];
  if (!spec) throw new ExecutorError('bad_language', 'That programming language is not supported');
  return spec;
};

// ---- limit how many executions run at the same time (protects the Piston container and the server) ----
let active = 0;
const waiters = [];
const acquire = () =>
  new Promise((resolve, reject) => {
    if (active < config().maxConcurrent) { active += 1; return resolve(); }
    if (waiters.length >= config().maxQueue) return reject(new ExecutorError('busy', 'The code runner is busy. Please try again in a moment.'));
    waiters.push(resolve);
  });
const release = () => {
  const next = waiters.shift();
  if (next) next(); // hand the slot over
  else active -= 1;
};

// ---- readiness: a small cache so that the student pages can ask "is the runner usable?" without hammering Piston ----
// { at, reachable, languages: { python: true, ... }, problem }
let readiness = null;
const READY_TTL_MS = 15000;
const markDown = () => { readiness = { at: Date.now(), reachable: false, languages: {}, problem: 'The code runner is not reachable' }; };

const pistonFetch = async (path, { method = 'GET', body, timeoutMs }) => {
  const cfg = config();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(cfg.url + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cfg.token ? { Authorization: cfg.token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, data };
  } catch (err) {
    markDown();
    const why = err && err.name === 'AbortError' ? 'it did not answer in time' : 'the connection was refused';
    throw new ExecutorError('unavailable', `The code runner is not reachable right now (${why}). Your code is saved. Please tell your invigilator or try again in a moment.`);
  } finally {
    clearTimeout(timer);
  }
};

const cut = (s) => String(s ?? '').slice(0, MAX_OUTPUT_CHARS);

/*
 * Turns Piston's answer into one simple result:
 *   status: ok | compile_error | timeout | output_limit | runtime_error | internal_error
 * Piston stage "status" codes: RE runtime error, SG killed by signal, TO timeout, OL stdout too long, EL stderr too long, XX internal error.
 */
function parseExecution(data, runLimitMs = 3000) {
  const run = (data && data.run) || {};
  const compile = data && data.compile;
  const base = { stdout: '', stderr: '', compileOutput: '', exitCode: null, signal: null, timeMs: null, memoryKb: null, message: '' };

  if (compile && (compile.code !== 0 || compile.signal || compile.status)) {
    return {
      ...base, status: 'compile_error',
      compileOutput: cut(compile.stderr || compile.output || compile.message || 'Compilation failed'),
      message: compile.status === 'TO' ? 'Compilation took too long' : 'Compilation failed',
    };
  }

  const wall = Number.isFinite(run.wall_time) ? run.wall_time : null;
  const out = {
    ...base, stdout: cut(run.stdout), stderr: cut(run.stderr), exitCode: run.code ?? null,
    signal: run.signal || null, timeMs: wall ?? (Number.isFinite(run.cpu_time) ? run.cpu_time : null),
    memoryKb: Number.isFinite(run.memory) ? Math.round(run.memory / 1024) : null, // Piston reports bytes when it knows
    message: run.message || '',
  };

  if (run.status === 'XX') return { ...out, status: 'internal_error', message: out.message || 'The code runner had an internal error' };
  // Older Piston versions have no status code: a SIGKILL close to the limit means timeout
  if (run.status === 'TO' || (run.signal === 'SIGKILL' && wall !== null && wall >= runLimitMs * 0.95)) {
    return { ...out, status: 'timeout', message: `Time limit exceeded (${runLimitMs / 1000}s)` };
  }
  if (run.status === 'OL' || run.status === 'EL') return { ...out, status: 'output_limit', message: 'Output limit exceeded' };
  if (run.signal || (run.code !== 0)) {
    return { ...out, status: 'runtime_error', message: out.message || (run.signal ? `Program was terminated (${run.signal}), for example by the memory limit` : `Program exited with code ${run.code}`) };
  }
  return { ...out, status: 'ok' };
}

/*
 * Runs ONE program once. Returns the normalized result. Throws ExecutorError when the
 * service cannot be used (disabled / unreachable / rejected request / too busy).
 */
async function execute({ language, code, stdin = '', timeLimitSeconds = 2, memoryLimitMb }) {
  const cfg = config();
  if (!cfg.enabled) throw new ExecutorError('disabled', 'Code execution is not enabled on this server');
  const spec = languageSpec(language);

  const runMs = Math.round(Math.min(10, Math.max(1, Number(timeLimitSeconds) || 2)) * 1000);
  const body = {
    language: spec.piston,
    version: '*',                                   // any installed version
    files: [{ name: spec.file, content: code }],
    stdin: String(stdin),
    args: [],
    compile_timeout: cfg.compileTimeoutMs,
    compile_cpu_time: cfg.compileTimeoutMs,
    run_timeout: runMs,                             // wall-time limit
    run_cpu_time: runMs,                            // CPU-time limit
    compile_memory_limit: -1,                       // the compiler (javac, gcc) needs room
    run_memory_limit: memoryLimitMb ? Math.round(Math.min(2048, Math.max(16, Number(memoryLimitMb))) * 1024 * 1024) : cfg.memoryBytes, // the question's limit, or the server default
  };

  await acquire();
  let res;
  try {
    res = await pistonFetch('/api/v2/execute', { method: 'POST', body, timeoutMs: cfg.compileTimeoutMs + runMs + 8000 });
  } finally {
    release();
  }

  if (res.status === 400) {
    const msg = String(res.data?.message || 'bad request');
    // "python-* runtime is unknown": the language is not installed in Piston
    if (/runtime is unknown/i.test(msg)) {
      readiness = null;
      throw new ExecutorError('unavailable', `${spec.label} is not installed on the code runner. The administrator must run "npm run setup:runner". Your code is saved.`);
    }
    // e.g. "run_timeout cannot exceed the configured limit of 3000ms"
    throw new ExecutorError('rejected', `The code execution service rejected the request: ${msg}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new ExecutorError('unavailable', 'The code runner refused the connection (wrong or missing PISTON_AUTH_TOKEN on the server).');
  }
  if (res.status !== 200 || !res.data) {
    throw new ExecutorError('unavailable', `The code runner answered with an error (HTTP ${res.status}). Please try again in a moment.`);
  }
  return parseExecution(res.data, runMs);
}

// For admins: is Piston reachable, are our five languages installed, and does a real program actually run?
// smoke: true (default) also executes a tiny program, which proves compiler/sandbox work and not just that the port answers.
async function getStatus({ smoke = true } = {}) {
  const cfg = config();
  const status = { enabled: cfg.enabled, reachable: false, ready: false, usable: false, url: cfg.url, languages: {}, problems: [], smoke: null };
  if (!cfg.enabled) {
    status.problems.push('Code execution is switched off (CODE_EXECUTION_ENABLED is not "true" in backend/.env). Run buttons are disabled and coding answers stay pending. Set CODE_EXECUTION_ENABLED=true and restart the backend.');
    return status;
  }
  let res;
  try {
    res = await pistonFetch('/api/v2/runtimes', { timeoutMs: 8000 });
  } catch {
    status.problems.push(`Cannot reach Piston at ${cfg.url}. Start it with "docker compose up -d piston" (see README) and check that PISTON_URL is correct.`);
    return status;
  }
  if (res.status === 401 || res.status === 403) {
    status.problems.push('Piston refused the connection: set PISTON_AUTH_TOKEN in backend/.env.');
    return status;
  }
  if (res.status !== 200 || !Array.isArray(res.data)) {
    status.problems.push(`Piston answered with an unexpected response (HTTP ${res.status}).`);
    return status;
  }
  status.reachable = true;
  for (const key of Object.keys(LANGUAGES)) {
    const wanted = languageSpec(key).piston;
    const rt = res.data.find((r) => r.language === wanted || (r.aliases || []).includes(wanted));
    status.languages[key] = rt ? { available: true, runtime: `${rt.language} ${rt.version}` } : { available: false };
    if (!rt) status.problems.push(`${LANGUAGES[key].label} is not installed in Piston (run: npm run install:runtimes).`);
  }
  const available = Object.keys(status.languages).filter((k) => status.languages[k].available);
  if (available.length === 0) status.problems.push('No language is installed in Piston yet. Run: npm run setup:runner');

  // A real program must run, otherwise "reachable + installed" can still hide a broken sandbox (for example a container without --privileged)
  if (smoke && available.length > 0) {
    const lang = available.includes('python') ? 'python' : available[0];
    // the leading comment is ignored by real compilers; the automated tests use it to tell the mock Piston what to answer
    const code = { python: '# @@sum\nprint(21 * 2)', javascript: '// @@sum\nconsole.log(21 * 2)', java: '// @@sum\npublic class Main { public static void main(String[] a) { System.out.println(21 * 2); } }', c: '// @@sum\n#include <stdio.h>\nint main() { printf("42\\n"); return 0; }', cpp: '// @@sum\n#include <iostream>\nint main() { std::cout << 42 << std::endl; return 0; }' }[lang];
    const t = Date.now();
    try {
      const r = await execute({ language: lang, code, stdin: '20 22', timeLimitSeconds: 5 });
      status.smoke = { language: lang, ok: r.status === 'ok' && r.stdout.trim() === '42', ms: Date.now() - t, detail: r.status === 'ok' ? '' : `${r.status}: ${r.compileOutput || r.stderr || r.message}` };
    } catch (err) {
      status.smoke = { language: lang, ok: false, ms: Date.now() - t, detail: err.message };
    }
    if (!status.smoke.ok) status.problems.push(`Piston is reachable but a test program in ${LANGUAGES[lang].label} did not run correctly (${status.smoke.detail || 'unexpected output'}). Check "docker logs piston_api" and that the container runs with privileged: true.`);
  }

  status.usable = available.length > 0 && (!smoke || !status.smoke || status.smoke.ok);
  status.ready = status.problems.length === 0;
  readiness = { at: Date.now(), reachable: true, languages: Object.fromEntries(Object.keys(status.languages).map((k) => [k, status.languages[k].available])), problem: status.usable ? '' : status.problems.join(' ') };
  return status;
}

// Cheap, cached answer for student pages: { enabled, usable, languages, problem }. Never throws.
async function getReadiness({ force = false } = {}) {
  const cfg = config();
  if (!cfg.enabled) return { enabled: false, usable: false, languages: {}, problem: 'Code execution is not enabled on this server.' };
  if (!force && readiness && Date.now() - readiness.at < READY_TTL_MS) {
    return { enabled: true, usable: readiness.reachable && Object.values(readiness.languages).some(Boolean), languages: readiness.languages, problem: readiness.problem };
  }
  const s = await getStatus({ smoke: false }).catch(() => null);
  const langs = s ? Object.fromEntries(Object.keys(s.languages).map((k) => [k, s.languages[k].available])) : {};
  const usable = Boolean(s && s.reachable && Object.values(langs).some(Boolean));
  return { enabled: true, usable, languages: langs, problem: usable ? '' : (s && s.problems.join(' ')) || 'The code runner is not reachable.' };
}

const defaultMemoryMb = () => Math.round(config().memoryBytes / 1024 / 1024);

module.exports = { defaultMemoryMb, execute, getStatus, getReadiness, normalizeUrl, isEnabled, parseExecution, ExecutorError, LANGUAGES, languageSpec, MAX_OUTPUT_CHARS, config };
