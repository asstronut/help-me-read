# MCP server: vocab practice and review across books

**Status: draft, waiting for approval.** Nothing here is built.

An MCP server lets Claude read saved data from this app during a chat. Two uses, nothing else:

1. **Vocab practice.** "Quiz me on 10 random words from last month, using their original sentences."
2. **Review across books.** "Summarise what I highlighted this month and what I kept asking about."

It is read-only and for the one user in `ALLOWED_EMAIL`.

**Out of scope:** reading book text, saving anything from Claude, quiz scores or spaced repetition (the Anki export covers that), other MCP clients than Claude, and a "connected apps" screen in Settings.

## How it fits together

```
Claude ──(1) sign-in──▶ Supabase Auth ──▶ /oauth/consent in this app ──▶ Allow
Claude ──(2) tool call + token──▶ /api/mcp on Vercel ──▶ Supabase, as the signed-in user
```

| Decision | Choice | Why |
| --- | --- | --- |
| Where it runs | A Next.js route, `src/app/api/mcp/route.ts` | Shares types and code with `src/lib`, and deploys and tests with the app. A Supabase Edge Function runs on Deno and would be a second codebase. |
| MCP library | `@modelcontextprotocol/server` (v2) | The official SDK. It answers one request at a time, with no session to store. |
| Sign-in | [Supabase's OAuth 2.1 server](https://supabase.com/docs/guides/auth/oauth-server/getting-started) | Uses the existing account. It is in **beta**, the largest outside risk here. |
| Token check | `supabase.auth.getUser(token)`, then `isAllowedEmail` | The same check as `requireUser()`, with a header in place of cookies. |
| Client registration | One client registered by hand for Claude, with [its callback URL](https://claude.com/docs/connectors/building/authentication). Dynamic registration stays **off** | With it on, any program can register itself with the project. |

## The tools

All are marked read-only (`readOnlyHint`). Dates are ISO date-times with an offset, so "this month" means the reader's month, not UTC's.

| Tool | Inputs | Returns |
| --- | --- | --- |
| `list_books` | none | id, title, author, and how many highlights and Vocab entries each has |
| `list_vocab` | `book_id?`, `since?`, `until?`, `query?`, `order` (newest, oldest, random), `limit`, `offset` | term, meaning, sentence, book, date saved |
| `list_highlights` | `book_id?`, `since?`, `until?`, `kind?` (note, thread), `limit`, `offset` | quote, note, colour, book, page or chapter label, date; for a Thread also its id and Action |
| `get_threads` | `thread_ids` (at most 10) | quote, Action, and every question and complete answer |

- **`limit` is 50 by default, 200 at most**, and each list returns the total count. The Data API silently cuts results at 1,000 rows (see `0005_month_spend.sql`), so a tool must say when there is more.
- **`random` matters for quizzes.** Without it Claude would always get the newest words.
- The current `listHighlights` and `listVocab` don't fit: the first needs a single Book, the second loads every row and filters in JavaScript. The new queries go in `src/lib/mcp/`; the existing ones stay as they are.

## Security

**1. Read-only must be enforced by the database, not only by the tools.** Supabase [says](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows) OAuth tokens have the same access as a normal session, and custom scopes don't exist yet. With today's policies (`for all to authenticated`), Claude's token could edit or delete everything by calling Supabase directly. Its tokens carry a `client_id` claim that normal sessions lack, so a migration adds **restrictive** policies on it:

| Data | A token with `client_id` may |
| --- | --- |
| `books`, `highlights`, `threads`, `messages`, `vocab_entries`, `segments` | read only |
| `settings`, `usage_events`, `reading_positions`, `bookmarks` | nothing |
| Book files in Storage | nothing |

`segments` holds the book text. It stays readable only because a highlight's page or chapter label lives there; no tool returns the text.

**2. The migration goes live before OAuth is switched on.** The reverse order leaves a window with full write access.

**3. The consent page** can't be shown in a frame, and `/login` only returns to `/oauth/consent`, never to an arbitrary URL.

**4. Saved text is untrusted.** A book could contain text written to steer an AI. These tools can't change anything here, but Claude may have other connectors in the same chat, such as email. Keep its approval prompts on for those.

**To switch it off:** delete the client, or turn off the OAuth server, in the Supabase dashboard.

## Build order

Each phase is one pull request, except phase 0.

### Phase 0: Spike on the local stack (throwaway, no PR)

Answer these first. A bad answer to 1 or 2 changes the plan.

1. Does the whole sign-in work with a hand-registered client: authorize, consent, token, refresh?
2. Can an OAuth token change the account itself (email or password) through the Auth API? Database policies don't cover that. If it can, stop and rethink sign-in.
3. Do approve and deny work from the server, and from the test port? The local `site_url` is port 3000, the tests use 3100.
4. Does Claude find the sign-in details at `/api/mcp/oauth-protected-resource`? If it insists on `/.well-known/…`, `src/proxy.ts` must stop redirecting that path to `/login`. This needs a public URL, so it may have to wait for phase 3.

Already checked: the live project publishes an ES256 signing key, which Supabase recommends for OAuth.

### Phase 1: Read-only rule in the database

- `0007_oauth_read_only.sql` with the policies above.
- API tests with a real OAuth token: every write on every table is refused, the hidden tables return nothing, Storage is refused, and a normal session still works.

No visible change. Safe to ship alone.

### Phase 2: Consent page (storyboard first)

`AGENTS.md` requires an approved storyboard on the canvas before this code. Frames: signed in, signed out (login, then back), Allow, Deny, expired link, already allowed, and at least one in Dark.

- `/oauth/consent`: who is asking, what it can read, that it can't change anything, **Allow** and **Deny**.
- `/login` returns to the consent page after sign-in.
- E2e tests on the desktop and phone projects.

### Phase 3: The server and its tools

- The route, the sign-in details route, and the four tools.
- API tests: no token gives 401 with the `WWW-Authenticate` header; another email gives 403; filters, limits, totals and random order; more than 1,000 rows; unknown ids; an incomplete answer is left out.
- `docs/deploy.md`: push the migration, turn on the OAuth server, register the client, add the connector in Claude.
- Manual check with the real Claude app, on laptop and phone: both uses at the top of this page, and still connected the next day (the token refreshes).

## After a month

If it was used less than weekly, delete the client and remove the code. Otherwise, the likely next step is saving a word from Claude to Vocab. That needs its own plan, because it breaks the read-only rule.

## Questions for approval

1. **Claude's answers stay in Claude.** They don't become Threads here. Is that fine?
2. **Threads are included** in the review, so Claude sees your questions and the answers. Is that wanted?
3. **No disconnect button in the app** for now; you'd use the Supabase dashboard. Is that enough?
