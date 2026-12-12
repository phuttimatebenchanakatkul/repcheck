-- Per-account ceilings on the tables the app writes directly.
--
-- The website capped what one account could store: a synced key at 2 MiB
-- (MAX_SYNC_VALUE_BYTES), a workout day at 200 entries (/api/workout/log-day),
-- and saved items at 500 (PER_USER_LIMITS). The native app writes its logs
-- straight into these tables with its own token, so none of those checks run
-- any more. Without a ceiling, one account (or a bug in a sync loop) can fill
-- its tables without bound, and every list read pays for it.
--
-- The rules, enforced here so no client can skip them:
--   * a per-day ceiling where the website had one (200 food or workout entries a
--     day), and per-parent ceilings that stop one row collecting endless children
--     (50 sets per exercise, 100 splits per race);
--   * a per-account total on every table, far above any real use (a person
--     logging 25 meals a day for five years stays under 50,000), as a backstop;
--   * 64 KiB per row, written out as JSON. The largest single entry in the dev
--     database is about 1.6 KB.
--
-- WHO is limited: only the app's role, `authenticated`. The Edge Function and
-- Flask connect as the owner and the importer as `postgres`; they keep their own
-- rules (the 3-a-day chat budget, the newest-20 analysis prune) and must be able
-- to import an old account whatever its size. An account imported above a
-- ceiling keeps everything it has; it just cannot add more until it is under.
--
-- HOW a refusal looks: SQLSTATE P0001 with hint `row_limit`. PostgREST answers
-- that with HTTP 400, which the app's outbox treats as final (mobile/src/store/
-- outbox.ts `classify`): saying it again will not change the answer. A 429 or a
-- 5xx would make it retry the same refused write over and over.
--
-- Edits are never refused for the count: an upsert that only changes an existing
-- row adds nothing, and an UPDATE is checked only for a group (a day, an
-- exercise, a race) that it makes bigger. That keeps an account imported above
-- a ceiling able to edit what it has. Moving rows onto a full day IS refused.
-- The 64 KiB check applies to every row the app writes, new or edited.
--
-- Concurrency: two writes from the same account can both count the table before
-- either commits and both slip in under the ceiling. So the check takes a lock
-- per (table, account) first, held to the end of the transaction; the second
-- writer waits, then counts with a fresh snapshot that includes the first.

create function public.enforce_row_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    -- tg_argv: [0] the per-account total, [1] a column that groups rows ('' for
    -- none), [2] the ceiling per group, [3] what one group is, for the message.
    total_cap  integer := tg_argv[0]::integer;
    group_col  text    := nullif(tg_argv[1], '');
    group_cap  integer := nullif(tg_argv[2], '')::integer;
    group_noun text    := tg_argv[3];
    max_row_bytes constant integer := 65536;
    owner uuid;
    over_owner uuid;
