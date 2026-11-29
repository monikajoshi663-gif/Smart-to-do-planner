# Smart To-Do Planner: Product Requirements Document

**One-liner:** A to-do list that plans your day for you, ranking tasks by priority, deadline and effort.

## 1. Overview
Smart To-Do Planner turns a flat task list into a realistic schedule. Users add tasks with a priority, a deadline and an estimated effort. The app scores each task, ranks them, and fits them into the user's available hours to produce a day-by-day plan. It warns the user when a task cannot be finished before its deadline.

**Problem:** Flat to-do lists don't show what to do first, what fits in the available hours, or which tasks are becoming urgent.

## 2. Goals and Non-Goals
**Goals**
- Add a task in under 15 seconds.
- Rank tasks automatically by priority, deadline and effort.
- Generate a feasible schedule that respects daily available hours.
- Warn when a deadline cannot be met.

**Non-goals (hackathon):** team collaboration, native mobile apps, calendar two-way sync, machine-learned effort prediction.

## 3. Target Users
- **College student:** assignments and exams with different deadlines.
- **Working professional:** deliverables across the week with limited free hours.
- **Freelancer:** several clients, each with its own deadline.

## 4. User Stories
- Add a task with title, priority (High/Medium/Low), deadline and estimated hours.
- See tasks ranked by urgency.
- Set available hours per day (default 6).
- See a day-by-day schedule.
- Get a warning when a task cannot finish before its deadline.
- Mark tasks complete, edit or delete them, and see the plan update instantly.

## 5. Functional Requirements
| ID | Requirement | Priority |
| --- | --- | --- |
| FR1 | Create, edit, delete, complete tasks (title, description, priority, deadline, effort in hours, status) | Must |
| FR2 | Compute a priority score per task | Must |
| FR3 | Sort the list by score; filter by status and priority | Must |
| FR4 | Accept daily available hours and generate a day-by-day schedule | Must |
| FR5 | Flag overdue tasks and tasks that cannot fit before their deadline | Must |
| FR6 | Split tasks larger than one day's capacity across days | Should |
| FR7 | Persist data between sessions (localStorage) | Should |
| FR8 | Colour-coded priority (red High, amber Medium, green Low) and a progress bar | Should |
| FR9 | Export the plan as PDF or .ics | Could |
| FR10 | "Do this next" suggestion | Could |
| FR11 | **Gemini: natural-language task entry.** User types "Finish report by Friday, about 3 hours, high priority"; Gemini returns structured JSON (title, priority, deadline, effort) that pre-fills the task form | Must |
| FR12 | **Gemini: effort and priority suggestion.** If the user leaves effort or priority blank, Gemini suggests values the user can accept or edit | Should |
| FR13 | **Gemini: plan explanation.** After the plan is generated, Gemini writes a short plain-language summary ("Start with the report today because it is due tomorrow...") and tips for at-risk tasks | Should |
| FR14 | If the Gemini call fails or no API key is set, the app falls back to manual entry and the rule-based plan, so the core app never breaks | Must |

## 6. Planning Algorithm
**Score** (higher = do sooner): `Score = 0.5 * P + 0.4 * U + 0.1 * E`
- **P (priority):** High = 3, Medium = 2, Low = 1, scaled to 0-1.
- **U (urgency):** `1 / (days_left + 1)`. Overdue tasks get U = 1.
- **E (effort bonus):** tasks of 1 hour or less get a small quick-win boost.

**Scheduling steps**
1. Score and sort all open tasks.
2. From today, assign tasks in order until the day's available hours are used.
3. If a task is larger than the remaining hours, split it and carry the rest to the next day.
4. If a task's last scheduled day is after its deadline, flag it as "at risk".

**Example** (6 hours/day, today = day 1)
| Task | Priority | Deadline | Effort (h) | Result |
| --- | --- | --- | --- | --- |
| Submit report | High | Day 1 | 2 | Day 1 |
| Prepare presentation | High | Day 3 | 4 | Day 1 (4h) |
| Study for exam | Medium | Day 4 | 6 | Day 2 |
| Reply to emails | Low | Day 5 | 1 | Day 3 |

## 7. Non-Functional Requirements and Tech Stack
- Plan 100 tasks in under 1 second.
- Works on phone and laptop screens; core flow in 3 clicks.
- No data loss on refresh; validate inputs (no empty titles, no negative effort).
- Data stays in the user's browser.

**Stack:** React (or plain HTML/CSS/JS), browser localStorage for the MVP, and the **Google Gemini API** for the AI features. The planning engine is a pure function (tasks + available hours -> scored list + schedule) kept separate from the UI so it is easy to test. The scoring and scheduling stay rule-based and deterministic; Gemini is used only for understanding input and explaining results.

**Gemini integration**
- Use the Gemini API (for example a `gemini-2.5-flash` model, chosen for speed and low cost) through the official `@google/genai` SDK for JavaScript, or `google-genai` for Python.
- Store the key as `GEMINI_API_KEY` in a `.env` file. Never hard-code it or commit it to Git; add `.env` to `.gitignore`.
- Call Gemini from a small backend route (for example `/api/parse-task`, `/api/explain-plan`) so the key is never exposed in browser code.
- Ask Gemini for JSON output (response MIME type `application/json` with a schema) so results can be parsed reliably.
- Set a timeout of about 8 seconds and catch errors; on failure, fall back to manual entry (FR14).

