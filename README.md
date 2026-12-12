# Afterbuild

**Is your work moving you toward your goal?** Afterbuild reads your AI chats, your GitHub and your AI agents' logs, shows your real progress and where you keep stalling, and tells you what to work on next.

Built for **Netlify Unwrapped 2026** (track 2, year in review).

## Links

| What | Link |
| --- | --- |
| Live website | https://afterbuildwrap.netlify.app |
| Build your review (the app) | https://afterbuildwrap.netlify.app/build |
| Sample review | https://afterbuildwrap.netlify.app/review?sample |
| Dashboard | https://afterbuildwrap.netlify.app/dashboard (opens once you have a review or the sample) |
| MCP endpoint for agents | https://afterbuildwrap.netlify.app/mcp |



## The problem

Indie hackers and founders now build with AI every single day. Ideas are explored in ChatGPT and Claude, strategies are debated, products are prototyped, code is shipped to GitHub, and AI agents quietly take on tasks in the background. Every decision, experiment, breakthrough, and setback leaves a digital trail.

But after a year, that trail is scattered across hundreds of conversations, dozens of repositories, countless prompts, and unfinished experiments. There's no single place that tells the full story of what an indie hacker or founder actually built, what made it to production, what was abandoned, what worked, or what kept getting in the way.

Today's year-in-review products measure activity: messages sent, hours spent, projects started, and streaks maintained. But activity isn't progress. They can't distinguish a weekend experiment from a product that found traction, an ambitious idea from a shipped feature, or a recurring bottleneck from a one-off setback.

Indie hackers and founders don't just need another activity report. They need an honest account of their year: what they accomplished, how they worked, where they lost momentum, which patterns kept holding them back, and what they should do differently next. Without that understanding, they risk spending another year repeating the same mistakes, chasing the same distractions, and solving the same problems.

## The product

Afterbuild turns your scattered AI activity into a clear, evidence-backed story of what you actually accomplished.

Bring your ChatGPT and Claude conversation exports, connect your GitHub account, and choose any period from 7 days to 2 years. Afterbuild analyzes your conversations, repositories, projects, and logged agent activity to reconstruct your building journey in four chapters:

1. **What you built:** Get a complete picture of every project you worked on, from early experiments to finished products. Each project is classified as shipped, active, stalled, or dropped, with a clear view of how far it progressed and what came out of your effort.

2. **What you didn't see:** Discover the patterns hiding in your work. See where projects repeatedly stall, which blockers keep slowing you down, how consistently you make progress, and how much of your time and effort actually went toward the goals you set.

3. **What your AI really did:** Go beyond counting prompts and conversations. See what your AI agents worked on, which tasks succeeded or failed, where you paid for overlapping tools, which ideas never made it beyond the conversation, and which AI recommendations you actually put into practice.

4. **What's next:** Turn everything you've learned into a practical plan for your next building cycle. Get recommendations grounded in your actual work patterns, recurring bottlenecks, unfinished projects, and progress toward your goals.

Your review is yours to control. Keep it completely private or share it through a single link. Inside your dashboard, you can rename, organize, or merge projects to keep your history accurate. And with agents continuously logging their work, Afterbuild can keep building your record in the background, making every future review richer, more complete, and easier to generate.

**The result isn't another productivity score or a recap of how busy you were. It's an honest record of what you built, what got in your way, and what you should do differently next.**


## How it solves the problem

### The story

An indie hacker spent 2026 building with ChatGPT and Claude: 185 chats, 7 repos and 18 projects. In December they wanted to know what the year had added up to, and they couldn't say. They remembered being busy. They didn't remember which projects they finished or why the rest stopped.

They dropped their exports into Afterbuild. A minute later the review told them plainly: 5 of the 18 projects shipped. 7 of the 13 unfinished ones stopped at the same stage, deploying. Login and sign-up problems blocked 4 projects. Their time to ship fell from 60 days in the first quarter to 35 in the last, and about 44% of their work went to the goal they had set. Each card linked to the chats and commits behind it, so they could check every claim.

For the first time they could see the pattern, and the last chapter turned it into recommendations for the next year.

This indie hacker is Afterbuild's sample. Their data is made up for the demo, and anyone can open their finished review on the live site.



### The core problem, and how Afterbuild answers it

| The core problem | What Afterbuild does |
| --- | --- |
| The work is scattered across chat apps, GitHub and agent logs | Imports ChatGPT and Claude exports, GitHub activity and agent tasks into one timeline of events |
| Counting activity isn't the same as judging outcomes | Sorts every chat and commit into projects and gives each one a status with clear rules |
| Patterns are invisible from inside the work | Finds where projects stall, which blockers repeat and how your pace changed |
| AI summaries can make things up | Code computes every number. AI only writes the words, and any source it cites that wasn't in its input is dropped |
| A yearly review comes too late | Works on any period, from the last 7 days to the last 2 years |

