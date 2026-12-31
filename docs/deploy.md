# Deploying help-me-read

One Supabase project (database, auth, file storage) and one Vercel project. The app is single-user: sign-ups are off and only `ALLOWED_EMAIL` can sign in. Both services have free plans that are enough.

## 1. Create the Supabase project

1. In the [Supabase dashboard](https://supabase.com/dashboard), create a project. Note the database password and the project ref (the `abcd1234` in `https://abcd1234.supabase.co`).
2. From **Project Settings > API**, copy the project URL and the `anon` public key. The app does not use the `service_role` key; do not put it in Vercel.

## 2. Push the schema

From the repo root:

```bash
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push --remote
```

`db push` applies every file in `supabase/migrations/` that the database does not have yet, in order. The first, `0001_init.sql`, creates the tables, row-level security, and the private `books` Storage bucket with its policy (each user can only touch files under their own user id). The later ones add tables and columns the app reads.

Vercel deploys each push to `master`, but it does not touch the database. When a change adds a migration, run `npx supabase db push --remote` again before or as it deploys, or the app will query columns that are not there.

Storage limits on the free plan: 50 MB per file and 1 GB in total. The app refuses uploads over 50 MB.

## 3. Turn off sign-ups and create the user

1. **Authentication > Sign In / Providers** (older dashboards: **Authentication > Providers**): turn **Allow new users to sign up** off. Keep the **Email** provider enabled. Turning the Email provider itself off would disable email logins, not just sign-ups. This matches the local `supabase/config.toml`, where `[auth] enable_signup = false` and `[auth.email] enabled = true`.
2. **Authentication > Users > Add user > Create new user**: enter the email you will put in `ALLOWED_EMAIL` and a password, and tick **Auto Confirm User**. The login page accepts this email and password.

3. Check these settings. They matter once a program such as Claude can sign in through Supabase's OAuth server: its token can only read the library, but it could change the account itself, and then sign in as you with full access. `tests/api/oauth-read-only.test.ts` checks the local stack; nothing checks production, so do it by hand.

   | Setting | Must be |
   | --- | --- |
   | Require current password when changing password | on |
   | Secure email change (confirm on both addresses) | on |
   | Phone sign-in, passkeys, manual linking of accounts | off |

   Leave **Authentication > OAuth Server** off until [step 9](#9-connect-claude-optional). Never turn it on before `0008_oauth_read_only.sql` is pushed.

## 4. Create the Vercel project

1. In Vercel, **Add New > Project** and import the GitHub repository. The framework preset is Next.js; leave the build settings at their defaults.
2. Before the first deploy, add these **Environment Variables** (Production), using the names in `.env.example`:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | the Supabase project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the `anon` key |
   | `ALLOWED_EMAIL` | the email of the one user |
   | `GOOGLE_GENERATIVE_AI_API_KEY` | optional: Gemini models |
   | `ANTHROPIC_API_KEY` | optional: Claude models |
   | `OPENAI_API_KEY` | optional: GPT models |
   | `OPENROUTER_API_KEY` | optional: Llama, Mistral and DeepSeek models |

   Set at least one provider key; a model is offered only if its provider's key is set. Only the Supabase URL and anon key are public; every other value is a server secret. `SUPABASE_SERVICE_ROLE_KEY` in `.env.example` is for the local tests only.

3. **Do not set `AI_MOCK` or `NEXT_PUBLIC_E2E` in production.** A production build ignores both, but they belong to local tests only:
   - `AI_MOCK=1` swaps the real models for a fake one, honours the `x-test-now` and `x-test-fail-after` test headers (which bypass the spend cap's clock), and turns on `GET /api/test/last-prompt`, which returns the last prompt.
   - `NEXT_PUBLIC_E2E=1` turns on a test-only page under `/__test` and exposes a debug global in the reader.
4. Deploy. Note the production domain, for example `https://help-me-read.vercel.app`.

## 5. Point Supabase Auth at the Vercel domain

**Authentication > URL Configuration**:

- **Site URL**: `https://<your-domain>`

If you later add a custom domain, update the Site URL.

## 6. Check the deployment

- Opening the production URL while signed out redirects to `/login`.
- Signing in with the user from step 3 opens the library.
- `GET https://<your-domain>/api/test/last-prompt` returns 404. A production build always answers 404 here; anything else means the deployment is not a production build.

## 7. Try the real models

With provider keys in `.env.local` (not production), run the smoke script. It runs Define on "bank" in "She sat on the bank of the river." and Explain on a three-sentence passage for every model whose key is set, and prints the latency, cost and answer of each call, then the total cost. It makes paid calls, a fraction of a cent per model.

```bash
npx tsx scripts/smoke-models.ts
```

A model's `tested` flag in `src/lib/ai/models.ts` should be `true` only if its Define answer follows `**term** (pos) /IPA/` and gives the in-context meaning (the river bank, not the bank you deposit money in).

## 8. Manual check on phone and laptop

Upload a real PDF and EPUB. Try Define, Explain, a follow-up question, and Re-ask with another provider; save a word with Vocab; reopen a thread on the other device; confirm the reading position resumes there and that the spend shown in Settings went up.

## 9. Connect Claude (optional)

Lets Claude read the library, for vocab practice and for reviewing highlights and threads. It can't change anything. Keep this order: with the OAuth server on before the migration, Claude's token could edit and delete everything.

1. **Check the account settings** in the table in [step 3](#3-turn-off-sign-ups-and-create-the-user). The safety of the next steps depends on them.
2. **Check the migration is in.** `npx supabase migration list --remote` must show `0008` in the remote column. If it doesn't, run `npx supabase db push --remote`.
3. **Check the server is deployed.** `curl -i https://<your-domain>/api/mcp` must answer 401 with a `www-authenticate` header that has `https://<your-domain>/api/mcp/oauth-protected-resource` in it. Opening that address must show JSON whose `resource` is `https://<your-domain>/api/mcp`.
4. **Turn on sign-in.** In the Supabase dashboard, **Authentication > OAuth Server**: enable it, set the **Authorization Path** to `/oauth/consent`, and leave **dynamic registration off**. The Site URL from step 5 must be the production domain, because Supabase joins the two.
5. **Register Claude.** **Authentication > OAuth Apps > Add a new client**: name `Claude`, type **Public**, and one redirect URI, exactly:

   ```
   https://claude.ai/api/mcp/auth_callback
   ```

   Copy the client ID. A public client has no secret.
6. **Add the connector.** On [claude.ai/customize/connectors](https://claude.ai/customize/connectors), **Add > Add custom connector**, with the URL `https://<your-domain>/api/mcp` (no slash at the end). Choose OAuth, then **Your own OAuth client**, paste the client ID and leave the secret empty. Then **Connect**, sign in, and press **Allow**. These settings can't be edited later: remove the connector and add it again. On a Team or Enterprise plan an owner adds it in the organization settings instead.
7. **Try it** on laptop and phone:
   - "Quiz me on 10 random words from last month, using their original sentences."
   - "Summarise what I highlighted this month and what I kept asking about."
   - Ask again the next day. It should still work without signing in: the token lasts an hour and Claude renews it.

If Claude can't connect, look at the Auth logs in Supabase for the sign-in, and at the Vercel logs of `/api/mcp` for the rest.

Saved text comes from books, and a book could contain text written to steer an AI. Keep Claude's approval prompts on for connectors that can send or change things, such as email.

### To disconnect Claude

- **Delete the client** in **Authentication > OAuth Apps**. Claude can't renew its token, but the last one keeps reading until it expires, up to an hour later. Turning the OAuth server off instead was not tested.
- **To cut it off from `/api/mcp` at once**, also run this in the Supabase **SQL Editor**. It ends every program's session, not the app's own:

  ```sql
  delete from auth.sessions where oauth_client_id is not null;
  ```

  Supabase's own data address still accepts the token until it expires, for reading only.