**Architecture:** UI layer (task form, ranked list, schedule view) -> backend routes -> Gemini API (parse input, explain plan) and storage layer -> planning engine -> results shown in the UI.

## 7A. Backend Specification and Token Budget
The backend is a small Node.js + Express server (or Python + Flask) whose main jobs are keeping the Gemini key secret and keeping Gemini usage low so the API quota is not used up.

**Folder structure**
```
/server
  index.js            # Express app, middleware, routes
  routes/ai.js        # /api/parse-task, /api/explain-plan
  routes/tasks.js     # optional CRUD if not using localStorage
  services/gemini.js  # the only file that calls Gemini
  services/planner.js # rule-based scoring and scheduling (no AI)
  utils/cache.js      # in-memory cache
  utils/limiter.js    # rate limit and daily budget
.env                  # GEMINI_API_KEY (never committed)
.env.example
```

**API endpoints**
| Method | Route | Purpose | Uses Gemini? |
| --- | --- | --- | --- |
| POST | `/api/parse-task` | Natural-language text -> task JSON | Yes |
| POST | `/api/explain-plan` | Plan -> short explanation | Yes (optional) |
| POST | `/api/plan` | Tasks + available hours -> ranked list and schedule | No |
| GET/POST/PUT/DELETE | `/api/tasks` | Task CRUD (optional) | No |
| GET | `/api/health` | Server and quota status | No |

**Token-saving rules (the Gemini quota must not run out)**
1. **Rule-based first.** Scoring, ranking and scheduling never call Gemini. Only parsing and explaining do.
2. **Use a small, cheap model** (a Flash-class model) and set `maxOutputTokens` low: about 150 for task parsing and 200 for plan explanation.
3. **Short prompts.** Send only the needed text, never the whole task history. For explanations, send a compact summary (task title, score, day) instead of full task objects.
4. **Cache results.** Cache by hash of the input text (parse) or of the plan (explain), for 24 hours. Identical requests never hit Gemini twice.
5. **Call only on user action.** No calls on every keystroke. Parse on submit; explain only when the user clicks "Explain my plan". Debounce the buttons so double clicks do not send two calls.
6. **Rate limit.** Maximum 10 AI requests per minute per user (IP), and a global daily cap (for example 200 calls) set in `.env` as `MAX_DAILY_AI_CALLS`.
7. **Budget guard.** The server counts calls per day. When the cap is reached, AI routes return a clear "AI limit reached, use manual entry" response and the app keeps working with manual input.
8. **Fallbacks.** On timeout (8 seconds), error or HTTP 429, retry at most once, then fall back to manual entry (FR14). Never loop retries.
9. **Input limits.** Reject task text longer than 300 characters before calling Gemini.
10. **Demo safety.** During the hackathon demo, pre-cache the sample tasks so the demo works even if the quota is gone.

**Configuration (`.env.example`)**
```
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash
MAX_DAILY_AI_CALLS=200
AI_RATE_LIMIT_PER_MIN=10
PORT=3000
```

## 8. UX Flow
1. **Add Task:** a single text box for natural language ("Submit report by Friday, 3 hours, high priority") that Gemini turns into form fields, plus manual title, priority dropdown, deadline picker and effort in hours.
2. **Dashboard:** ranked tasks with colour-coded priority and overdue/at-risk badges.
3. **Plan view:** day-by-day cards with tasks and hours per day, a "Today" summary, and a Gemini-written explanation of the plan.
4. **Settings:** available hours per day and working days.

**Demo path:** add 5 tasks -> ranked list -> set 6 hours/day -> generate plan -> show an at-risk warning -> mark a task done and watch the plan update.

## 9. MVP Scope, Timeline and Risks
**MVP:** FR1-FR5, FR8, FR11 and FR14. Everything else is stretch.

| Hours | Work |
| --- | --- |
| 0-3 | Finalise scope, wireframes, data model |
| 3-9 | Build and unit-test the planning engine |
| 9-16 | Build the UI: add form, ranked list, plan view |
| 16-20 | Integrate, add storage, handle edge cases |
| 20-24 | Polish, prepare demo data, rehearse pitch |

| Risk | Mitigation |
| --- | --- |
| Users misjudge effort | Quick edits; optional +20% buffer |
| Many overdue tasks make the plan look broken | Show an "overdue" bucket and suggest rescheduling |
| Time runs out | Keep export and task splitting optional |

**Future roadmap:** Google Calendar sync and reminders, learning real effort from completed tasks, recurring tasks and dependencies, team workspaces and a mobile app.

## 10. Build Instructions for the AI Agent
Build the MVP as a web app with a small backend. Start with the planning engine (pure functions plus unit tests for scoring and scheduling), then the UI, then localStorage, then the Gemini routes. Read the key from the `GEMINI_API_KEY` environment variable, keep it server-side, and provide a `.env.example` file without a real key. Build the backend exactly as described in section 7A, including the cache, rate limit, daily call cap and low `maxOutputTokens` so Gemini quota is not wasted. Implement FR11 first (natural-language task entry returning JSON), then FR13 (plan explanation). Make sure the app still works with manual entry if Gemini is unavailable. Seed the app with the sample tasks from section 6 for the demo. Keep the code simple and runnable with one command.
