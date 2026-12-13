# QuizMaster – Online Quiz Application (MERN)

MCA academic project. React + Vite (frontend), Node + Express (backend), MongoDB + Mongoose, JWT + bcrypt.

> Status: **Phase 1 complete (backend)**. Frontend and full README come in the next phases.

## Backend setup
1. Install Node.js 18+ and MongoDB (local) or create a free MongoDB Atlas cluster.
2. `cd backend`
3. `npm install`
4. Copy `.env.example` to `.env` and set `MONGO_URI` and a long random `JWT_SECRET`.
5. `npm run seed`   (creates categories, 30 questions, admin and demo student)
6. `npm run dev`    (API runs on http://localhost:5000)

Demo logins after seeding: `student@quizmaster.com / Student@123` and `teacher@quizmaster.com / Teacher@123`. There is **no default admin**: set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `backend/.env` (see "Admin security" below).

## Frontend setup (Phase 2)
1. `cd frontend`
2. `npm install`
3. Copy `.env.example` to `.env` (default `VITE_API_URL=http://localhost:5000/api` works locally)
4. `npm run dev` and open http://localhost:5173

Keep the backend running at the same time. `CLIENT_URL` in `backend/.env` must match the frontend address.

## Password recovery (Forgot / Reset Password)

Routes: `/forgot-password` and `/reset-password/:token` (frontend), `POST /api/auth/forgot-password` and `POST /api/auth/reset-password` (backend). Works for students and admins.

### Configure SMTP (backend/.env)
Run `npm install` in `backend/` once (adds `nodemailer`), then fill these in `.env` (never commit `.env`):

| Variable | Meaning |
|---|---|
| `SMTP_HOST`, `SMTP_PORT` | Your mail server. Port 587 with `SMTP_SECURE=false` (STARTTLS) or port 465 with `SMTP_SECURE=true` |
| `SMTP_USER`, `SMTP_PASS` | SMTP login |
| `EMAIL_FROM` | Sender shown to the user, e.g. `"QuizMaster <you@gmail.com>"` |
| `RESET_TOKEN_EXPIRY_MINUTES` | Link lifetime (default 15) |
| `CLIENT_URL` | Frontend address used to build the link (default `http://localhost:5173`) |

**Gmail:** turn on 2-Step Verification, create an App Password at https://myaccount.google.com/apppasswords, then use `smtp.gmail.com`, port `587`, `SMTP_SECURE=false`, your Gmail address as `SMTP_USER` and the 16-character app password as `SMTP_PASS`. Your normal Gmail password will not work.
**Alternatives:** Brevo, Mailtrap (sandbox inbox), or a local Mailpit server (`localhost:1025`, leave `SMTP_USER`/`SMTP_PASS` empty).

### Test the whole flow
1. Start backend and frontend, and make sure `npm run seed` has been run. Set `student@quizmaster.com` to an email inbox you control (register a new student with your real email, or use a mail catcher).
2. On the login page click **Forgot password?**, enter the email, submit. You always see the same "if an account exists…" message.
3. Open the email and click **Reset password**. The link looks like `http://localhost:5173/reset-password/<64 hex characters>`.
4. Enter a new password (8+ characters, upper, lower, number) twice. You are sent to login with a success message and also get a "password changed" email.
5. Log in with the new password. The old password no longer works.
6. Click the same email link again, which must show "invalid or has expired". Request another link and wait past the expiry, which must also be rejected.
7. Request a reset for an unregistered email. You see the same message, and no email is sent.
8. Request more than 5 resets within 15 minutes. The server answers `429 Too many reset requests`.
9. In MongoDB (`db.users.findOne({email: "..."})`) the `passwordResetToken` field holds a 64-character SHA-256 hash, not the token from the email.

## Data safety: permanent storage, Archive instead of Delete

**Why teachers lost tests (root causes, all fixed)**
1. `npm run seed` used to run `deleteMany()` on tests, attempts, results, questions and categories. Running it again (or on a deploy step) wiped everything. The seed now only **adds** what is missing.
2. "Delete" buttons really removed records, and cascaded: deleting a category removed its tests, attempts and results; deleting a teacher removed all their tests and every student attempt; deleting a student removed their results. These are now **Archive** (soft delete).
3. A MongoDB running on the same machine as the server (`127.0.0.1`) is erased by every redeploy of a hosting platform. Production now refuses to start with a local `MONGO_URI` (use MongoDB Atlas, see `backend/.env.example`).
4. The integration tests call `dropDatabase()`; they now refuse to run unless the database name contains "test".

**How it works now**
- Every user action called "delete" only sets `archived: true` (plus `archivedAt`, `archivedBy`) on tests, questions, categories and user accounts. Nothing else is touched: questions, attempts, joins (assignments) and results stay in MongoDB.
- Archived items are hidden from the normal lists. Teachers/admins open **Show archived** on the Tests, Questions, Categories and Teachers/Students pages and click **Restore**.
- Students keep their published results and performance history even when the test, subject or teacher is archived. An archived account cannot sign in until it is restored.
- A test somebody is writing right now cannot be archived.
- As a safety net, every model (Test, TestAttempt, TestJoin, Result, Question, Category, User) **refuses** `deleteOne/deleteMany/findOneAndDelete/findByIdAndDelete`, so future code cannot wipe data by accident. Only `ALLOW_HARD_DELETE=true` (for a maintenance script you run by hand, never on the server) lifts it.

**Results workflow**
1. Teacher creates and publishes a test, students join with the code and submit.
2. Teacher opens **Attempts** of the test (only their own tests), marks theory/coding answers, then clicks **Publish results**.
3. Students then see marks, percentage and level on **Dashboard → My test results**, **My results** and **Performance** (`GET /api/attempts/my-results`). Before publishing nothing is shown. A student can only ever read their own attempts.

**Tests**
- `npm run test:archive` – no database needed (delete protection, production guard, seed, my-results logic).
- `npm run test:persistence` – full workflow on a real MongoDB test database (`mongodb://127.0.0.1:27017/quizmaster_test`, or `TEST_MONGO_URI`): create, join, submit, mark, publish, restart server, re-run seed, archive/restore, privacy.

## Mixed-question tests (MCQ + Coding + Theory) – Phase 1: admin test builder

Admins can now create a **Test** that mixes MCQ, coding and theory questions, reorder them, and publish it.
Students can attempt published tests since Phase 2 (see the Phase 2 section below). Code execution (Piston) and theory evaluation by the admin come in Phases 3–4.
Existing categories, question bank, category quizzes, results and performance analysis are unchanged.

### Run on Windows (PowerShell)
1. Install **Node.js 18+** (https://nodejs.org) and **MongoDB Community Server** (https://www.mongodb.com/try/download/community, choose "Install as a Service"). Check it runs: open *Services* and look for "MongoDB Server", or use MongoDB Atlas instead.
2. Backend:
   ```powershell
   cd quizmaster\backend
   npm install
   copy .env.example .env
   notepad .env        # set MONGO_URI and a long random JWT_SECRET
   npm run dev
   ```
   If you already have a working `.env`, keep it. Phase 1 adds no new variables.
3. Frontend (second PowerShell window):
   ```powershell
   cd quizmaster\frontend
   npm install
   copy .env.example .env
   npm run dev
   ```
   Open http://localhost:5173.

**Important – existing data:** nothing needs to be migrated. Old questions without a `type` field keep working as MCQs. `npm run seed` is now safe to run again: it only adds missing demo data and never deletes anything (see "Data safety" above).

### Try it (admin)
1. Log in as the admin, open **Tests** in the sidebar, click **Create test**.
2. Enter title, category, duration and total marks, then click *Create and add questions*.
3. Choose a type in the **Question type** dropdown and click **Add question**. Add any mix, for example MCQ (2) → Coding (10, 5 test cases) → Theory (5) → MCQ (2) → Coding (10, 10 test cases) → total 29.
4. Use ↑ / ↓ to reorder, **Edit** to change a question (its type cannot change), **Delete** to remove it.
5. Click **Publish test**. Publishing requires at least one question, at least one test case per coding question, and *total marks = sum of question marks*. A published test is locked; **Unpublish** is possible only while no student has attempted it.

Coding questions: mark test cases as **Hidden** (never shown to students) or visible, and give each a **weight**. Scoring is *proportional* (marks × weight of passed cases ÷ total weight) or *all or nothing*.

### Admin API added (all admin-only, JWT required)
| Method and path | Purpose |
|---|---|
| `GET /api/tests`, `POST /api/tests` | List / create tests |
| `GET /api/tests/:id`, `PUT /api/tests/:id`, `DELETE /api/tests/:id` | Read (questions in order) / edit details (draft only) / delete (no attempts only) |
| `POST /api/tests/:id/publish`, `POST /api/tests/:id/unpublish` | Publish / back to draft |
| `POST /api/tests/:id/questions` | Add a question (`type`: `mcq`, `coding`, `theory`) |
| `PUT /api/tests/:id/questions/:qid`, `DELETE /api/tests/:id/questions/:qid` | Edit / delete a question |
| `PUT /api/tests/:id/reorder` | Body `{ "order": [questionId, ...] }` |

### Run the Phase 1 test suite (optional)
It starts the real server and calls the real API (78 checks, including that old data and quizzes still work).
It **wipes the database it uses**, so it only runs on a database whose name contains `test`:
```powershell
cd quizmaster\backend
$env:TEST_MONGO_URI="mongodb://127.0.0.1:27017/quizmaster_test"
npm run test:phase1
```

### Files changed in Phase 1
- Modified (small, additive): `backend/models/Question.js`, `controllers/quizController.js`, `categoryController.js`, `questionController.js`, `adminController.js`, `seed/seed.js`, `server.js`; `frontend/src/App.jsx`, `components/DashboardLayout.jsx`, `components/Modal.jsx`, `index.css`.
- New backend: `models/Test.js`, `models/TestAttempt.js`, `controllers/testController.js`, `routes/testRoutes.js`, `utils/validateTestQuestion.js`, `tests/phase1.integration.js`.
- New frontend: `pages/admin/ManageTests.jsx`, `pages/admin/TestBuilder.jsx`, `components/TestFormModal.jsx`, `components/QuestionEditorModal.jsx`, `utils/questionTypes.js`.


## Mixed-question tests – Phase 2: student attempts

Students can now see published tests, read the instructions, start a timed attempt, answer MCQ / theory / coding questions with autosave, and submit. MCQs are marked automatically on the server. Theory answers wait for manual evaluation (the admin screen for that is Phase 4). **Code is saved; running and marking it is added in Phase 3 below and stays switched off until you set up Piston.**

### Setup
Nothing new to install. Pull in the new files, then restart the backend (`npm run dev`) and the frontend.
- Optional new variable in `backend/.env`: `ATTEMPT_GRACE_SECONDS=3` (seconds after the deadline during which the very last autosave is still accepted; default 3).
- On the first start MongoDB gets two new unique indexes on `testattempts` automatically (one attempt per student per test, and only one *running* attempt per student). Do **not** run `npm run seed` on a database you want to keep.

### Try it
1. As admin, create a test (Phase 1) and **Publish** it.
2. Log in as a student. The **Tests** menu item and a **Tests** section on the dashboard list published tests only.
3. Open a test, read the instructions, tick the box, click **Start test**.
4. Answer questions (changes save automatically; the header shows *Saving… / All changes saved*), move around with the question numbers on the right, then **Submit test** and confirm.
5. Refresh the page at any time: answers come back and the timer continues from the server's deadline.
6. The result page shows the **provisional score** (MCQs and blank answers) and the **pending marks** separately. The result becomes final only when nothing is pending (for example an MCQ-only test is final immediately).

### How the rules work
- **Timer:** the server stores `startedAt` and `expiresAt` (start + duration). The browser countdown only displays them and re-syncs with the server on every save and when the tab wakes up.
- **After the deadline:** answers are rejected (after the short grace period) and the attempt is finalized on the server with the answers saved in time. Submitting after the deadline also just finalizes it. Expired attempts are finalized when the student next opens the app (there is no background job).
- **One attempt:** unique indexes make a second attempt of the same test impossible, and only one test can be running at a time. Starting again while it runs simply resumes the same attempt.
- **Final submit is idempotent:** double clicks, two tabs, or timeout + manual submit all produce one submission and one grading.
- **Grading:** MCQ right = full marks, wrong/blank = 0. Theory with text and coding with code are *pending* and get **no automatic marks**. A completely blank theory or coding answer is graded 0 (nothing to evaluate).
- **Secrets:** students never receive correct MCQ answers, hidden test cases, test case weights or evaluation guidelines, before or after submission. Visible example test cases (the ones the admin did not mark hidden) are shown.

### Student API (student role only, JWT required)
| Method and path | Purpose |
|---|---|
| `GET /api/attempts/available-tests` | Published tests with this student's attempt status |
| `GET /api/attempts/tests/:testId` | Instructions info (duration, marks, per-type breakdown); 404 if not published |
| `POST /api/attempts/start` `{ testId }` | Start (201) or resume (200) the attempt; 409 if already attempted or another test is running (`attemptId` in the body) |
| `GET /api/attempts/my` | History of this student's attempts |
| `GET /api/attempts/:id` | Running attempt (questions without secrets, saved answers, server clock) or the result view; expired attempts are finalized here |
| `PUT /api/attempts/:id/answers/:questionId` | Autosave. Body by type: `{ selectedOption: 0-3 or null }`, `{ theoryText }`, `{ language, code }` |
| `POST /api/attempts/:id/submit` | Final submit (idempotent) |

### Run the Phase 2 tests (optional)
They start the real server and use a real MongoDB. They **wipe the database they use**, so the name must contain `test`:
```powershell
cd quizmaster\backend
$env:TEST_MONGO_URI="mongodb://127.0.0.1:27017/quizmaster_test"
npm run test:phase2     # 89 checks
npm run test:phase1     # 78 checks (Phase 1 + regression)
```

### Limitations (honest list)
- **Coding is evaluated only when Phase 3 code execution is enabled** (see below). Otherwise Run Code / Submit Code are disabled and code marks stay pending.
- *(Added in Phase 4: the admin attempts list and marking screen.)*
- Test results are not yet part of the Performance / weak-subject analysis.
- An attempt nobody opens again stays `in_progress` in the database until its student next uses the app (Phase 4 admin views will finalize expired attempts too).
- No retake or reset of an attempt by the admin yet.
- Closing the tab can lose up to about one second of typing (autosave is debounced 0.8 s); a warning appears if something is still unsaved. If the connection drops, saving retries every 3 seconds.
- The browser tests I ran drove the real React screens in a simulated browser (jsdom), not a real Chrome/Edge, so please also try it by hand, especially on a phone.

### Files changed in Phase 2
- Modified: `backend/models/TestAttempt.js`, `backend/server.js`, `backend/package.json` (test script), `backend/.env.example`; `frontend/src/App.jsx`, `components/DashboardLayout.jsx`, `pages/student/StudentDashboard.jsx`, `utils/format.js`, `utils/questionTypes.js`, `index.css`.
- Added backend: `controllers/attemptController.js`, `routes/attemptRoutes.js`, `services/grading.js`, `services/attemptService.js`, `tests/phase2.integration.js`.
- Added frontend: `pages/student/StudentTests.jsx`, `pages/student/TestInstructions.jsx`, `pages/student/TakeTest.jsx`, `components/TestCard.jsx`, `components/TestsPreview.jsx`, `components/AttemptResult.jsx`.


## Code runner setup (fixes "Runner not ready. Code execution is switched off")

That message means `backend/.env` still has `CODE_EXECUTION_ENABLED=false` (or Piston is not running). Student code is never run by Node; the backend sends it to **Piston** in Docker.

```
docker compose up -d piston      # from the project folder; starts Piston on 127.0.0.1:2000 only
cd backend
npm run setup:runner             # waits for Piston, installs Python/JS/Java/C/C++, runs the real checks,
                                 # and ONLY IF they pass writes CODE_EXECUTION_ENABLED=true + PISTON_URL into backend/.env
npm run dev                      # restart; the log says "Code runner ready (...)"
```
If you already have a `.env`, you can also set `CODE_EXECUTION_ENABLED=true` and `PISTON_URL=http://127.0.0.1:2000` yourself, then restart.

What is checked and shown now
- **Readiness** = switch on + Piston reachable + languages installed + **a real test program actually ran**. `GET /api/tests/execution-status` (teachers/admin, shown as a warning in the test builder) lists every problem with the fix. Students get a safe `GET /api/attempts/code-runner` (no server details); the exam page polls it every 20 s.
- `localhost` in `PISTON_URL` is used as `127.0.0.1`: Docker publishes IPv4 only and Node may try IPv6 first, which looked like "Piston not reachable".
- **Run Code** shows stdout, stderr and compiler errors. **Submit Code** runs all visible and hidden cases and scores them with the question's rule (proportional by case weight, or all-or-nothing). Hidden cases only return a verdict; their input, expected output, actual output and weights are never sent to students.
- **Runner unavailable:** Run/Submit are disabled with a red explanation (not installed / not reachable / not enabled), the server answers 503 with the same clear message, and a failed submit does not use up one of the student's submissions.
- **Final submit while the runner is down:** the attempt is saved and the coding answer stays *pending*, but now with a visible reason on the result page ("Code not evaluated yet ..."). When the runner comes back, a background watcher re-evaluates those answers automatically (teacher-given marks are never overwritten); a teacher can also re-run or mark by hand.
- Checks: `npm run test:runner` (no database or Docker; mock Piston), `npm run check:executor` and `npm run test:e2e:piston` (your real Piston).

## Mixed-question tests – Phase 3: running and marking code with Piston

Students can now **Run Code** (one run with their own input) and **Submit Code** (tested on the server against **all** test cases, hidden ones included). When the whole test is submitted, the code in the editor is evaluated on the server and the marks are calculated from the admin's scoring rule. Node never runs student code: it only sends it to a **self-hosted Piston** server running in Docker.

> **Read this first: what has and has not been verified**
>
> | What | How it was tested | Status |
> |---|---|---|
> | Our code: request building, response parsing, output comparison, scoring, hidden-case secrecy, limits, rate limits, concurrency, background grading, retry, the two scripts | **MOCK Piston** (`backend/tests/mockPiston.js`). The mock **does not run any code**; it returns canned answers. Real Express server + real MongoDB. | Passed (36 unit + 90 integration + 24 UI checks) |
> | Phase 1 and Phase 2 regression, frontend build | Real server + real MongoDB | Passed (78 + 89, build OK) |
> | **A real Piston container: compilers/interpreters, sandbox isolation, real time/memory/output limits, network blocking, Windows + Docker Desktop** | **NOT tested by me** (no Docker in my environment) | **Unverified until you run `npm run check:executor` and it prints `VERIFIED`** |
>
> The mock tests prove the application logic. They say **nothing** about whether your Docker/Piston setup really isolates and runs code. Do not enable code execution for real students until `check:executor` passes on your machine. Details of Piston's HTTP API and Docker command come from Piston's public documentation; I could not test them against a live container.

### Windows setup (Docker Desktop)

1. **Install Docker Desktop** (https://www.docker.com/products/docker-desktop/) with the **WSL 2 backend**, start it, and wait until it says *Docker Desktop is running*. Piston needs a Linux host with **cgroup v2** (current Docker Desktop/WSL 2 kernels normally have it).
2. **Start Piston** in PowerShell. This binds it to your own computer only (`127.0.0.1`); Piston has no login, so **never publish port 2000 to the network**:
   ```powershell
   docker volume create piston_data
   docker run -d --name piston_api --restart unless-stopped --privileged `
     -p 127.0.0.1:2000:2000 -v piston_data:/piston `
     -e PISTON_RUN_TIMEOUT=10000 -e PISTON_COMPILE_TIMEOUT=20000 `
     -e PISTON_RUN_CPU_TIME=10000 -e PISTON_COMPILE_CPU_TIME=20000 `
     -e PISTON_OUTPUT_MAX_SIZE=65536 `
     ghcr.io/engineer-man/piston
   ```
   The `PISTON_*` lines raise Piston's default limits (3 s run time, 1024 characters of output) so they accept our largest allowed time limit (10 s). Names are from Piston's configuration docs; `check:executor` tells you if they are not accepted.
   `--privileged` is required by Piston's sandbox (it uses isolate). Treat the container as sensitive: run it on a machine you control, not on a shared or public server.
3. **Check it started:** `docker ps` (status *Up*) and `docker logs piston_api` (no errors).
4. **Install the language runtimes** (Python, JavaScript, Java, C, C++). This downloads packages and can take several minutes:
   ```powershell
   cd quizmaster\backend
   npm install
   npm run install:runtimes
   ```
5. **Verify it for real:**
   ```powershell
   npm run check:executor
   ```
   It runs a program in every language, a compile error, a runtime error, an infinite loop (must be stopped by the time limit), the 10 s limit, parallel runs, large input, the memory limit, and a network probe. Every required check must pass and the last line must be `VERIFIED: the executor works against http://localhost:2000 ...`. Read any `WARN` lines (memory limit not enforced, network not blocked). If it prints `NOT VERIFIED`, fix the listed problems first. If it prints `NOT REAL PISTON ... MOCK`, `PISTON_URL` points at a test mock.
6. **Switch it on** in `backend\.env` and restart the backend:
   ```
   CODE_EXECUTION_ENABLED=true
   PISTON_URL=http://localhost:2000
   ```
   The admin test builder shows a **"Code runner not ready"** warning when a test has coding questions and Piston is switched off, unreachable or missing a language.

**Troubleshooting**
| Problem | What to try |
|---|---|
| Container exits immediately | `docker logs piston_api`. Check Docker Desktop uses WSL 2 and `--privileged` is present. |
| `npm run install:runtimes` cannot reach Piston | `docker ps`; is port 2000 free? Open http://localhost:2000/api/v2/runtimes in a browser. |
| `check:executor`: "time limit (10 s) is accepted" fails | Piston's own limits are lower: set the `PISTON_RUN_TIMEOUT` / `PISTON_RUN_CPU_TIME` variables and recreate the container (`docker rm -f piston_api`, run step 2 again; the volume keeps your runtimes). |
| A language is "not installed" | `npm run install:runtimes` again; read the `MISSING` lines. Package names differ between Piston versions. |
| Java programs fail | The public class must be named **Main**. Java may need more memory: raise `EXEC_MEMORY_LIMIT_MB`. |
| Correct programs fail with "Output limit exceeded" | Raise `PISTON_OUTPUT_MAX_SIZE`. |
| Students see "code execution service is not reachable" | Piston stopped. `docker start piston_api`. Coding marks of submitted attempts stay pending (never a silent 0) until retried (see below). |

### How code is run and marked
- **Run Code:** one execution with the student's custom input (default: the sample input). Not graded, no hidden test cases involved. Limited to 10 runs per minute per student.
- **Submit Code:** the code is saved and executed on the server against every test case. The student sees `X of N test cases passed` plus a verdict per test case. **Visible** test cases show input, expected and actual output; **hidden** ones show only a verdict (Passed, Wrong answer, Time limit exceeded, Runtime error, ...). Never their input, expected output, program output or error text (error text can echo the input). Limit: `EXEC_MAX_SUBMISSIONS` (default 10) per question; only one evaluation at a time per question; 6 per minute per student. A failure of the execution service does not use up a submission.
- **Which code counts:** the code that is **in the editor when the whole test is submitted** (or time runs out). If it is identical to the last submitted code, the stored result is used; if it differs (or was never submitted), it is evaluated at final submit.
- **Final grading** runs in the background. The submit request returns immediately and the result page refreshes itself until the code has been evaluated. Duplicate or parallel submits evaluate the code only once.
- **Marks** (always calculated on the server; the browser never sends marks):
  - *Proportional:* question marks x (weight of passed test cases / total weight), rounded to 2 decimals.
  - *All or nothing:* full marks only if every test case passes.
  - A compile error scores 0. Blank code scores 0.
- **Output comparison:** `\r\n` equals `\n`; spaces/tabs at the end of each line and blank lines at the end are ignored; everything else must match exactly (case-sensitive, inner spaces matter). There are no floating-point tolerances or special checkers.
- **If Piston is down at final grading:** the coding answer stays **pending** with a message (never marked 0 by mistake) and the attempt is not released. After fixing Piston, an admin can retry (a screen for this comes in Phase 4):
  ```powershell
  Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/tests/attempts/ATTEMPT_ID/evaluate-code -Headers @{ Authorization = "Bearer ADMIN_TOKEN" }
  ```
- **Limits** sent to Piston per execution: run time = the question's time limit (1-10 s, wall and CPU), compile time `EXEC_COMPILE_TIMEOUT_MS`, run memory `EXEC_MEMORY_LIMIT_MB`. Our own limits: code 50,000 characters, input `EXEC_MAX_STDIN_CHARS`, output kept to 10,000 characters, `EXEC_MAX_CONCURRENT` programs at once with a queue of `EXEC_MAX_QUEUE`, `EXEC_CASE_PARALLELISM` test cases per submission, `EXEC_SUBMIT_BUDGET_SECONDS` per Submit Code. Network access is disabled by Piston by default (checked, not guaranteed, by `check:executor`).

### Settings (`backend/.env`, all in `.env.example`)
`CODE_EXECUTION_ENABLED` (default `false`), `PISTON_URL`, `PISTON_AUTH_TOKEN` (only for a protected instance), `EXEC_COMPILE_TIMEOUT_MS`, `EXEC_MEMORY_LIMIT_MB`, `EXEC_MAX_CONCURRENT`, `EXEC_MAX_QUEUE`, `EXEC_CASE_PARALLELISM`, `EXEC_MAX_SUBMISSIONS`, `EXEC_MAX_STDIN_CHARS`, `EXEC_SUBMIT_BUDGET_SECONDS`. Optional `PISTON_LANGUAGE_MAP` (JSON) if your Piston uses another runtime name, for example `{"cpp":"cpp"}`.

### New API
| Method and path | Who | Purpose |
|---|---|---|
| `POST /api/attempts/:id/questions/:questionId/run` `{ language, code, stdin? }` | student | Run once, not graded |
| `POST /api/attempts/:id/questions/:questionId/submit-code` `{ language, code }` | student | Save and evaluate against all test cases |
| `GET /api/tests/execution-status` | admin | Is Piston enabled/reachable, which languages are installed |
| `POST /api/tests/attempts/:attemptId/evaluate-code` | admin | Retry evaluation of coding answers left pending (202) |

Existing responses gained fields: attempts include `capabilities`, results include `evaluating`, `codeExecution` and per-answer `codeResult` (student-safe), test info includes `codeExecution`.

### Tests (all need a MongoDB; they wipe a database whose name contains `test`)
```powershell
cd quizmaster\backend
$env:TEST_MONGO_URI="mongodb://127.0.0.1:27017/quizmaster_test"
npm run test:phase3     # 36 unit + 90 integration checks, WITH A MOCK PISTON
npm run test:phase1     # 78
npm run test:phase2     # 89
npm run check:executor  # the REAL check, against your Piston container (no database needed)
```

### Limitations (honest list)
- **Not verified against a real Piston container** (see the table at the top). Package and environment variable names come from Piston's documentation.
- *(Added in Phase 4: admin attempts list, marking screen and a re-evaluate button.)*
- Compiled languages (Java, C, C++) are compiled again for every test case, so large tests with slow compilers take longer.
- One source file per answer, input only through standard input, exact-match comparison (no tolerance for decimals, no special checkers).
- Time limits are applied per test case as wall and CPU time; very small limits (1 s) can fail Java because of JVM start-up.
- A background evaluation interrupted by a server restart is picked up again when the attempt is next opened, after about 5 minutes.
- Rate limits and the execution queue live in the memory of one backend process (fine for one server, not for several).
- The browser tests drive the real React screens in a simulated browser (jsdom), not in Chrome or Edge; please also try it by hand.

### Files changed in Phase 3
- Modified backend: `models/TestAttempt.js`, `services/grading.js`, `services/attemptService.js`, `controllers/attemptController.js`, `controllers/testController.js`, `routes/attemptRoutes.js`, `routes/testRoutes.js`, `package.json`, `.env.example`.
- Added backend: `services/codeExecutor.js`, `services/codeJudge.js`, `scripts/checkExecutor.js`, `scripts/installRuntimes.js`, `tests/mockPiston.js`, `tests/phase3.unit.js`, `tests/phase3.mock.integration.js`.
- Modified frontend: `pages/student/TakeTest.jsx`, `pages/student/TestInstructions.jsx`, `pages/admin/TestBuilder.jsx`, `components/AttemptResult.jsx`, `utils/questionTypes.js` (removed the hard-coded "not available" flag), `index.css`.
- Added frontend: `components/CodeResultView.jsx`.


## Mixed-question tests – Phase 4: marking, results and completing all three question types

Admins can now see every attempt of a test, **mark theory answers by hand with feedback**, review code with its submission history, and the student gets the **final result** as soon as nothing is waiting for marking. MCQ, theory and coding questions are all handled in one test.

### What is verified and how
| Area | How it was tested | Status |
|---|---|---|
| Marking, totals, release, history, memory limit, security, old data | Real server + real MongoDB + **MOCK Piston** (the mock does not run code). 78 checks (`npm run test:phase4`) | Passed |
| Admin builds all three question types, student takes the test, admin marks it, student sees the result | The real React screens in jsdom (a simulated browser) against the real backend, mock sandbox. 24 checks | Passed |
| Phases 1-3 regression + totals unit tests | 78 + 89 + 90 + 43 checks, frontend build | Passed |
| **Real code execution through your Docker Piston with real programs** | **Not run by me** (no Docker here). You run `npm run test:e2e:piston`. I only dry-ran that script against the mock, where it correctly refuses to say "verified". | **Verify on your machine** |

You told me your Piston already passes 22 checks with `npm run check:executor`. I could not see that run. `npm run test:e2e:piston` goes further: real programs in all five languages through the whole application (see below).

### Marking workflow
1. Open **Tests**, then **Attempts (n)** for a published test (also a button inside the test builder). The list shows each student with a status: *Needs marking*, *Evaluating code*, *Result released* or *In progress*; auto, teacher and waiting marks; and the final result. Filter by status. Opening the list finalizes attempts whose time has run out.
2. Click **Mark**. For each answer you see the question, the student's work and:
   - **MCQ:** the options, the correct answer and the student's choice (marked automatically).
   - **Theory:** your marking guidelines (only admins see them), the student's answer, a **marks** box (0 to the maximum, 2 decimals) and **feedback**. Save as often as you like; you can change marks later.
   - **Coding:** the code, the verdict of every test case (hidden cases only as verdicts), the **submission history** (every Submit Code and the final evaluation, each with its code) and execution time/memory. If the runner could not mark the code, you can **Re-evaluate code** or **mark it by hand**.
3. When no answer is waiting any more, the result is **released automatically**: final = automatic marks + your marks; the student sees the marks and your feedback (never the guidelines).

A blank theory or coding answer is graded 0 automatically (nothing to mark). Marks are only ever written by the server: students cannot send marks, status or feedback (those fields in a request are ignored).

### Other changes
- **Memory limit per coding question** (16-2048 MB, default shown in the form: 256; empty = server default `EXEC_MEMORY_LIMIT_MB`). Sent to Piston with every run, shown to the student.
- **Execution time and memory** are shown for Run Code and for every test case when Piston reports them.
- **MCQ title** (optional) next to the question text.
- **Submission history** per coding answer; the student sees only a short summary (counts), the admin sees the code.
- At start-up the backend logs a warning if `CODE_EXECUTION_ENABLED=true` but Piston is not ready.
- Safe concurrent marking: two admins marking different answers at the same moment both succeed (revision number, automatic retry).
- Old attempts (created before Phase 4) open, can be marked, and show correctly.

### New / changed API (admin only, JWT required)
| Method and path | Purpose |
|---|---|
| `GET /api/tests/:id/attempts?state=needs_marking\|evaluated\|in_progress\|evaluating` | Attempts of a test (finalizes expired ones) |
| `GET /api/tests/attempts/:attemptId` | One attempt in full (correct answers, guidelines, code, history) |
| `PUT /api/tests/attempts/:attemptId/answers/:questionId/grade` `{ marks, feedback? }` | Mark a theory answer (or code that is pending / already marked by hand); returns the updated attempt |
| `POST /api/tests/attempts/:attemptId/evaluate-code` | Re-evaluate pending code (from Phase 3) |
| Changed: `POST /api/tests/:id/questions` and `PUT .../questions/:qid` | MCQ `title` (optional); coding `coding.memoryLimitMb` (optional) |
| Changed student responses | Result views gain `manualMarks`, `scoreSoFar`, per-answer `markedBy`; Run Code gains `memoryKb`; attempts gain `history` summaries |

### Database changes (all optional fields, nothing to migrate)
`Question`: `coding.memoryLimitMb`. `TestAttempt`: `manualMarks`, `revision`; per answer `gradedBy`, `gradedAt`, `gradedById`, `codeHistory[]`; per test case result `memoryKb`. There is **no separate Submission model**: submissions live in the attempt (`answers[].codeResult` and `codeHistory`), so nothing was duplicated.

### Windows: how to run and check everything
```powershell
# 1. Piston running (docker ps) and runtimes installed, as in the Phase 3 instructions, then:
cd quizmaster\backend
npm install
npm run check:executor            # must end with VERIFIED

# 2. The real end-to-end test against YOUR Piston. It uses a database whose name contains "test" and WIPES it:
$env:TEST_MONGO_URI="mongodb://127.0.0.1:27017/quizmaster_test"
npm run test:e2e:piston           # must end with: VERIFIED END-TO-END

# 3. The automated suites (mock Piston, no Docker needed):
npm run test:phase1; npm run test:phase2; npm run test:phase3; npm run test:phase4

# 4. Run the app
copy .env.example .env            # first time only; set CODE_EXECUTION_ENABLED=true only after step 1 passed
npm run dev                       # and in quizmaster\frontend: npm install; npm run dev
```
`test:e2e:piston` takes a few minutes (Java and C++ compile, an infinite loop has to hit its time limit). It runs correct solutions in all five languages, partial credit, a compile error, wrong output, a runtime error, an infinite loop, a 64 MB memory limit, whitespace tolerance, the hidden-case secrecy checks and a final submit with server-side grading.

### Known issues and limits
- **Real Piston behaviour is unverified by me.** The mock tests prove the application logic only. Run `npm run test:e2e:piston`; if it fails, send me the output.
- **Code editor:** the existing plain editor (Tab inserts spaces, Esc then Tab leaves it) was kept; **Monaco was not added**. It needs bundling work that I cannot test here, and it is optional in your requirements.
- **Theory answers use a plain multiline editor** with autosave, not a rich-text editor.
- Question **categories** are chosen per test (test questions inherit the test's category); the separate question bank still has its own category selector.
- Manual marking of coding is only offered for answers the runner could not mark (pending) or that you already marked by hand.
- The memory value Piston reports (`memory`) may be missing on some Piston versions; the screens then show only the time.
- Marks cannot be exported yet (no CSV/PDF). Test results are not part of the Performance page yet.
- Rate limits and the execution queue live in the memory of one backend process.

### Files changed in Phase 4
- **Added backend:** `services/evaluationService.js`, `tests/phase4.integration.js`, `tests/realPiston.e2e.js`.
- **Modified backend:** `models/Question.js`, `models/TestAttempt.js`, `utils/validateTestQuestion.js`, `services/grading.js`, `services/attemptService.js`, `services/codeExecutor.js`, `services/codeJudge.js`, `controllers/attemptController.js`, `controllers/testController.js`, `routes/testRoutes.js`, `server.js`, `package.json`, `tests/phase3.unit.js` (extra unit tests).
- **Added frontend:** `pages/admin/AdminAttempts.jsx`, `pages/admin/GradeAttempt.jsx`.
- **Modified frontend:** `App.jsx`, `components/QuestionEditorModal.jsx`, `components/CodeResultView.jsx`, `components/AttemptResult.jsx`, `pages/student/TakeTest.jsx`, `pages/admin/TestBuilder.jsx`, `pages/admin/ManageTests.jsx`, `utils/format.js`, `index.css`.


## Full-screen exam mode

Tests and quizzes now run in full-screen. (The first version of this feature was frontend only. The tab-switch rules below added backend, database and API changes; see "Exam rules".)

### How it works for the student
1. The instructions page has a new **Full-screen exam mode** card, and the tick box mentions it.
2. **Start test** opens the test in full-screen (the browser only allows this from a click, so it is requested in that click).
3. If the student leaves full-screen (Esc, F11, switching it off...), a **warning screen** covers the questions (they are hidden on purpose) with a **Return to full-screen** button. The countdown is shown on the warning screen and **never pauses**. If time runs out while the warning is showing, the test is still submitted automatically.
4. **Refresh / reopening the test:** answers and the remaining time come back from the server exactly as before. A browser always leaves full-screen on refresh and cannot re-enter by itself, so a **Resume in full-screen** screen asks for one click.
5. When the test is submitted (or the student leaves the test page) full-screen is switched off and the normal menus come back. While a test is running, the top bar and side menu are hidden.

### Safety rules built in
- **Timer:** unchanged. The server writes the deadline once when the test starts; the browser only displays it. Refreshing, leaving full-screen or re-entering cannot reset or pause it.
- **Refresh without losing answers:** autosave waits 0.8 s after typing. Before this change, refreshing inside that window could lose the last keystrokes. The page now also sends unsaved answers when it is being closed or refreshed (`pagehide` + `fetch keepalive`).
- **Nobody is locked out:** if a browser refuses full-screen, the warning screen shows an error and a **Continue without full-screen** button. On browsers with no full-screen support for web pages (for example iPhone Safari) the test simply runs in the normal window, with a short notice.
- **Starting fails (for example another test is running):** full-screen is switched off again, so the student is not stuck on the instructions page.
- **Code editor:** in Chrome/Edge the Esc key is delivered to the page while in full-screen (hold Esc about a second to leave), so the editor's *Esc, then Tab* shortcut still works. In other browsers Esc leaves full-screen first; the warning screen then lets the student return.

### Limits (honest list)
- This is a **deterrent, not proctoring**. A student can still use another device, or another monitor. Leaving full-screen and tab switches ARE counted (see "Exam rules"), but nothing here can see other devices or other monitors.
- Pressing F11 (browser full-screen, not the page API) is treated as "not in full-screen"; the student just clicks the button once.
- A refresh sends the last unsaved answers in the background; if the browser kills that request (very rare, or an answer over about 64 KB of text), the existing "leave this page?" prompt is the safety net.
- Tested in headless Chromium against a mock API (start, exit, re-entry, refresh, refused/unsupported full-screen, failed start, timeout while the warning is open). **Not** tested on Safari, Firefox or phones: please try those by hand.

### Files changed
- Added: `frontend/src/hooks/useFullscreen.js`, `frontend/src/components/FullscreenGate.jsx`.
- Modified: `frontend/src/pages/student/TestInstructions.jsx`, `frontend/src/pages/student/TakeTest.jsx`, `frontend/src/index.css` (new rules appended at the end only).


## Exam rules: tab switches, auto-submit and Terms & Conditions

The admin controls these for every **test** (Create/Edit test form) and every **quiz** (Categories, Add/Edit category). All rules have defaults, so old tests and categories keep working without any change.

| Rule | Meaning |
|---|---|
| Run in full-screen | on/off (default on) |
| Tab / window switch limit | the exam is **submitted automatically when the count reaches this number** (3 = the third switch submits). **0 = never submit, only count.** Default 3, maximum 50 |
| Full-screen exit limit | same idea for leaving full-screen. Default 0 (only counted) |
| Terms & Conditions | text the student must accept before starting. Empty = a standard text |

### What the student sees
1. **Before starting:** the rules in plain words, the Terms & Conditions, and a tick box. **Start stays disabled until the terms are accepted.** For quizzes nothing is loaded or started until then.
2. **During the exam:** a counter `Tab switches: 1 / 3`. After every switch a warning says how many are left. When the limit is reached the exam is submitted with the saved answers and the student is told why.
3. **Refresh:** a refresh is **not** a tab switch (browsers fire "tab hidden" during a refresh, so these events are ignored while the page unloads). The counters, answers and timer come back.

### What the admin sees
Attempts list: switch count, full-screen exits and the reason for an automatic submit (time / tab switches / full-screen exits). Marking screen: counts, allowed limits, when the terms were accepted and a time-stamped event log. Quiz results list and detail: reported counts.

### Tests are enforced by the server, quizzes are not
- **Tests:** the server counts the events (atomic, so refresh or a second tab cannot reset it), copies the rules into the attempt when it starts (later edits never change a running exam) and submits the attempt itself. `POST /api/attempts/:id/violations`. Starting a test needs `acceptedTerms: true` in `POST /api/attempts/start`. Resuming a running attempt does not.
- **Quizzes:** the old quiz has no server-side session (no attempt record, no timer). The counts and the auto-submit are done by the student's browser and the numbers are sent with the submit, so a technical student could change them (and a refresh starts a new quiz with new random questions and counts from zero). The admin pages label them "reported by the student's browser". If you need quizzes enforced as strictly as tests, the quiz needs a server-side session; ask for it as a next step.

### Notes
- "Tab switch" means the tab became hidden, or another window took the focus for more than 1 second. One away period is counted once.
- Existing attempts that were already running before this update have no rules and are not affected.
- Tests: `npm run test:phase5` (70 checks). The phase 2, 3 and 4 tests now send `acceptedTerms: true` when they start a test.


## Teacher role, exam schedule, hidden results, live monitor

- **One login page** (`/login`) for students, teachers and admins. `/register` has a Student / Teacher switch. Optional: set `TEACHER_SIGNUP_CODE` in `backend/.env` so only people who know the code can register as teachers. Demo teacher after `npm run seed`: `teacher@quizmaster.com / Teacher@123`.
- **Teacher dashboard** (`/teacher`): teachers create subjects, tests and questions (MCQ, coding, theory) and see **only their own tests**. Students and other teachers cannot open them. Admins still see everything.
- **Exam schedule**: every test has "Exam starts at" and "Exam ends at". A test cannot be published without them. Students can start only inside the window; each student gets the full duration, but never beyond the end time. The schedule can be changed later (also after publishing).
- **Results are hidden until the teacher publishes them**: after submitting, a student sees only "Result not published yet". The teacher marks answers, then clicks **Publish results** on the Attempts page (can be hidden again with **Hide results**). Publishing is refused while a student is still writing. Tests that existed before this change also start as "hidden".
- **Live monitor** (`/teacher/tests/:id/live`, refreshes every 5 s): per student - questions attempted out of total, time left, tab switches, full-screen exits, how many times answers were saved, code submissions, last activity, and not-started count.
- Note: the older `tests/phase*.integration.js` scripts were written before schedules and hidden results existed, so they need a schedule on created tests and `resultsPublished` to pass again.


### Update: review tracking, per-student tab limit, admin as controller
- **Students** can press **Mark for review** on a question; the server also records which questions they opened. The live monitor shows per student: question numbers marked for review, questions seen but left unanswered, tab switches (with the limit), full-screen exits, answer saves and code submits.
- **Teacher** can raise the tab-switch limit of ONE student while the exam is running (**+1 / +3** in the live monitor). It cannot reopen an exam that was already auto-submitted.
- **Admin no longer creates tests, questions, marks or results.** Admin only looks (all tests, attempts, live monitor, practice questions) and manages people: **Teachers** and **Students** pages with **Block / Unblock** and **Delete** (deleting a teacher also deletes their tests and attempts; deleting a student deletes their attempts and results). A blocked user cannot log in and is signed out on the next request.
- Practice-quiz questions (question bank) are now added by teachers; admin can view them.

### Logging in as teacher, student and admin at the same time
The login is now stored **per browser tab** (sessionStorage), so you can open three tabs of the same browser and log in as admin, teacher and student at once without them logging each other out. The server allows any number of simultaneous sessions. Closing a tab logs that tab out. (Different browsers or devices always worked.)

### Resume an auto-submitted exam
In the live monitor, a row that was submitted automatically (tab-switch limit, full-screen limit or time up) shows **Resume exam** to the teacher. Answers are kept; the student continues with the time he had left (+ extra minutes the teacher adds), and gets N more tab switches (default 3) on top of what he already used. Marks given at the automatic submit are cleared and calculated again at the next submit. Not possible while the test's results are published (hide them first) or while the student is writing another exam. The student has to refresh his page after the teacher resumes. A teacher can also raise the limit of a student who is still writing with **+1 / +3**.

### Import questions from a PDF
In a **draft** test (teacher) click **Import from PDF**. The server reads the text of the PDF, finds the questions, and shows a review list where the teacher can fix text, options, the correct answer and marks, or untick questions. Only then are they added in one go, and the test's total marks are set to the sum of its question marks.
- Needs `npm install` in `backend` (new dependency `pdf-parse`).
- Understands numbered questions (`1.`, `Q1)`, `Question 1:`), options `A) B) C) D)` on separate lines or one line, `Answer: B` under each question or an "Answer Key" list at the end (`1-B 2-C`), and `[2 marks]`. A numbered question without options becomes a theory question.
- Scanned PDFs (photos) have no text and are rejected: there is no OCR. Coding questions are not detected; add those by hand.
- Parser logic: `backend/utils/parseQuestionsFromText.js` (no database needed to test it).

### Nothing the teacher types is lost
- A test or question is saved in the database the moment the teacher clicks Save, and it is listed under **My tests** every time he logs in (draft or published).
- While a NEW test or a NEW question form is still open, what has been typed is also kept in the browser (per teacher). If the window is closed, the page refreshed or the tab crashes, the form comes back filled. The draft is removed after a successful save, or with "Start a new empty one".

### Registration: college email OTP (mandatory) - no documents, no admin approval
- **/register** (student or teacher) -> a 6-digit code is e-mailed to the address -> the user enters it on **/verify-email** -> the account is active and the user is logged in at once. Nothing is needed from the admin.
- The code is valid 10 minutes, a new one can be requested after 60 seconds, 5 wrong tries lock that code, and only a hash of the code is stored. Logging in before verifying sends the user to the code screen with a fresh code.
- To accept **college addresses only**, set `ALLOWED_EMAIL_DOMAINS=mycollege.edu.in` in `backend/.env` (comma separated; sub-domains like `cs.mycollege.edu.in` also pass). Empty = any email.
- Real SMTP is needed to e-mail the code (see the next section and `npm run check:email`). Without SMTP the code is printed in the backend terminal (`[email-otp]`) so you can try the flow while developing.
- Old accounts, the admin and the seeded demo accounts count as verified. A never-verified address can register again.

### Test code: teachers share it, students join with it
- Every new test gets its own **unique 8-character code** automatically (like `7K3F-9PX2`; no confusing 0/O/1/I/L). Tests made before this feature get a code the first time the teacher opens the tests list. The code is shown in **My tests** and on the test page (with Copy), and **New code** replaces it if it leaked.
- The student dashboard and Tests page have **Join a test**: a right code (published tests only) adds the test to the student's list and opens its details page, where the exam can be started (inside the teacher's exam window). Wrong, unknown and unpublished codes get the same answer, and guessing is rate limited (15 tries / 10 min).
- Students now see ONLY tests they joined with a code (or already attempted). Opening or starting a test without joining is refused.

### Forgot password: why no email arrives, and the fixes
The reset link is sent by email, which only works with **real SMTP settings** in `backend/.env` (`smtp.example.com` in `.env.example` is only a placeholder). Without them nothing can be sent.
1. Fill `SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / EMAIL_FROM` (Gmail: use a 16-character **App Password**, SMTP_HOST=smtp.gmail.com, port 587, SMTP_SECURE=false). Set `CLIENT_URL` to the address of your website (e.g. http://localhost:5173), because the link in the mail uses it. Restart the backend.
2. Run `npm run check:email` (or `npm run check:email you@gmail.com` to send a test mail). It prints the exact error if the mail server refuses.
3. While email is NOT configured, the reset link is printed in the **backend terminal** (look for `[forgot-password]`), so you can still copy it.
4. The admin can always help: **Teachers / Students → Reset password** gives the user a new temporary password (shown once).
Failures are logged in the backend terminal; the website always shows the same "link sent" message on purpose, so nobody can find out which emails are registered.

## Random question selection and random question order

When creating/editing a test the teacher has two **separate** switches:

- **Random question selection** – set "Questions per student" (N). Every student gets N questions picked at random from the test's question bank. All questions must have equal marks (so every paper has the same total); on publish the test's total marks are set automatically to N × marks.
- **Random question order** – every student sees the (chosen) questions in a different order. Works with or without selection.

How it works: when a student clicks Start, the server builds that student's paper (crypto-random Fisher–Yates, `utils/randomizer.js`) and stores it in the attempt (`attempt.answers`). A refresh therefore always restores the same questions in the same order. The attempt also stores its own `totalMarks` (sum of the questions that student got), so marks and percentage are calculated against the student's own paper. Both switches off = the old behaviour (all questions, teacher's order).

Notes: selection is not balanced by question type; MCQ options are not shuffled; the live monitor's question numbers refer to each student's own paper; a resumed attempt keeps its original paper.


## Admin security

- **One admin only.** Enforced in the database (unique index on `role: 'admin'`) and in the User model. The admin cannot be registered on the website, and nobody can set or change a role to/from admin through the API (`/register` rejects any role except student/teacher; model hooks block admin creation, role changes and `role: 'admin'` updates).
- **Created from the server only.** Put `ADMIN_EMAIL` and `ADMIN_PASSWORD` (10+ chars, upper + lower + number) in `backend/.env`; the admin is created at server start, or run `npm run admin:create`. If an admin already exists nothing changes. After the first start remove `ADMIN_PASSWORD` from `.env`. There is no built-in default password.
- **Login = email + password only.** No OTP for the admin. 5 wrong passwords lock the admin login for 15 minutes; the admin token expires after `ADMIN_JWT_EXPIRES_IN` (default 8h). The admin cannot be blocked or deleted from the website.
- **No e-mail password reset for the admin** (forgot-password / reset-password ignore the admin account). Lost the password? Set a new `ADMIN_PASSWORD` in `.env` and run `npm run admin:reset` on the server.
- **Authorization.** The role is read from the database on every request (never trusted from the token). `/api/admin/*` requires `protect` + `authorize('admin')`; teachers own their tests; admin is read-only on tests/attempts.
- If your database already has more than one admin, the unique index cannot be built: keep one and delete the others first.
