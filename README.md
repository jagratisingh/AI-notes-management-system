# AI Notes Management System

A notes application with a REST API, AI-generated summaries, and semantic search
over note content. Built with Laravel and PostgreSQL, with a React frontend that
consumes the same public API.

- **Backend** — Laravel 13 (PHP 8.3)
- **Database** — PostgreSQL 18
- **Frontend** — React 19 + Inertia + Tailwind CSS 4 (TypeScript)
- **AI** — Google Gemini via Google AI Studio (free tier)

---

## Contents

1. [Features](#features)
2. [Setup](#setup)
3. [API documentation](#api-documentation)
4. [Database schema](#database-schema)
5. [Architecture](#architecture)
6. [How semantic search works](#how-semantic-search-works)
7. [Security](#security)
8. [AI usage](#ai-usage)
9. [Known gaps](#known-gaps)

---

## Features

| Feature | Endpoint / entry point |
| --- | --- |
| Notes CRUD with validation and pagination | `/api/notes` |
| AI summary of a note | `POST /api/notes/{id}/summary` |
| Semantic search over notes | `GET /api/notes/search?q=` |
| Web UI (list, read, create, edit, delete, summarize, search) | `/` |
| Backfill embeddings | `php artisan notes:embed` |

---

## Setup

### Requirements

- PHP 8.3+ with the `pdo_pgsql` extension
- PostgreSQL 14+ (developed against 18)
- Node.js 20+
- Composer
- A Gemini API key — free from [Google AI Studio](https://aistudio.google.com/apikey)

### Install

```bash
git clone <repository-url>
cd AI-notes-management-system

composer install
npm install

cp .env.example .env
php artisan key:generate
```

### Configure

Create the database, then set the connection and your API key in `.env`:

```dotenv
DB_CONNECTION=pgsql
DB_HOST=127.0.0.1
DB_PORT=5432
DB_DATABASE=ai_notes_db
DB_USERNAME=postgres
DB_PASSWORD=your-password

# Paste your Google AI Studio key here. Nothing else is required.
GEMINI_API_KEY=
```

Run the migrations and (optionally) seed demo notes:

```bash
php artisan migrate
php artisan db:seed --class=NoteSeeder   # 12 notes across varied topics
```

Seeding embeds each note as it is created, so it makes one API call per note.

### Run

Two processes, in separate terminals:

```bash
php artisan serve     # http://127.0.0.1:8000
npm run dev           # Vite dev server with hot reload
```

For a production-style build, run `npm run build` instead of `npm run dev`;
Laravel then serves the compiled assets from `public/build`.

### Optional configuration

Everything below has a working default — set them only if you need to.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model used for summaries |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` | Model used for embeddings |
| `GEMINI_SEARCH_THRESHOLD` | `0.6` | Minimum similarity for a search result |
| `GEMINI_TIMEOUT` | `12` | Per-request timeout, seconds |
| `GEMINI_BUDGET` | `20` | Total time one summary request may spend |
| `GEMINI_CA_BUNDLE` | *(unset)* | Path to `cacert.pem`, if your PHP has no CA bundle |

**Windows note:** if HTTPS calls fail with a certificate error, your PHP build
has no CA bundle. Point `GEMINI_CA_BUNDLE` at the `cacert.pem` shipped in your
PHP directory, using forward slashes (backslashes are parsed as escape
sequences in `.env` and will stop the app booting):

```dotenv
GEMINI_CA_BUNDLE=C:/php-8.3/extras/ssl/cacert.pem
```

### Quality checks

```bash
composer lint          # Pint (code style)
composer types:check   # PHPStan at level 7
npm run check          # Frontend lint + formatting
npm run types:check    # TypeScript
```

---

## API documentation

All endpoints live under `/api` and return JSON. Successful responses share one
envelope:

```json
{ "success": true, "message": "...", "data": {} }
```

Errors use the same shape with `"success": false`.

### List notes

```http
GET /api/notes?page=1&limit=10
```

| Parameter | Type | Default | Notes |
| --- | --- | --- | --- |
| `page` | integer | 1 | |
| `limit` | integer | 10 | 1–100 |

```json
{
  "success": true,
  "message": "Notes retrieved successfully",
  "data": [
    {
      "id": 1,
      "title": "Sprint planning outcomes",
      "content": "The team committed to shipping the notes API by Friday...",
      "created_at": "2026-11-16T07:21:04.000000Z",
      "updated_at": "2026-11-16T07:21:04.000000Z"
    }
  ],
  "pagination": {
    "current_page": 1,
    "last_page": 2,
    "per_page": 10,
    "total": 15
  }
}
```

### Get a note

```http
GET /api/notes/{id}
```

`200` with the note, or `404` if it does not exist.

### Create a note

```http
POST /api/notes
Content-Type: application/json

{ "title": "Sprint planning", "content": "We agreed to ship on Friday." }
```

| Field | Rules |
| --- | --- |
| `title` | required, string, max 255 |
| `content` | required, string |

Returns `201` with the created note. The note is embedded for search as part of
this request.

### Update a note

```http
PUT /api/notes/{id}
Content-Type: application/json

{ "title": "Sprint planning (revised)" }
```

Both fields are optional but must be valid if present. Returns `200` with the
updated note. Changing the title or content re-generates its embedding.

### Delete a note

```http
DELETE /api/notes/{id}
```

Returns `200`.

### Semantic search

```http
GET /api/notes/search?q=how%20do%20I%20run%20this%20locally&limit=10&page=1
```

| Parameter | Type | Rules |
| --- | --- | --- |
| `q` | string | required, 2–500 characters |
| `limit` | integer | 1–100, default 10 |
| `page` | integer | min 1, default 1 |

```json
{
  "success": true,
  "message": "Search completed successfully",
  "query": "how do I run this locally",
  "strategy": "semantic",
  "data": [
    {
      "id": 2,
      "title": "Local environment setup",
      "content": "Copy .env.example to .env, then run composer install...",
      "created_at": "2026-11-16T07:21:04.000000Z",
      "updated_at": "2026-11-16T07:21:04.000000Z",
      "score": 0.7070
    }
  ],
  "pagination": { "current_page": 1, "last_page": 1, "per_page": 10, "total": 4 }
}
```

`score` is cosine similarity in `0..1`. `strategy` is `semantic` normally, or
`keyword` when embeddings are unavailable (see
[How semantic search works](#how-semantic-search-works)).

### Summarize a note

```http
POST /api/notes/{id}/summary
```

```json
{
  "success": true,
  "message": "AI summary generated successfully",
  "data": {
    "note_id": 2,
    "title": "Local environment setup",
    "summary": "**Summary:**\n\nCopy the example environment file, install..."
  }
}
```

Returns `502` if no model could produce a summary within the time budget.

### Status codes

| Code | Meaning |
| --- | --- |
| `200` | Success |
| `201` | Note created |
| `404` | Note not found |
| `422` | Validation failed — `errors` maps each field to its messages |
| `429` | Rate limit exceeded — see `Retry-After` |
| `502` | The AI service could not produce a result |

---

## Database schema

A single `notes` table. The embedding columns were added by a second migration.

| Column | Type | Null | Description |
| --- | --- | --- | --- |
| `id` | `bigint` | no | Primary key |
| `title` | `varchar(255)` | no | |
| `content` | `text` | no | |
| `embedding` | `json` | yes | 768 floats, unit length |
| `embedding_model` | `varchar` | yes | Model that produced the vector |
| `embedded_at` | `timestamp` | yes | When it was generated |
| `created_at` | `timestamp` | yes | |
| `updated_at` | `timestamp` | yes | |

`embedding` and `embedding_model` are hidden from JSON output — they are
retrieval machinery, not part of a note's public representation.

**Why `json` and not `vector`?** pgvector is not available on the target
PostgreSQL instance, so vectors are stored as JSON and compared in PHP. See
[How semantic search works](#how-semantic-search-works) for the trade-off.

---

## Architecture

```
app/
├── Http/Controllers/Api/
│   └── NoteController.php       HTTP concerns: validation, status codes, JSON
├── Services/
│   ├── GeminiService.php        Text generation (summaries)
│   ├── EmbeddingService.php     Text → vector
│   └── NoteSearchService.php    Ranking, pagination, keyword fallback
├── Observers/
│   └── NoteObserver.php         Keeps embeddings in step with note text
├── Console/Commands/
│   └── EmbedNotes.php           Backfill: php artisan notes:embed
└── Models/Note.php

resources/js/
├── lib/api.ts                   Typed client for the REST API
└── pages/notes.tsx              The UI
```

The controller does no AI work itself. It validates input, delegates to a
service, and turns the result — or a `RuntimeException` — into a response.
Services own all provider details and throw domain exceptions rather than
leaking HTTP status codes or provider messages upward.

The frontend talks to the same public API over `fetch` rather than receiving
server-rendered props, so the API is exercised exactly as an external client
would use it.

### Resilience

Free-tier Gemini models are frequently overloaded or retired, which drove most
of the design in `GeminiService`:

- The configured model is tried first; on a 404, 503 or timeout it falls through
  to other text models the API key can list.
- Models that fail are remembered — 10 minutes for a busy one, 24 hours for a
  retired one — so later requests skip them instead of waiting again.
- The model that worked is cached for 30 minutes and tried first.
- The whole attempt chain shares one wall-clock budget (`GEMINI_BUDGET`,
  default 20s), well inside PHP's `max_execution_time`.
- Non-text models (image, speech, transcription) are excluded from fallback
  candidates, since they cannot return a summary.

---

## How semantic search works

1. **On write** — `NoteObserver` sends the note's title and content to the
   Gemini embedding API and stores the resulting 768-dimension vector. This runs
   on create and on any update that changes the text.
2. **On search** — the query is embedded, then compared against every stored
   vector. Results above `GEMINI_SEARCH_THRESHOLD` are returned, highest first.

Queries and documents are embedded with **different task types**
(`RETRIEVAL_QUERY` and `RETRIEVAL_DOCUMENT`). This is what lets a question match
the passage that answers it, rather than matching similar wording — searching
*"how do I get the project running"* returns *"Local environment setup"* despite
the two sharing no keywords.

Vectors are normalized to unit length when stored, so cosine similarity is a
plain dot product at query time. The API returns normalized vectors at its full
3072 dimensions but **not** at the reduced 768 used here, so normalization is
done in `EmbeddingService`.

Observed similarity scores, for calibrating the threshold:

| Relationship | Typical score |
| --- | --- |
| Query matches the note | 0.65 – 0.75 |
| Unrelated text | ~0.50 |

### Trade-offs and limits

- **Ranking happens in PHP**, because pgvector is unavailable. Every embedded
  note's vector is loaded (ids and vectors only — not the bodies) and scored per
  search. This is fine for hundreds or low thousands of notes; beyond that it
  wants pgvector with an HNSW index, which would make the query itself do the
  ranking. The storage format is already compatible with that migration.
- **Embedding is synchronous**, adding roughly 800ms to note creation. There is
  no queue worker in this project, so a queued job would never run. A failure is
  logged and swallowed — the AI being unavailable can never block saving a note
  — and `php artisan notes:embed` backfills anything missed.
- **Keyword fallback** engages only when semantic search *cannot* run: nothing
  is embedded yet, or the embedding service is unreachable. A semantic search
  that simply finds nothing relevant returns an empty result with
  `"strategy": "semantic"`, which is a correct answer rather than a failure.

---

## Security

| Concern | How it is handled |
| --- | --- |
| SQL injection | All database access goes through Eloquent and the query builder; search terms are bound parameters, never interpolated into SQL. No raw SQL in application code. |
| Input validation | Every endpoint validates before touching the database. Invalid input returns `422` with per-field messages. |
| Rate limiting | `60/min` per client on all API routes; `20/min` on the AI-backed endpoints (`search`, `summary`), since each call costs an upstream request. Keyed by authenticated user when present, otherwise client IP. |
| Error disclosure | Provider errors are logged server-side; clients receive short, stable messages. Throttle and not-found responses are rendered in the standard envelope rather than Laravel's default shape, which would otherwise expose the exception class. |
| Secrets | The API key lives only in `.env`, which is git-ignored. `.env.example` ships with the key blank. |
| Mass assignment | `Note::$fillable` allows only `title` and `content`; embedding columns cannot be set through the API. |

Rate limits are defined in `AppServiceProvider::configureRateLimiting()`.

---

## AI usage

### Where AI is used at runtime

| Purpose | Model | Notes |
| --- | --- | --- |
| Note summaries | `gemini-3.5-flash-lite` | With fallback across other available models |
| Embeddings | `gemini-embedding-001` | 768 dimensions, normalized |

### AI tools used to build the project

The project was developed with **Claude Code** (Anthropic) as an AI pair
programmer, used for the backend services, the frontend, and this README.

Representative prompts, in the order the work happened:

1. *"Replace the OpenAI integration so I can paste a Gemini API key in `.env`
   and it just works."*
2. *"This is the project spec — am I following it properly? Also build a
   frontend. Minimal, simple, mature, not too flashy."*
3. *"Let's build semantic search now. What's the use case — just searching, or
   also RAG?"*
4. *"Do the README and rate limiting."*

### How the generated code was validated

AI-written code was not trusted on inspection alone. Every change was checked
with the project's own tooling and against the live API:

- **Static analysis** — PHPStan at level 7 (`composer types:check`) and
  TypeScript with `tsc --noEmit`, both passing with zero errors. This caught
  real defects rather than style issues: a `preg_replace` that can return
  `null`, and a model property typed from the raw column rather than its cast,
  which would have made a runtime check dead code.
- **Code style** — Laravel Pint for PHP, the project's lint and formatter for
  the frontend. The frontend linter caught an unsound spread of `HeadersInit`,
  which is not always a plain object.
- **Behavioural tests against faked HTTP** — the summary service was exercised
  across seven paths (success, model-not-found with fallback, timeout, empty
  response, blocked content, invalid key, non-model 404) using Laravel's HTTP
  fake, asserting both the outcome and the request actually sent.
- **Live API verification** — every endpoint was called against the running
  application with a real API key, including a search-quality check using
  queries that share no vocabulary with the notes they should match.
- **Empirical verification of claims** — rate limiting was confirmed by sending
  requests until a `429` was returned at exactly the expected request number,
  with its `Retry-After` header, rather than by assuming the middleware was
  wired correctly.

Several defects found this way were in AI-written code and fixed before it
landed. The most significant: the summary endpoint's model-fallback chain could
exceed PHP's 30-second `max_execution_time` and return a fatal error instead of
a handled response — which is why the time budget described in
[Architecture](#architecture) exists.

---

## Known gaps

Honest status of what is not done:

- **No automated test suite.** The repository contains only Laravel's example
  tests, and they currently error because `pdo_sqlite` is not installed in the
  development environment. Verification was done through static analysis and
  live API checks, described above. Feature tests for the controllers and unit
  tests for the similarity arithmetic are the obvious next step.
- **No Docker setup**, no Swagger/OpenAPI document, and no Redis — all listed as
  bonus items in the specification.
- **No authentication.** The API is unauthenticated, so rate limits fall back to
  client IP. The limiter is already written to key by user when one exists.
- **Embedding runs inline rather than queued**, as described above.