## Our unique features

- **Any period, not just a year:** this year, last quarter, the last 30 days or your own dates. The cards, comparisons and wording all follow the period.
- **Honest numbers:** every number on every card is computed in code from the database. The AI never invents a figure.
- **Every card shows its sources:** a "Show me" drawer opens the chats, commits and agent tasks behind any card.
- **Your agents keep their own record:** Claude Code, Cursor and other MCP clients connect with one key, log the tasks they finish, read your stats and can ask for a fresh review.
- **Nothing fails silently:** if an AI step fails, the review says so, and every number card still appears.
- **Private by default:** full chat transcripts are never stored, large exports are read in your browser, and you can delete everything in one call.
- **Share one link:** a public page shows chapter 1 and the cards you choose. Private cards stay hidden.
- **Try it instantly:** a sample indie hacker lets anyone open a finished review with no upload.

## Technical parts

Afterbuild is a static front end plus two Netlify Functions, a Netlify Database schema, AI Gateway calls and an MCP server.

| Piece | Where | What it does |
| --- | --- | --- |
| Front end | `public/` | Landing page, build page, review and dashboard: static HTML, CSS and ES modules. Exports are parsed in the browser (`public/assets/parse.js`) and sent in batches of 300 |
| API | `netlify/functions/api.mts` at `/api/*` | Sessions, imports, the step-by-step review build, dashboard, evidence, sharing, API keys |
| MCP server | `netlify/functions/mcp.mts` at `/mcp` | Six tools agents call to log their work and read it back |
| Database | `netlify/database/migrations/` | Schema (`0001`) and the seeded sample indie hacker (`0002`), applied by Netlify on every deploy |
| AI | `src/server/ai/gateway.ts` | Every model call goes through Netlify AI Gateway with the stock Anthropic SDK |

### How the Netlify pieces power it

- **Netlify Functions** run the API and the MCP server. A review builds in 14 short steps, one per call, so each step fits inside the function time limit.
- **Netlify Database** stores every user's events, projects, cards, recommendations, keys and share settings. Each deploy preview gets its own database branch, so previews never touch production data.
- **AI Gateway** reads the chats (classifying each one by project, stage, blocker, decision, idea and advice), tags projects against the user's goal, picks buried ideas, checks which AI advice was used, and writes each card's text, the period's theme and the recommendations. The gateway injects `ANTHROPIC_API_KEY` and `ANTHROPIC_BASE_URL` inside functions, so there are no keys in the code. Models: `claude-haiku-4-5` for reading and `claude-sonnet-5-5` for writing (override with `AFTERBUILD_MODEL_FAST` and `AFTERBUILD_MODEL_WRITER`).
- **The MCP server** is stateless Streamable HTTP. Agents authenticate with an `ab_live_` key and call six tools.

### How numbers and words are made

- **Numbers come from code.** Every count, percentage and duration is computed from the database in `src/server/pipeline/metrics.ts`.
- **Words come from AI.** The model receives those numbers plus short chat summaries and writes the text around them.
- **Sources are checked.** Any event id the model returns that wasn't in its input is dropped, so it can't cite evidence that doesn't exist.

### The review period

A review covers any period from 7 days to 2 years, not just a calendar year. Each user has one period (`period_start`, `period_end`, both inclusive, and `period_preset`), and every number follows it: imports keep only what falls inside it, project status (shipped, stalled, dropped) looks only at activity inside it, the dashboard and the cards count only it, and the MCP stats default to it.

Presets: `this_year` (the default), `last_year`, `this_quarter`, `last_quarter`, `last_30_days`, `last_90_days`, or `custom` with a start and end date. A preset is turned into fixed dates when it's chosen, so a review doesn't drift as days pass. The pace card splits the period into four equal parts (Q1 to Q4 for a calendar year). The wording follows the period too: "Your 2026 was a year of…", "Your Q3 2026 was a quarter of…", "Your last 30 days were a stretch of…".

Changing the period queues a rebuild. If the new period is wider than the old one, the response says `reimport_suggested: true`, because imports only kept what was inside the old period. Importing the same files again adds only the missing events.

### The yearbook build

A build is 14 short steps stored in `reports.pending_steps`. The front end calls `POST /api/build/step` until `done` is true, showing each step's `label` as progress. Each call does one step, so it stays inside the function time limit (10 seconds by default).

