# Smart To-Do Planner

A deterministic task ranking and day-by-day scheduling web app with optional Google Gemini AI assistance for natural-language task entry, priority/effort suggestions, and plain-language plan summaries.

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Ensure `.env` exists (copy from `.env.example` and add your `GEMINI_API_KEY`):
   ```bash
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-3.8-flash
   PORT=3000
   ```
3. Run the app with one command:
   ```bash
   npm start
   ```
4. Open http://localhost:3000 in your browser.

## Run Tests

```bash
npm test
```

## Features
- **Deterministic Planning Engine (`shared/planner.js`):** Scores open tasks using `0.5 * Priority + 0.4 * Urgency + 0.1 * Quick-Win`, splits tasks larger than remaining daily hours across days, flags overdue and at-risk tasks, and generates `.ics` calendar exports.
- **Gemini Backend Routes (`server.js`):**
  - `POST /api/parse-task`: Converts natural language into structured JSON (`title`, `description`, `priority`, `deadline`, `effort`).
  - `POST /api/suggest-task`: Suggests priority and effort when left blank.
  - `POST /api/explain-plan`: Generates a plain-language plan summary and tips for at-risk tasks.
  - Graceful 8-second timeout and deterministic fallback when Gemini is unavailable or no key is configured.
- **Browser UI (`public/`):** LocalStorage persistence, priority/status filters, progress bar, "Do This Next" spotlight, working-days & daily-hours settings, +20% effort buffer toggle, `.ics` export, and printable PDF layout.
