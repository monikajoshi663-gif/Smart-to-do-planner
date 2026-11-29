# Smart To-Do Planner

A deterministic task ranking and day-by-day scheduling web app with **separate `backend/` and `frontend/` applications** and token-budgeted Google Gemini AI assistance.

## Project Structure

```
backend/
  index.js            # Express API server (PORT=3000) with CORS & quota health
  routes/ai.js        # /api/parse-task, /api/suggest-task, /api/explain-plan
  routes/tasks.js     # /api/plan and optional /api/tasks CRUD
  services/gemini.js  # Sole module calling @google/genai (8s timeout, max 1 retry)
  services/planner.js # Pure rule-based scoring and scheduling engine
  utils/cache.js      # 24h in-memory SHA-256 TTL cache + demo pre-cache
  utils/limiter.js    # Per-IP rate limit (10/min) + global daily call cap
frontend/
  server.js           # Standalone static UI server (FRONTEND_PORT=5173)
  index.html          # UI markup
  styles.css          # Modern responsive styling
  app.js              # UI state, localStorage, toasts & backend API calls
  config.js           # Backend API base URL configuration
  planner.js          # Client-side pure planning engine module
start.js              # Starts both backend and frontend together
tests/                # Node unit & integration tests
```

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure `.env` (copy from `.env.example` and set `GEMINI_API_KEY`).
3. Run **both** backend and frontend with one command:
   ```bash
   npm start
   ```
   - Frontend UI: http://localhost:5173
   - Backend API: http://localhost:3000

Or run them in two separate terminals:
```bash
npm run start:backend
npm run start:frontend
```

## Run Tests

```bash
npm test
```