`classify → cluster → status → goals → metrics → ideas → followthrough → skills → write_1 → write_2 → write_3 → write_opening → recommend → finalize`

If an AI step fails (gateway down, timeout, bad output after a retry), the failure is recorded in `reports.ai_status` and returned in `yearbook.ai.failed_steps`. The build carries on and every numeric card still renders. Nothing fails silently. Classification retries a batch up to three times, then marks those chats as left out.

Project status follows the spec: **shipped** has a release, deploy, launch-stage chat or an agent task marked `launched`; **dropped** has a decision to stop or 90+ days idle; **stalled** has 30+ days idle; **active** otherwise.

### Privacy

- Full chat transcripts are never stored. The importer keeps a title, dates, counts and an excerpt of at most 1,200 characters, and the excerpt is deleted as soon as the chat is classified.
- Session tokens (`ab_sess_…`) and API keys (`ab_live_…`) are stored only as SHA-256 hashes. A key is shown once, when it's made.
- A GitHub token sent with an import is used for that request only and never stored.
- `DELETE /api/me` removes the user and everything linked to them.
- The public share page shows chapter 1 plus cards the user picks. Private cards (decision log, goal vs reality, buried ideas) stay hidden unless the user turns them on, and evidence ids are never public.

### The sample indie hacker

`POST /api/sample` gives a visitor their own copy of a seeded indie hacker (generated by `scripts/gen-sample.ts`, fixed review date 12 Dec 2026): goal "Build a profitable AI tool for small businesses", 18 projects (5 shipped, 9 stalled, 4 dropped), most unfinished projects stopping at deploying, auth blocking 4 projects, about 44% of activity on the goal, time to ship falling from 60 days in Q1 to 35 in Q4 (its period is the 2026 calendar year), three research tools (two paid), 8 unbuilt ideas, and about 300 tasks from research-agent, coding-agent and automation-agent with failures and retries.

The first visitor's copy builds the yearbook with AI. When it finishes with no AI failures it's handed back to the template, so every later visitor gets a finished yearbook instantly without spending AI credits. Visitors can create an API key on their copy and log agent tasks live during a demo; the dashboard and the live cards (timeline, shipped/stalled/dropped, agent record, AI workforce) update straight away.

### API

All routes are under `/api` and return JSON. Send `Authorization: Bearer <session_token>` except where marked public. Errors look like `{ "error": { "code", "message", "details" } }`.

| Method and path | Purpose |
| --- | --- |
| `GET /health` (public) | Database time, whether the sample is seeded, whether AI Gateway is available |
| `POST /founders` (public) | Start a session: `{ display_name?, stated_goal?, period?: { preset? } or { start, end } }` → `{ founder_id, session_token, period }` |
| `POST /sample` (public) | Start a session on a copy of the sample indie hacker |
| `GET /me`, `PATCH /me`, `DELETE /me` | Read the user and counts; change name or goal (re-tags projects); delete everything |
| `GET /period` | The current period, every preset with the dates it would use today, and the limits (7 to 731 days) |
| `PUT /period` | `{ preset }` or `{ start: "YYYY-MM-DD", end: "YYYY-MM-DD" }` → `{ period, rebuild_queued, reimport_suggested }` |
| `POST /import/conversations` | `{ source: "chatgpt" \| "claude", conversations: [digest…] }`, up to 500 a batch. The front end parses the export in the browser with `src/server/importers/conversations.ts` (pure code, works in the browser) and sends digests, so big exports never hit the upload limit |
| `POST /import/file?source=chatgpt\|claude` | Raw upload of the export zip or `conversations.json`, up to about 5.5 MB |
| `POST /import/github` | `{ username, token? }`: repos created, commits per month, releases, published repos |
| `GET /sources` | Imported sources and counts |
| `POST /build/step`, `POST /build/restart`, `GET /build/status` | Run the next build step; start over; progress |
| `GET /dashboard` | For the current period: headline numbers, a timeline per source (by day for 92 days or less, otherwise by month), projects, recent agent tasks |
| `PATCH /projects/:id`, `POST /projects/merge` | Rename a project; merge projects `{ into, from: [ids] }` |
| `GET /events?insight=<id>` or `?ids=a,b` or `?from=&to=&project=&source=` | The "Show me" drawer: the events behind a card, each with a `source_link` |
| `GET /yearbook` | The four chapters, cards, recommendations, opening line and share settings |
| `PATCH /share` | `{ enabled, show_private?, highlights?: [card_key] }` |
| `GET /share/:slug` (public) | The public yearbook for `/y/:slug` |
| `GET /tools`, `PUT /tools/:name` | AI tools seen; mark one paid with a monthly cost `{ is_paid, monthly_cost }` (feeds the overlap card) |
| `GET /keys`, `POST /keys`, `DELETE /keys/:id` | MCP API keys. `POST` returns the key once plus ready-to-paste client config |

