-- Reading history: one row each time a reading position is saved. reading_positions keeps only the
-- latest place in a book, so without this nothing can tell how much was read on a day. The rows are
-- raw: what counts as pages, words or minutes read is worked out when they are read back.
-- Append-only for the app: the owner may add and read rows, not change or delete them.
-- Deleting a book keeps its history (book_id becomes null), as it keeps the book's vocab.
create table public.reading_events (
  id bigint generated always as identity primary key,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  book_id uuid references public.books (id) on delete set null,
  location jsonb not null,
  progress real check (progress >= 0 and progress <= 1),
  chapter_label text check (char_length(chapter_label) between 1 and 200),
  created_at timestamptz not null default now()
);
create index reading_events_owner_created_idx on public.reading_events (owner_id, created_at);
create index reading_events_book_id_idx on public.reading_events (book_id);

alter table public.reading_events enable row level security;

create policy reading_events_owner_select on public.reading_events for select to authenticated
  using (owner_id = auth.uid());
create policy reading_events_owner_insert on public.reading_events for insert to authenticated
  with check (owner_id = auth.uid());

revoke all on public.reading_events from anon, authenticated;
grant select, insert on public.reading_events to authenticated;