begin
    -- Only the app's own writes are limited (see above). This is an invoker
    -- function, so current_user is whoever made the change.
    if current_user <> 'authenticated' then
        return null;
    end if;

    -- `new_rows` is this statement's transition table: the rows it inserted, or
    -- the new versions of the rows it updated. An upsert that only updated
    -- leaves the INSERT one empty.
    if not exists (select 1 from new_rows) then
        return null;
    end if;

    if exists (select 1 from new_rows r where octet_length(to_jsonb(r)::text) > max_row_bytes) then
        raise exception 'This entry is too large to save (the limit is 64 KB).'
            using errcode = 'P0001', hint = 'row_limit', detail = tg_table_name;
    end if;

    -- RLS lets the app touch only its own rows, so this is one account; the
    -- loop (in a fixed order, so two writers cannot deadlock) is for safety.
    for owner in select distinct r.user_id from new_rows r order by 1 loop
        perform pg_advisory_xact_lock(hashtextextended('row_limits:' || tg_table_name || ':' || owner::text, 0));
    end loop;

    if tg_op = 'INSERT' then
        execute format(
            'select t.user_id from public.%I t'
            ' where t.user_id in (select distinct r.user_id from new_rows r)'
            ' group by t.user_id having count(*) > $1 limit 1',
            tg_table_name)
        into over_owner using total_cap;
        if over_owner is not null then
            raise exception 'You''ve reached the maximum of % saved items here. Delete some to add more.',
                to_char(total_cap, 'FM999,999,999')
                using errcode = 'P0001', hint = 'row_limit', detail = tg_table_name;
        end if;
    end if;

    if group_col is not null then
        -- The groups to check: on INSERT every group the rows went into; on
        -- UPDATE only a group holding more rows after the statement than before
        -- it (rows moved in). Comparing counts needs no knowledge of the key.
        execute format(
            'with grown as ('
            '  select n.user_id, n.%2$I from'
            '    (select r.user_id, r.%2$I, count(*) as c from new_rows r group by 1, 2) n'
            '  where n.c > %3$s'
            ')'
            ' select t.user_id from public.%1$I t'
            ' join grown g on g.user_id = t.user_id and g.%2$I = t.%2$I'
            ' group by t.user_id, t.%2$I having count(*) > $1 limit 1',
            tg_table_name, group_col,
            case when tg_op = 'UPDATE'
                 then format('coalesce((select count(*) from old_rows o where o.user_id = n.user_id and o.%1$I = n.%1$I), 0)', group_col)
                 else '0' end)
        into over_owner using group_cap;
        if over_owner is not null then
            raise exception 'You''ve reached the maximum of % entries %.', group_cap, group_noun
                using errcode = 'P0001', hint = 'row_limit', detail = tg_table_name;
        end if;
    end if;

    return null;
end $$;

-- Triggers do not check EXECUTE when they fire, so nobody needs to call this.
revoke execute on function public.enforce_row_limits() from public, anon, authenticated;

-- One trigger per event: a trigger with a transition table may have only one.
do $$
declare
    spec text[];
begin
    foreach spec slice 1 in array array[
        --  table                     total     group column        per group  group
        array['nutrition_entries',     '50000',  'log_date',          '200',     'for one day'],
        array['workout_entries',       '50000',  'log_date',          '200',     'for one day'],
        array['workout_sets',          '250000', 'entry_id',          '50',      'for one exercise'],
        array['hyrox_race_splits',     '50000',  'race_id',           '100',     'for one race'],
        array['hyrox_races',           '500',    '',                  '',        ''],
        array['nutrition_favorites',   '500',    '',                  '',        ''],
        array['exercise_favorites',    '500',    '',                  '',        ''],
        array['weight_entries',        '20000',  '',                  '',        ''],
        array['day_status_overrides',  '20000',  '',                  '',        ''],
        array['activity_days',         '50000',  '',                  '',        ''],
        array['analyze_log_entries',   '20000',  '',                  '',        ''],
        array['coach_messages',        '20000',  '',                  '',        ''],
        array['workout_chat_messages', '20000',  '',                  '',        ''],
        array['analyze_chat_messages', '20000',  '',                  '',        ''],
        -- One row per account already (the key is user_id): only the size applies.
        array['user_settings',         '1',      '',                  '',        ''],
        array['nutrition_goals',       '1',      '',                  '',        ''],
        array['coaching_profiles',     '1',      '',                  '',        ''],
        array['split_plans',           '1',      '',                  '',        '']
    ] loop
        execute format(
            'create trigger %I after insert on public.%I referencing new table as new_rows'
            ' for each statement execute function public.enforce_row_limits(%L, %L, %L, %L)',
            spec[1] || '_row_limits_insert', spec[1], spec[2], spec[3], spec[4], spec[5]);
        execute format(
            'create trigger %I after update on public.%I referencing old table as old_rows new table as new_rows'
            ' for each statement execute function public.enforce_row_limits(%L, %L, %L, %L)',
            spec[1] || '_row_limits_update', spec[1], spec[2], spec[3], spec[4], spec[5]);
    end loop;
end $$;
