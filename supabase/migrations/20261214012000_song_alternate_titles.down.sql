-- Schema-only rollback: keep indexed aliases until a title edit refreshes them.
begin;

drop trigger if exists trg_songs_search_titles on public.songs;

create or replace function public.songs_search_titles_refresh()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  new.search_titles := public.songs_compute_search_titles(new.title);
  new.search_text := array_to_string(new.search_titles, E'\n');
  return new;
end;
$$;

create trigger trg_songs_search_titles
  before insert or update of title on public.songs
  for each row execute function public.songs_search_titles_refresh();

alter table public.songs drop column if exists alternate_titles;

commit;
