-- RepCheck Pro: who has paid, and the one Pro rule the database itself must keep.
--
-- `memberships` is the server's copy of what RevenueCat says. Only the Edge Function writes it (from the webhook, or
-- when the app asks it to check again); the app has no access to it at all and asks `GET /api/membership` instead. A
-- row never grants anything by existing: a person is Pro while `pro_until` is in the future. A grant that never ends is
-- stored with a far-future date.

create table public.memberships (
    user_id    uuid primary key references public.profiles (id) on delete cascade,
    pro_until  timestamptz not null,
    product_id text,
    store      text,
    sandbox    boolean not null default false,
    will_renew boolean not null default false,
    updated_at timestamptz not null default now()
);

alter table public.memberships enable row level security;
revoke all on public.memberships from anon, authenticated;
grant all on public.memberships to service_role;

-- Whether the CALLER is Pro. Definer rights so the app's role can be asked without being able to read the table; it
-- takes no argument, so it can only ever answer about the person whose token is being used.
create function public.is_pro()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (select 1 from public.memberships where user_id = (select auth.uid()) and pro_until > now());
$$;

revoke execute on function public.is_pro() from public, anon;
grant execute on function public.is_pro() to authenticated, service_role;

-- A HYROX race is part of Pro, and the app writes races straight into the table, so the API cannot check it. Only a NEW
-- race is refused: a person whose membership ended keeps their history and can still read, edit and delete it (an upsert
-- that only updates leaves the INSERT transition table empty). The refusal is SQLSTATE P0001, which PostgREST answers
-- with a 400 that the app's outbox treats as final, like the row limits.
create function public.require_pro_for_races()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    -- Only the app's own writes: the importer and the Edge Function keep their own rules. This is an invoker function, so
    -- current_user is whoever made the change.
    if current_user = 'authenticated' and exists (select 1 from new_rows) and not public.is_pro() then
        raise exception 'HYROX races are part of RepCheck Pro.'
            using errcode = 'P0001', hint = 'pro_required', detail = tg_table_name;
    end if;
    return null;
end $$;

revoke execute on function public.require_pro_for_races() from public, anon, authenticated;

create trigger hyrox_races_require_pro after insert on public.hyrox_races
    referencing new table as new_rows
    for each statement execute function public.require_pro_for_races();
