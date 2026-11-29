-- Migrazione Calendario dell'Avvento Appiccolina (1 - 25 Dicembre 2026)

create table if not exists public.advent_days (
  day_number integer primary key check (day_number between 1 and 25),
  unlock_date date not null,
  content_type text not null check (
    content_type in ('quote', 'photo', 'memory', 'coupon', 'audio', 'question', 'clue', 'special')
  ),
  secondary_type text null check (
    secondary_type in ('quote', 'clue') or secondary_type is null
  ),
  title text not null,
  body_text text not null default '',
  secondary_text text null,
  media_url text null,
  coupon_title text null,
  coupon_description text null,
  linked_coupon_id text null,
  is_opened boolean not null default false,
  opened_at timestamptz null,
  user_answer text null,
  answered_at timestamptz null,
  updated_at timestamptz not null default now()
);

alter table public.advent_days enable row level security;

revoke all on table public.advent_days from anon, authenticated;
grant select, insert, update, delete on table public.advent_days to service_role;

-- Lettura sicura dal client: maschera i contenuti futuri rispetto all'orario del server (Europe/Rome)
create or replace function public.get_advent_calendar()
returns table (
  day_number integer,
  unlock_date date,
  content_type text,
  secondary_type text,
  title text,
  body_text text,
  secondary_text text,
  media_url text,
  coupon_title text,
  coupon_description text,
  linked_coupon_id text,
  is_opened boolean,
  opened_at timestamptz,
  user_answer text,
  answered_at timestamptz,
  is_unlocked boolean,
  server_today date
)
language sql
security definer
set search_path = public
as $$
  with ctx as (
    select (now() AT TIME ZONE 'Europe/Rome')::date as today
  )
  select
    d.day_number,
    d.unlock_date,
    d.content_type,
    d.secondary_type,
    case when d.unlock_date <= ctx.today then d.title else ('Giorno ' || d.day_number) end as title,
    case when d.unlock_date <= ctx.today then d.body_text else null end as body_text,
    case when d.unlock_date <= ctx.today then d.secondary_text else null end as secondary_text,
    case when d.unlock_date <= ctx.today then d.media_url else null end as media_url,
    case when d.unlock_date <= ctx.today then d.coupon_title else null end as coupon_title,
    case when d.unlock_date <= ctx.today then d.coupon_description else null end as coupon_description,
    d.linked_coupon_id,
    d.is_opened,
    d.opened_at,
    case when d.unlock_date <= ctx.today then d.user_answer else null end as user_answer,
    d.answered_at,
    (d.unlock_date <= ctx.today) as is_unlocked,
    ctx.today as server_today
  from public.advent_days d
  cross join ctx
  order by d.day_number asc;
$$;

-- Apertura casella con verifica della data reale del server e creazione automatica del Coupon in app_data
create or replace function public.open_advent_day(p_day_number integer)
returns public.advent_days
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() AT TIME ZONE 'Europe/Rome')::date;
  v_row public.advent_days%rowtype;
  v_coupon_id text;
  v_items jsonb;
  v_new_coupon jsonb;
begin
  if p_day_number is null or p_day_number < 1 or p_day_number > 25 then
    raise exception 'Giorno non valido: %', p_day_number;
  end if;

  select * into v_row
  from public.advent_days
  where day_number = p_day_number
  for update;

  if not found then
    raise exception 'Casella % non trovata.', p_day_number;
  end if;

  if v_row.unlock_date > v_today then
    raise exception 'Non sbirciare! Questa casella si apre il %.', to_char(v_row.unlock_date, 'DD/MM/YYYY');
  end if;

  if not v_row.is_opened then
    update public.advent_days
    set is_opened = true,
        opened_at = coalesce(opened_at, now())
    where day_number = p_day_number
    returning * into v_row;
  end if;

  if v_row.content_type = 'coupon' then
    v_coupon_id := coalesce(v_row.linked_coupon_id, 'advent-day-' || p_day_number);

    insert into public.app_data (id, payload)
    values ('coupons', jsonb_build_object('items', '[]'::jsonb))
    on conflict (id) do nothing;

    select coalesce(payload->'items', '[]'::jsonb)
    into v_items
    from public.app_data
    where id = 'coupons'
    for update;

    if not exists (
      select 1
      from jsonb_array_elements(v_items) elem
      where elem->>'id' = v_coupon_id
    ) then
      v_new_coupon := jsonb_build_object(
        'id', v_coupon_id,
        'creator', 'Angelo',
        'title', coalesce(nullif(v_row.coupon_title, ''), v_row.title),
        'desc', coalesce(nullif(v_row.coupon_description, ''), v_row.body_text, ''),
        'startDate', null,
        'endDate', null,
        'isRedeemed', false,
        'isInfinite', false
      );

      update public.app_data
      set payload = jsonb_set(
        coalesce(payload, '{}'::jsonb),
        '{items}',
        v_items || jsonb_build_array(v_new_coupon),
        true
      )
      where id = 'coupons';
    end if;

    if v_row.linked_coupon_id is null then
      update public.advent_days
      set linked_coupon_id = v_coupon_id
      where day_number = p_day_number
      returning * into v_row;
    end if;
  end if;

  return v_row;
end;
$$;

-- Salvataggio risposta per le caselle di tipo question
create or replace function public.save_advent_answer(p_day_number integer, p_answer text)
returns public.advent_days
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() AT TIME ZONE 'Europe/Rome')::date;
  v_row public.advent_days%rowtype;
  v_clean text := trim(coalesce(p_answer, ''));
begin
  if v_clean = '' then
    raise exception 'Scrivi prima una risposta!';
  end if;

  select * into v_row
  from public.advent_days
  where day_number = p_day_number
  for update;

  if not found then
    raise exception 'Casella % non trovata.', p_day_number;
  end if;

  if v_row.unlock_date > v_today then
    raise exception 'Questa casella non è ancora disponibile.';
  end if;

  if not v_row.is_opened then
    raise exception 'Apri prima la casella per rispondere.';
  end if;

  if v_row.content_type <> 'question' then
    raise exception 'Questa casella non prevede una risposta testuale.';
  end if;

  update public.advent_days
  set user_answer = v_clean,
      answered_at = now()
  where day_number = p_day_number
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.get_advent_calendar() from public;
grant execute on function public.get_advent_calendar() to anon, authenticated, service_role;

revoke all on function public.open_advent_day(integer) from public;
grant execute on function public.open_advent_day(integer) to anon, authenticated, service_role;

revoke all on function public.save_advent_answer(integer, text) from public;
grant execute on function public.save_advent_answer(integer, text) to anon, authenticated, service_role;

-- Bucket Storage pubblico per foto e note vocali dell'Avvento
insert into storage.buckets (id, name, public)
values ('advent-assets', 'advent-assets', true)
on conflict (id) do update set public = true;

drop policy if exists "Public read advent-assets" on storage.objects;
create policy "Public read advent-assets"
  on storage.objects for select
  to public
  using (bucket_id = 'advent-assets');
