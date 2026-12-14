begin;

alter table public.songs add column if not exists alternate_titles text[] not null default '{}';

-- Recover aliases entered directly into the existing search index.
update public.songs as s
set alternate_titles = array(
  select alias from unnest(s.search_titles) as aliases(alias)
  except select unnest(public.songs_compute_search_titles(s.title))
  order by 1
)
where cardinality(s.alternate_titles) = 0
  and not s.search_titles <@ public.songs_compute_search_titles(s.title);

create or replace function public.songs_search_titles_refresh()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.search_titles := array(
    select unnest(public.songs_compute_search_titles(new.title))
    union
    select unnest(public.songs_compute_search_titles(alias))
    from unnest(new.alternate_titles) as aliases(alias)
    order by 1
  );
  new.search_text := array_to_string(new.search_titles, E'\n');
  return new;
end;
$$;

drop trigger if exists trg_songs_search_titles on public.songs;
create trigger trg_songs_search_titles
  before insert or update of title, alternate_titles on public.songs
  for each row execute function public.songs_search_titles_refresh();

commit;
