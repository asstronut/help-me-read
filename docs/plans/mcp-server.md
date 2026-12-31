# Claude on your reading data: an MCP server

**Status:** step 1 and all of step 2 are built. Next: turn it on in production and try it with the real Claude app ([the deploy guide](../deploy.md#9-connect-claude-optional)), then step 3 once there are about two weeks of history. Sign-in stays OAuth (see [the spike result](#spike-result)).

Three uses, nothing else:

1. **Vocab practice.** "Quiz me on 10 random words from last month, using their original sentences."
2. **Review across books.** "Summarise what I highlighted this month and what I kept asking about."
3. **Reading analysis.** "How many pages and words did I read this week?"

## The order

| Step | What | Size | When |
| --- | --- | --- | --- |
| 1 | [Record reading history](#step-1-record-reading-history) | One small PR | First: past reading can't be recovered |
| 2 | [The MCP server](#step-2-the-mcp-server), for uses 1 and 2 | A spike, then three PRs | Straight after step 1 |
| 3 | [Reading stats](#step-3-reading-stats), for use 3 | One PR | After step 2, once there are about two weeks of history |

**Out of scope:** reading or searching book text from Claude, saving anything from Claude, quiz scores or spaced repetition (the Anki export covers that), a stats screen in the app, and a "connected apps" screen in Settings.

## Step 1: Record reading history

Today the app keeps only the latest place: `reading_positions` has one row per Book, overwritten on each save. No tool can report on reading that was never recorded.

- **A table, `reading_events`:** book, location, progress, chapter label, time. The signed-in user can add and read rows, not change or delete them.
- **One extra insert** in `PUT /api/books/[bookId]/position`. If it fails, it is logged and the Reading position is still saved.
- **Size is not a concern.** `position-saver.ts` saves at most once every 2 seconds, and only on opening a Book or when the place or chapter changes.
- **Deleting a Book keeps its history** (`on delete set null`, as Vocab entries do). Its pages and times remain; its words can't be counted any more, because the text is gone.
- **Store only raw events.** What counts as "read" is decided in step 3, and can change without losing data.
- API tests: two saves give two events, another user sees none, an event can't be edited or deleted, and deleting a Book keeps its events. Add "Reading history" to `GLOSSARY.md`.

No visible change, so no storyboard.

## Step 2: The MCP server

Read-only, for the one user in `ALLOWED_EMAIL`, and for Claude only.

### How it fits together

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

### The tools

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

### Security

**1. Read-only must be enforced by the database, not only by the tools.** Supabase [says](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows) OAuth tokens have the same access as a normal session, and custom scopes don't exist yet. With today's policies (`for all to authenticated`), Claude's token could edit or delete everything by calling Supabase directly. Its tokens carry a `client_id` claim that normal sessions lack, so a migration adds **restrictive** policies on it:

| Data | A token with `client_id` may |
| --- | --- |
| `books`, `highlights`, `threads`, `messages`, `vocab_entries`, `segments`, `reading_events` | read only |
| `settings`, `usage_events`, `reading_positions`, `bookmarks` | nothing |
| Book files in Storage | nothing |

`segments` holds the book text. It stays readable for page and chapter labels and for counting words; no tool returns the text.

**2. The migration goes live before OAuth is switched on.** The reverse order leaves a window with full write access.

**3. The consent page** can't be shown in a frame, and `/login` only returns to `/oauth/consent`, never to an arbitrary URL.

**4. Saved text is untrusted.** A book could contain text written to steer an AI. These tools can't change anything here, but Claude may have other connectors in the same chat, such as email. Keep its approval prompts on for those.

**To switch it off:** delete the client in the Supabase dashboard. Its token can't be renewed after that, but it can still read until it expires, up to an hour later. [The deploy guide](../deploy.md#to-disconnect-claude) has a way to end it at once.

### Build order

Each phase is one pull request, except phase 0.

#### Phase 0: Spike on the local stack (throwaway, no PR)

Answer these first. A bad answer to 1 or 2 stops step 2. The fallback is [Supabase's own MCP server](https://supabase.com/docs/guides/ai-tools/mcp#configuration-options), read-only and limited to this project: nothing to build, but Claude sees the whole database and writes its own SQL.

1. Does the whole sign-in work with a hand-registered client: authorize, consent, token, refresh?
2. Can an OAuth token change the account itself (email or password) through the Auth API? Database policies don't cover that. If it can, stop and rethink sign-in.
3. Do approve and deny work from the server, and from the test port? The local `site_url` is port 3000, the tests use 3100.
4. Does Claude find the sign-in details at `/api/mcp/oauth-protected-resource`? If it insists on `/.well-known/…`, `src/proxy.ts` must stop redirecting that path to `/login`. This needs a public URL, so it may have to wait for phase 3.

Already checked: the live project publishes an ES256 signing key, which Supabase recommends for OAuth.

##### Spike result

Run on the local stack with Supabase Auth v2.197.0.

| Question | Answer |
| --- | --- |
| 1. Whole sign-in with a hand-registered client | Works, refresh included. A program trying to register itself is refused. |
| 2. Can the token change the account? | **Yes.** It changed the password, and the new password signed in. That gives a normal session, which the read-only policies don't limit. |
| 3. Approve from the server | Works. The test port was not tried in a browser. |
| 4. Does Claude find the sign-in details | Not tried: it needs a public URL. [Claude's docs](https://claude.com/docs/connectors/building/authentication) say it follows the address in the 401 answer, wherever that is, so `/.well-known/…` is not needed and `src/proxy.ts` stays as it is. |

Also seen: after access is revoked (which is not the same as deleting the client), `getUser` refuses the token at once, but the Data API still accepts it until it expires (up to an hour).

**Decision: A.** The two ways on were:

- **A. Keep OAuth and turn on "Require current password when changing password".** Tested: the token could then not change the password, and an email change stayed pending. It could still set a phone number on the account at once, so phone sign-in must stay off. Safety depends on these settings staying as [the deploy guide](../deploy.md#3-turn-off-sign-ups-and-create-the-user) lists them; an API test checks them on the local stack, but nothing checks production.
- **B. A secret key in place of OAuth.** Claude's custom connectors can [send a fixed key in a header](https://claude.com/docs/connectors/custom/remote-mcp). The key opens only `/api/mcp`; the server reads the data through a second, read-only Supabase user, so Claude never holds a token for the owner's account. No OAuth server and no consent page. The costs: a long-lived key to keep safe, and a second user's password in Vercel. Not tested yet.

#### Phase 1: Read-only rule in the database

- A migration with the policies above, and the account settings in `supabase/config.toml`.
- API tests with a real OAuth token: every write on every table is refused, the hidden tables return nothing, Storage is refused, the account can't be taken over, and a normal session still works. A table added later fails the tests until it has a rule.

No visible change. Safe to ship alone.

#### Phase 2: Consent page (storyboard first)

Built from the approved storyboard on the canvas, "Connect Claude: allow or deny". Disconnecting stays in the Supabase dashboard; a button in Settings would need its own storyboard.

- `/oauth/consent`: who is asking, what it can read, that it can't change anything, **Allow** and **Deny**.
- `/login` returns to the consent page after sign-in.
- A link lasts 10 minutes (Supabase's default). After that, or once answered, the page says it no longer works.
- E2e tests on the desktop and phone projects.

#### Phase 3: The server and its tools

- The route, the sign-in details route, and the four tools.
- API tests: no token gives 401 with the `WWW-Authenticate` header; another email gives 403; filters, limits, totals and random order; more than 1,000 rows; unknown ids; an incomplete answer is left out.
- `docs/deploy.md`: check the account settings, push the migration, turn on the OAuth server, register the client, add the connector in Claude.
- Manual check with the real Claude app, on laptop and phone: uses 1 and 2 at the top of this page, and still connected the next day (the token refreshes).

## Step 3: Reading stats

A database function, `reading_stats(since, until, time zone)`, gives one row per day and Book: minutes, pages, words. A fifth tool, `get_reading_stats` (`since`, `until`, `time_zone`), returns them and marks EPUB words as estimates.

Starting rules, to check against real history:

| Number | Rule | Limit |
| --- | --- | --- |
| Minutes | Add the gaps between saves in the same Book; ignore gaps over 5 minutes | Time on the last page of a sitting isn't counted, and a slow page can look like a break |
| Pages (PDF) | Count small forward steps only, so a jump to page 300 isn't 299 pages read | Pages turned within the same 2 seconds can merge into one step |
| Words (PDF) | The words of those pages, from `segments` | None for scanned pages |
| Words (EPUB) | The Book's words × the small forward change in progress | An estimate: an EPUB has no fixed pages, and progress isn't measured in words |

The function runs as the caller, so row-level security applies. Test it with made-up events for each rule: a break, a jump, a time zone's midnight, two Books in turn, and a deleted Book.

## After a month

If it was used less than weekly, delete the client and remove the code. Otherwise, the likely next step is saving a word from Claude to Vocab. That needs its own plan, because it breaks the read-only rule.

## Questions for approval

1. **Deleting a Book keeps its reading history.** Is that wanted, or should the history go with the Book?
2. **Claude's answers stay in Claude.** They don't become Threads here. Is that fine?
3. **Threads are included** in the review, so Claude sees your questions and the answers. Is that wanted?
4. **No disconnect button in the app** (step 2); you'd use the Supabase dashboard. Is that enough?