Card keys: `timeline`, `shipped_stalled_dropped`, `decision_log` (chapter 1); `biggest_discovery`, `stall_pattern`, `goal_vs_reality`, `repeated_blockers`, `your_pace` (chapter 2); `ai_workforce`, `agent_record`, `overlap`, `buried_ideas`, `ai_followthrough`, `skills` (chapter 3); `next_year` (chapter 4).

### MCP server

Endpoint: `https://afterbuildwrap.netlify.app/mcp` (Streamable HTTP, stateless, JSON responses). Authenticate with `Authorization: Bearer ab_live_…` from `POST /api/keys`.

| Tool | What it does |
| --- | --- |
| `log_activity` | Record a task: `agent_name`, `task`, `outcome` (completed, failed, in_progress, abandoned), optional `project`, `tools_used`, `role`, `details`, `error_reason`, `launched`, `time_saved_minutes`, `occurred_at` |
| `get_agent_history` | Logged tasks, newest first, by agent, project or dates |
| `get_completed_tasks` | Completed tasks |
| `get_tool_usage` | How often each tool was used, per agent; optional `start` and `end` (defaults to the review period) |
| `get_productivity_stats` | Totals by agent, project, month and type; optional `start` and `end` (defaults to the review period) |
| `generate_review` | Builds or refreshes the review and returns its links; optional `preset` or `start` and `end` to change the period first; call again while `done` is false |

Connect a client (replace the key):

```bash
# Claude Code
claude mcp add --transport http afterbuild https://afterbuildwrap.netlify.app/mcp --header "Authorization: Bearer ab_live_..."
```

```json
// Cursor (.cursor/mcp.json)
{ "mcpServers": { "afterbuild": { "url": "https://afterbuildwrap.netlify.app/mcp", "headers": { "Authorization": "Bearer ab_live_..." } } } }
```

```json
// Claude Desktop (claude_desktop_config.json), through mcp-remote
{ "mcpServers": { "afterbuild": { "command": "npx", "args": ["-y", "mcp-remote", "https://afterbuildwrap.netlify.app/mcp", "--header", "Authorization:${AFTERBUILD_AUTH}"],
  "env": { "AFTERBUILD_AUTH": "Bearer ab_live_..." } } } }
```

### Running it locally

Needs Node 20+ and a local Postgres for tests.

```bash
npm install
npm run typecheck
TEST_DB_URL=postgres://postgres@localhost:5432/afterbuild_test npm test   # drops and recreates that database's schema
npm run gen:sample                                                        # regenerate migration 0002
netlify dev                                                               # full stack with Netlify Database and AI Gateway
```

Tests (vitest) run against real Postgres with a stand-in model, and cover the parsers, the sample indie hacker's numbers, the full build, AI failures, sharing, project edits, deletion, the GitHub importer and the MCP server over HTTP.

### Settings

| Variable | Default | Notes |
| --- | --- | --- |
| `GITHUB_TOKEN` | none | Optional. Raises GitHub's limit from 60 to 5,000 requests an hour and scans up to 20 repos instead of 10 |
| `AFTERBUILD_MODEL_FAST`, `AFTERBUILD_MODEL_WRITER` | `claude-haiku-4-5`, `claude-sonnet-5-5` | Models used through AI Gateway |
| `AFTERBUILD_AI_TIMEOUT_MS` | `8000` | A model call gives up after this, so the step records the failure instead of the function being cut off |
| `AFTERBUILD_STEP_BUDGET_MS` | `7000` | Time `generate_review` spends on build steps per call |
| `AFTERBUILD_CLASSIFY_BATCH` | `10` | Chats classified per model call |

Netlify sets `NETLIFY_DB_URL`, `URL` and the AI Gateway variables itself.

## What's coming next

**Available now:** the MCP server is the plug-in point. Any AI app or agent that speaks MCP (Claude Code, Claude Desktop, Cursor and others) can connect with an API key, log the work it does, and read your stats and review back.

**On the roadmap (not built yet):**

- **More sources through MCP:** pull work in from the other apps indie hackers and founders use, through those apps' own MCP servers, starting with Notion (docs and plans), Linear (issues opened and closed) and Slack (decisions made in threads). Each becomes a new source next to the chat exports and GitHub, feeding the same events table, so every card picks it up without changes.

**Honest limits today:** Afterbuild reads ChatGPT and Claude exports, GitHub and MCP-logged agent tasks only. The sample indie hacker's data is made up.
