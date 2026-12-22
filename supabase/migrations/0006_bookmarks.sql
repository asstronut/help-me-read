-- The reader's bookmark: the place they marked as "read up to here". One per book (book_id is the
-- key), so setting it again moves it, and removing it deletes the row. It is separate from
-- reading_positions, which follows every page turn. `location` has the same shape as there;
-- progress and chapter_label are the same numbers and labels books keeps for the auto-saved place.
create table public.bookmarks (
  book_id uuid primary key references public.books (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  location jsonb not null,
  progress real not null check (progress >= 0 and progress <= 1),
  chapter_label text check (char_length(chapter_label) between 1 and 200),
  updated_at timestamptz not null default now()
);

alter table public.bookmarks enable row level security;

create policy bookmarks_owner on public.bookmarks for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- Explicit, so the table is reachable even where new tables are not exposed to the API by default.
grant select, insert, update, delete on public.bookmarks to authenticated;
