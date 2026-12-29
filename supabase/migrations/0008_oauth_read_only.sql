-- What a program signed in through Supabase's OAuth server (Claude, over MCP) may do: read the
-- reader's library data and nothing else. Its token is otherwise as strong as the reader's own
-- session, and it can call the Data API directly, so the limit has to be here and not only in the
-- MCP tools. OAuth tokens carry a client_id claim; the app's own sessions do not.
-- Restrictive policies are added to the owner policies, so the reader's own access is unchanged.
-- A new table needs one of these two rules as well; tests/api/oauth-read-only.test.ts checks.

-- Read only.
do $$
declare
  t text;
begin
  foreach t in array array[
    'books', 'segments', 'highlights', 'threads', 'messages', 'vocab_entries', 'reading_events'
  ] loop
    execute format(
      'create policy %I on public.%I as restrictive for insert to authenticated
         with check ((select auth.jwt() ->> ''client_id'') is null)',
      t || '_oauth_no_insert', t
    );
    execute format(
      'create policy %I on public.%I as restrictive for update to authenticated
         using ((select auth.jwt() ->> ''client_id'') is null)',
      t || '_oauth_no_update', t
    );
    execute format(
      'create policy %I on public.%I as restrictive for delete to authenticated
         using ((select auth.jwt() ->> ''client_id'') is null)',
      t || '_oauth_no_delete', t
    );
  end loop;
end $$;

-- No access at all.
do $$
declare
  t text;
begin
  foreach t in array array['settings', 'usage_events', 'reading_positions', 'bookmarks'] loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated
         using ((select auth.jwt() ->> ''client_id'') is null)',
      t || '_oauth_none', t
    );
  end loop;
end $$;

create policy books_objects_oauth_none on storage.objects as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'client_id') is null);
