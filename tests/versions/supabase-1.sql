-- Everything the CRM keeps in a Supabase project. It can run as often as you like and touches nothing outside the schema "crm",
-- except for one private Storage bucket. The tables themselves are made by crm.sync_upgrade from the list the CRM sends.
-- Every update and delete needs a "where": Supabase refuses one without it when it comes in through the Data API.

do $$ begin
  if to_regnamespace('crm') is not null and to_regclass('crm._meta') is null
    and (exists (select 1 from pg_class where relnamespace = to_regnamespace('crm')) or exists (select 1 from pg_proc where pronamespace = to_regnamespace('crm'))) then
    raise exception 'crm_taken';
  end if;
end $$;

create schema if not exists crm;
comment on schema crm is 'Kept in step by the CRM. You can look at and change rows here, and they show up in the CRM within seconds. Times are milliseconds since 1970.';
revoke all on schema crm from public, anon, authenticated;
grant usage on schema crm to service_role;

create sequence if not exists crm._rev;
create table if not exists crm._meta (one boolean primary key default true check (one), version int not null default 0, epoch uuid not null default gen_random_uuid(), created_at timestamptz not null default now());
create table if not exists crm._tables (name text primary key, ord int not null, pk text[] not null, parents jsonb not null, uniques jsonb not null, quiet boolean not null);
create table if not exists crm._deleted (tbl text not null, pk text not null, _rev bigint not null, _at bigint not null, _by text not null, primary key (pk, tbl));
create index if not exists _deleted_rev on crm._deleted (_rev);
create table if not exists crm._devices (id text primary key, name text not null, reach jsonb, push_no bigint not null default 0, joined_at timestamptz not null default now(), seen_at timestamptz not null default now());
create table if not exists crm._holder (one boolean primary key default true check (one), device text, beat_at timestamptz, wanted_by text);
comment on table crm._deleted is 'What was deleted, so that every computer hears about it. Holds only the id.';
comment on table crm._holder is 'The one computer that sends, checks for mail and runs the automations.';
insert into crm._meta default values on conflict do nothing;
insert into crm._holder default values on conflict do nothing;

create or replace function crm._now() returns bigint language sql volatile set search_path = '' as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;
create or replace function crm._key(r jsonb, cols text[]) returns text language sql immutable set search_path = '' as $$
  select case when cardinality(cols) = 1 then max(r ->> c) else jsonb_agg(r ->> c order by i)::text end from unnest(cols) with ordinality u(c, i)
$$;
-- The same key, as an expression over the columns of a table.
create or replace function crm._key_of(a text, cols text[]) returns text language sql immutable set search_path = '' as $$
  select case when cardinality(cols) = 1 then format('%s.%I', a, max(c)) else format('jsonb_build_array(%s)::text', string_agg(format('%s.%I', a, c), ', ' order by i)) end from unnest(cols) with ordinality u(c, i)
$$;
create or replace function crm._same(a text, b text, cols text[]) returns text language sql immutable set search_path = '' as $$
  select string_agg(format('%s.%I = %s.%I', a, c, b, c), ' and ') from unnest(cols) c
$$;

-- One writer at a time. Numbers are given out inside this lock, so nobody ever reads number 12 while number 11 is still being saved.
create or replace function crm._line_up() returns trigger language plpgsql set search_path = '' as $$ begin perform pg_advisory_xact_lock(74610001); return null; end $$;

-- Every write gets the next number, also ones made by hand. Changes the CRM did not send are marked, so every computer picks them up.
create or replace function crm._stamp() returns trigger language plpgsql set search_path = '' as $$
declare device text := nullif(current_setting('crm.device', true), '');
begin
  new._rev := nextval('crm._rev');
  if device is null or pg_trigger_depth() > 1 then
    -- What a delete does to other rows counts from the moment of that delete.
    new._at := coalesce(nullif(current_setting('crm.at', true), '')::bigint, crm._now());
    new._by := case when device is null then 'supabase' else 'server' end;
    if tg_op = 'INSERT' then delete from crm._deleted where tbl = tg_table_name and pk = crm._key(to_jsonb(new), tg_argv); end if;
  end if;
  return new;
end $$;
create or replace function crm._gone() returns trigger language plpgsql set search_path = '' as $$
declare device text := nullif(current_setting('crm.device', true), '');
begin
  insert into crm._deleted (tbl, pk, _rev, _at, _by)
    values (tg_table_name, crm._key(to_jsonb(old), tg_argv), nextval('crm._rev'), coalesce(nullif(current_setting('crm.at', true), '')::bigint, crm._now()), case when device is null then 'supabase' when pg_trigger_depth() > 1 then 'server' else device end)
    on conflict (pk, tbl) do update set _rev = excluded._rev, _at = excluded._at, _by = excluded._by;
  return null;
end $$;
create or replace function crm._emptied() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_setting('crm.reset', true) = 'on' then return null; end if;
  execute format('insert into crm._deleted (tbl, pk, _rev, _at, _by) select %L, %s, nextval(''crm._rev''), crm._now(), ''supabase'' from crm.%I t on conflict (pk, tbl) do update set _rev = excluded._rev, _at = excluded._at, _by = excluded._by', tg_table_name, crm._key_of('t', tg_argv), tg_table_name);
  return null;
end $$;

-- Makes what is missing from the list of tables the CRM sends, and never takes anything away. Later versions of the CRM call it by themselves.
create or replace function crm.sync_upgrade(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t jsonb; c jsonb; f jsonb; u jsonb; tab text; pk text[]; def text; ty text; made jsonb := '[]'; fresh boolean; pos bigint; k text; args text;
begin
  perform pg_advisory_xact_lock(74610001);
  for t, pos in select * from jsonb_array_elements(p -> 'tables') with ordinality loop
    tab := t ->> 'name';
    pk := array(select jsonb_array_elements_text(t -> 'pk'));
    if tab !~ '^[a-z][a-z0-9_]{0,50}$' then raise exception 'bad table name'; end if;
    fresh := to_regclass(format('crm.%I', tab)) is null;
    if fresh then
      execute format('create table crm.%I (_rev bigint not null, _at bigint not null, _by text not null)', tab);
      made := made || to_jsonb(tab);
    end if;
    for c in select * from jsonb_array_elements(t -> 'columns') loop
      if exists (select 1 from pg_attribute where attrelid = format('crm.%I', tab)::regclass and attname = c ->> 'name' and not attisdropped) then continue; end if;
      if c ->> 'name' !~ '^[a-z][a-z0-9_]{0,50}$' then raise exception 'bad column name'; end if;
      ty := case c ->> 'type' when 'text' then 'text' when 'int' then 'bigint' when 'real' then 'double precision' when 'bool' then 'boolean' when 'json' then 'jsonb' end;
      if ty is null then raise exception 'bad column type'; end if;
      def := case when c ->> 'auto' = 'uuid' then 'gen_random_uuid()::text' when c ->> 'auto' = 'now' then 'crm._now()' when c ? 'default' then format('%L::%s', case when ty = 'jsonb' then (c -> 'default')::text else c ->> 'default' end, ty) end;
      execute format('alter table crm.%I add column %I %s%s%s', tab, c ->> 'name', ty, coalesce(' default ' || def, ''), case when (c ->> 'notNull')::boolean and (fresh or def is not null) then ' not null' else '' end);
      if (c ->> 'ms')::boolean then execute format('comment on column crm.%I.%I is %L', tab, c ->> 'name', 'Time in milliseconds since 1970. For a date: to_timestamp(' || (c ->> 'name') || ' / 1000)'); end if;
      if not fresh then made := made || to_jsonb(tab || '.' || (c ->> 'name')); end if;
    end loop;
    if fresh then
      execute format('alter table crm.%I add primary key (%s)', tab, (select string_agg(quote_ident(x), ', ') from unnest(pk) x));
      execute format('create index %I on crm.%I (_rev, _by)', tab || '_rev', tab);
    end if;
    for u in select * from jsonb_array_elements(t -> 'uniques') loop
      k := left(tab || '_' || (select string_agg(x, '_') from jsonb_array_elements_text(u) x), 55) || '_once';
      if not exists (select 1 from pg_constraint where conrelid = format('crm.%I', tab)::regclass and conname = k) then
        execute format('alter table crm.%I add constraint %I unique (%s) deferrable initially deferred', tab, k, (select string_agg(quote_ident(x), ', ') from jsonb_array_elements_text(u) x));
      end if;
    end loop;
    for f in select * from jsonb_array_elements(t -> 'parents') loop
      k := left(tab || '_' || (f ->> 'col'), 55) || '_of';
      if not exists (select 1 from pg_constraint where conrelid = format('crm.%I', tab)::regclass and conname = k) then
        execute format('alter table crm.%I add constraint %I foreign key (%I) references crm.%I (%I) on delete %s not valid', tab, k, f ->> 'col', f ->> 'table', f ->> 'key', case f ->> 'gone' when 'set null' then 'set null' else 'cascade' end);
        execute format('create index if not exists %I on crm.%I (%I)', k, tab, f ->> 'col');
      end if;
    end loop;
    args := (select string_agg(quote_literal(x), ', ') from unnest(pk) x);
    execute format('create or replace trigger _1_line_up before insert or update or delete or truncate on crm.%I for each statement execute function crm._line_up()', tab);
    execute format('create or replace trigger _2_stamp before insert or update on crm.%I for each row execute function crm._stamp(%s)', tab, args);
    execute format('create or replace trigger _3_gone after delete on crm.%I for each row execute function crm._gone(%s)', tab, args);
    execute format('create or replace trigger _4_emptied before truncate on crm.%I for each statement execute function crm._emptied(%s)', tab, args);
    insert into crm._tables values (tab, pos, pk, t -> 'parents', t -> 'uniques', coalesce((t ->> 'quiet')::boolean, false))
      -- An older version of the CRM may come by after a newer one. It does not take back what it has not heard of.
      on conflict (name) do update set ord = excluded.ord, quiet = excluded.quiet,
        parents = case when jsonb_array_length(excluded.parents) >= jsonb_array_length(crm._tables.parents) then excluded.parents else crm._tables.parents end,
        uniques = case when jsonb_array_length(excluded.uniques) >= jsonb_array_length(crm._tables.uniques) then excluded.uniques else crm._tables.uniques end;
  end loop;
  -- A copy of a database can come without its counter. Then the next number has to be higher than any that is taken.
  for tab in select name from crm._tables loop
    execute format('select max(_rev) from crm.%I', tab) into pos;
    if pos > (select last_value from crm._rev) then perform setval('crm._rev', pos); end if;
  end loop;
  -- Nobody but the CRM's own key gets in, on every table there is now.
  for tab in select relname from pg_class where relnamespace = 'crm'::regnamespace and relkind = 'r' loop
    execute format('alter table crm.%I enable row level security', tab);
  end loop;
  revoke all on all tables in schema crm from public, anon, authenticated;
  revoke all on all sequences in schema crm from public, anon, authenticated;
  grant select, insert, update, delete, truncate on all tables in schema crm to service_role;
  grant usage, select on all sequences in schema crm to service_role;
  notify pgrst, 'reload schema';
  return made;
end $$;

create or replace function crm._keep(p_table text, p_lost jsonb, p_why text) returns void language plpgsql set search_path = '' as $$
begin
  insert into crm.sync_conflicts (id, tbl, row_id, lost, why, created_at, _at, _by)
    select gen_random_uuid()::text, t.name, crm._key(r, t.pk), r - '{_rev,_at,_by}'::text[], p_why, crm._now(), crm._now(), 'server'
    from crm._tables t, jsonb_array_elements(coalesce(p_lost, '[]')) r where t.name = p_table and not t.quiet;
end $$;

-- Takes a batch of changes, all of it or nothing. "base" is the last number this computer has read, so anything newer from someone else is a conflict: the later change wins.
create or replace function crm.sync_push(p jsonb) returns jsonb language plpgsql set search_path = '' set statement_timeout = '60s' as $$
declare
  me constant text := p ->> 'device'; base constant bigint := (p ->> 'base')::bigint;
  g jsonb; u jsonb; f jsonb; tab crm._tables; found jsonb; behind jsonb := '[]'; waits jsonb := '[]'; same jsonb := '[]';
  data jsonb; batch jsonb; ucols text[]; cols text[]; list text; newlist text; oldlist text; skip text[]; lost jsonb; now_ text; gone_ text;
begin
  perform pg_advisory_xact_lock(74610001);
  if (select epoch::text from crm._meta) is distinct from p ->> 'epoch' then return jsonb_build_object('epoch', (select epoch from crm._meta)); end if;
  perform set_config('crm.device', me, true);

  -- Made in two places under the same name. Nothing is saved until the CRM has made one of them.
  for g in select * from jsonb_array_elements(p -> 'put') loop
    select * into strict tab from crm._tables where name = g ->> 't';
    for u in select * from jsonb_array_elements(tab.uniques) loop
      ucols := array(select jsonb_array_elements_text(u));
      select coalesce(jsonb_agg(r), '[]') into batch from jsonb_array_elements((p -> 'put') || (p -> 'drop')) x, jsonb_array_elements(x -> 'rows') r where x ->> 't' = tab.name;
      execute format('select jsonb_agg(jsonb_build_object(''t'', %1$L, ''pk'', %2$s, ''row'', to_jsonb(c) - ''{_rev,_at,_by}''::text[])) from jsonb_populate_recordset(null::crm.%3$I, $1) r join crm.%3$I c on %4$s
        where not (%5$s) and not exists (select 1 from jsonb_populate_recordset(null::crm.%3$I, $2) b where %6$s)',
        tab.name, crm._key_of('r', tab.pk), tab.name, crm._same('c', 'r', ucols), crm._same('c', 'r', tab.pk), crm._same('b', 'c', tab.pk)) into found using g -> 'rows', batch;
      same := same || coalesce(found, '[]');
    end loop;
  end loop;
  if same <> '[]' then return jsonb_build_object('same', same, 'now', crm._now()); end if;

  for g in select * from jsonb_array_elements(p -> 'put') loop
    select * into strict tab from crm._tables where name = g ->> 't';
    data := g -> 'rows';
    cols := array(select jsonb_object_keys(data -> 0) except select unnest('{_at}'::text[]) order by 1);
    select string_agg(quote_ident(c), ', '), string_agg(format('r.%I', c), ', '), string_agg(format('c.%I', c), ', ') into list, newlist, oldlist from unnest(cols) c;

    -- Looked up one by one through the key. Left to itself, Postgres may walk through a whole table for every record.
    now_ := format('jsonb_populate_recordset(null::crm.%1$I, $1) r cross join lateral (select * from crm.%1$I c where %2$s offset 0) c', tab.name, crm._same('c', 'r', tab.pk));
    gone_ := format('jsonb_populate_recordset(null::crm.%1$I, $1) r cross join lateral (select d.*, d.ctid tid from crm._deleted d where d.pk = %2$s and d.tbl = %3$L offset 0) d', tab.name, crm._key_of('r', tab.pk), tab.name);
    -- Changed or deleted by someone else since this computer last looked, and later than this change.
    execute format('with n as (
        select %1$s k, to_jsonb(r) j, (%2$s) is distinct from (%3$s) differs from %4$s where c._rev > $2 and c._by <> $3 and c._at > r._at
        union all select d.pk, to_jsonb(r), true from %5$s where d._rev > $2 and d._by <> $3 and d._at > r._at)
      select coalesce(array_agg(k), ''{}''), jsonb_agg(j) filter (where differs) from n', crm._key_of('r', tab.pk), oldlist, newlist, now_, gone_) into skip, lost using data, base, me;
    perform crm._keep(tab.name, lost, 'newer');
    behind := behind || (select coalesce(jsonb_agg(jsonb_build_object('t', tab.name, 'pk', k)), '[]') from unnest(skip) k);
    -- Changed by someone else too, but this one is later.
    execute format('select jsonb_agg(to_jsonb(c)) from %1$s where c._rev > $2 and c._by not in ($3, ''server'') and c._at <= r._at and (%2$s) is distinct from (%3$s)', now_, oldlist, newlist) into lost using data, base, me;
    perform crm._keep(tab.name, lost, 'newer');

    -- What it belongs to is not there: deleted by someone else, or on its way.
    for f in select * from jsonb_array_elements(tab.parents) loop
      if f ->> 'gone' = 'set null' then
        execute format('select jsonb_agg(case when exists (select 1 from crm._deleted d where d.tbl = %2$L and d.pk = r ->> %1$L) then jsonb_set(r, array[%1$L], ''null'') else r end) from jsonb_array_elements($1) r', f ->> 'col', f ->> 'table') into data using data;
      end if;
      execute format('select coalesce(array_agg(k), ''{}''), jsonb_agg(j) filter (where gone) from (select %1$s k, to_jsonb(r) j, exists (select 1 from crm._deleted d where d.tbl = %4$L and d.pk = r.%2$I) gone
        from jsonb_populate_recordset(null::crm.%3$I, $1) r where r.%2$I is not null and not (%1$s = any($2)) and not exists (select 1 from crm.%4$I x where x.%5$I = r.%2$I)) q',
        crm._key_of('r', tab.pk), f ->> 'col', tab.name, f ->> 'table', f ->> 'key') into ucols, lost using data, skip;
      perform crm._keep(tab.name, lost, 'parent');
      waits := waits || (select coalesce(jsonb_agg(jsonb_build_object('t', tab.name, 'pk', k)), '[]') from unnest(ucols) k);
      skip := skip || ucols;
    end loop;

    execute format('delete from crm._deleted where tbl = %3$L and pk = any(array(select %2$s from jsonb_populate_recordset(null::crm.%1$I, $1) r where not (%2$s = any($2))))', tab.name, crm._key_of('r', tab.pk), tab.name) using data, skip;
    execute format('insert into crm.%1$I as c (%2$s, _at, _by) select %3$s, r._at, $3 from jsonb_populate_recordset(null::crm.%1$I, $1) r where not (%4$s = any($2)) on conflict (%5$s) do update set %6$s where (%7$s) is distinct from (%8$s)',
      tab.name, list, newlist, crm._key_of('r', tab.pk), (select string_agg(quote_ident(x), ', ') from unnest(tab.pk) x),
      (select string_agg(format('%1$I = excluded.%1$I', x), ', ') from unnest(cols || '{_at,_by}') x), oldlist, (select string_agg(format('excluded.%I', x), ', ') from unnest(cols) x)) using data, skip, me;
  end loop;

  for g in select * from jsonb_array_elements(p -> 'drop') loop
    select * into strict tab from crm._tables where name = g ->> 't';
    data := g -> 'rows';
    now_ := format('jsonb_populate_recordset(null::crm.%1$I, $1) r cross join lateral (select * from crm.%1$I c where %2$s offset 0) c', tab.name, crm._same('c', 'r', tab.pk));
    gone_ := format('jsonb_populate_recordset(null::crm.%1$I, $1) r cross join lateral (select d.*, d.ctid tid from crm._deleted d where d.pk = %2$s and d.tbl = %3$L offset 0) d', tab.name, crm._key_of('r', tab.pk), tab.name);
    execute format('select coalesce(array_agg(%1$s) filter (where c._at > r._at), ''{}''), jsonb_agg(to_jsonb(c)) filter (where c._at <= r._at and c._by <> ''server'') from %2$s where c._rev > $2 and c._by <> $3', crm._key_of('r', tab.pk), now_) into skip, lost using data, base, me;
    perform crm._keep(tab.name, lost, 'newer');
    behind := behind || (select coalesce(jsonb_agg(jsonb_build_object('t', tab.name, 'pk', k)), '[]') from unnest(skip) k);
    perform set_config('crm.at', (select max((r ->> '_at')::bigint)::text from jsonb_array_elements(data) r), true);
    execute format('delete from crm.%1$I c using jsonb_populate_recordset(null::crm.%1$I, $1) r where %2$s and not (%3$s = any($2))', tab.name, crm._same('c', 'r', tab.pk), crm._key_of('r', tab.pk)) using data, skip;
    execute format('update crm._deleted o set _at = x.at from (select d.tid, r._at at from %s where d._by = $2) x where o.ctid = x.tid', gone_) using data, me;
  end loop;
  set constraints all immediate;
  update crm._devices set push_no = greatest(push_no, (p ->> 'no')::bigint), seen_at = now() where id = me;
  return jsonb_build_object('behind', behind, 'waits', waits, 'now', crm._now());
end $$;

-- Who does the work. The one that does it says so every few seconds. Another one may take over when it asks nicely, or when nothing was heard for minutes.
create or replace function crm._beat(p jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare me constant text := p ->> 'device'; say constant text := p ->> 'say'; h crm._holder; d crm._devices; mine crm._devices; quiet interval;
begin
  insert into crm._devices (id, name, reach) values (me, left(p ->> 'name', 200), p -> 'reach') on conflict (id) do update set name = excluded.name, reach = excluded.reach, seen_at = clock_timestamp() returning * into mine;
  select * into h from crm._holder for update;
  quiet := clock_timestamp() - coalesce(h.beat_at, '-infinity');
  if h.device is not null and not exists (select 1 from crm._devices where id = h.device) then h.device := null; end if;
  if say = 'give' and h.device = me then h.device := h.wanted_by; h.wanted_by := null;
  elsif say = 'take' and h.device is distinct from me then
    if h.device is null or quiet > interval '3 minutes' then h.device := me; h.wanted_by := null; else h.wanted_by := me; end if;
  elsif h.device is null and say in ('take', 'spare', 'hold') then h.device := me; h.wanted_by := null;
  -- By itself only when the other one knew there was somebody to take over. Without that it may still be working, just not reaching Supabase.
  elsif say = 'spare' and h.device <> me and quiet > interval '5 minutes' and h.beat_at > mine.joined_at then h.device := me; h.wanted_by := null;
  elsif say = 'look' and h.wanted_by = me then h.wanted_by := null;
  end if;
  if h.device = me then h.beat_at := clock_timestamp(); if h.wanted_by = me then h.wanted_by := null; end if; end if;
  if h.device is null then h.beat_at := null; end if;
  update crm._holder set device = h.device, beat_at = h.beat_at, wanted_by = h.wanted_by where one;
  select * into d from crm._devices where id = h.device;
  return jsonb_build_object('mine', coalesce(h.device = me, false), 'pushNo', mine.push_no,
    'holder', case when d.id is not null then jsonb_build_object('id', d.id, 'name', d.name, 'reach', d.reach, 'quietMs', (extract(epoch from clock_timestamp() - h.beat_at) * 1000)::bigint, 'unsure', h.beat_at < mine.joined_at) end,
    'wanted', (select jsonb_build_object('id', id, 'name', name) from crm._devices where id = h.wanted_by),
    -- One that was not seen for a month is not coming back.
    'others', (select count(*) from crm._devices where id <> me and seen_at > now() - interval '30 days'));
end $$;

-- Everything others changed after the last number this computer has read, oldest first, a page at a time.
create or replace function crm.sync_pull(p jsonb) returns jsonb language plpgsql volatile set search_path = '' set statement_timeout = '60s' as $$
declare mine constant text := p ->> 'device'; after_ constant bigint := (p ->> 'after')::bigint; most int := (p ->> 'limit')::int; room constant bigint := coalesce((p ->> 'bytes')::bigint, 4000000);
  -- After an update a computer reads everything once more, also what it wrote itself: there may be more in those records than it knew.
  me constant text := case when (p ->> 'all')::boolean then '' else mine end;
  head bigint; upto bigint; ids text; full_ text; items jsonb := '[]'; last_ bigint; n int; beat jsonb; m crm._meta;
begin
  select * into m from crm._meta;
  if m.epoch::text is distinct from p ->> 'epoch' then return jsonb_build_object('epoch', m.epoch); end if;
  beat := crm._beat(p);
  -- Waits for whoever is writing right now, so every number up to the last one is there to be read.
  perform pg_advisory_xact_lock_shared(74610001);
  select case when is_called then last_value else 0 end into head from crm._rev;
  if head > after_ then
    select string_agg(format('(select _rev r from crm.%I where _rev > $1 and _by <> $2 order by _rev limit $3)', name), ' union all ') into ids from crm._tables;
    execute format('select max(r), count(*) from (select r from (%s union all (select _rev from crm._deleted where _rev > $1 and _by <> $2 order by _rev limit $3)) a order by r limit $3) b', ids) into upto, n using after_, me, most;
    if n > 0 then
      select string_agg(format('select %L t, c._rev r, null::text gone, to_jsonb(c) - ''{_rev,_at,_by}''::text[] j from crm.%I c where c._rev > $1 and c._rev <= $2 and c._by <> $3', name, name), ' union all ') into full_ from crm._tables;
      execute format('select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(''t'', t, ''gone'', gone)) || case when j is null then ''{}''::jsonb else jsonb_build_object(''row'', j) end order by r), ''[]''), max(r), count(*) from (
          select *, sum(octet_length(j::text)) over (order by r) size, row_number() over (order by r) i from (%s union all select tbl, _rev, pk, null from crm._deleted where _rev > $1 and _rev <= $2 and _by <> $3) a) b where i = 1 or size is null or size <= $4', full_)
        into items, last_, most using after_, upto, me, room;
      -- Cut short by its size, or there may be more behind it.
      if most < n or n >= (p ->> 'limit')::int then return jsonb_build_object('rows', items, 'next', last_, 'more', true, 'beat', beat, 'now', crm._now(), 'version', m.version); end if;
    end if;
  end if;
  return jsonb_build_object('rows', items, 'next', head, 'more', false, 'beat', beat, 'now', crm._now(), 'version', m.version);
end $$;

-- What is in here, for whoever is about to connect.
create or replace function crm.sync_about() returns jsonb language plpgsql set search_path = '' as $$
declare people bigint := 0; total bigint := 0; n bigint; tab text;
begin
  for tab in select name from crm._tables loop
    execute format('select count(*) from crm.%I', tab) into n;
    total := total + n;
    if tab = 'contacts' then people := n; end if;
  end loop;
  return jsonb_build_object('epoch', (select epoch from crm._meta), 'version', (select version from crm._meta), 'people', people, 'rows', total,
    'computers', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'seenAt', (extract(epoch from seen_at) * 1000)::bigint) order by seen_at desc), '[]') from crm._devices));
end $$;
-- Empties everything of the CRM, before another computer's data takes its place. Other computers notice by the new epoch and stop.
create or replace function crm.sync_reset(p jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare list text;
begin
  perform pg_advisory_xact_lock(74610001);
  perform set_config('crm.reset', 'on', true);
  select string_agg(format('crm.%I', name), ', ') into list from crm._tables;
  if list is not null then execute 'truncate ' || list; end if;
  truncate crm._deleted, crm._devices;
  update crm._holder set device = null, beat_at = null, wanted_by = null where one;
  update crm._meta set epoch = gen_random_uuid() where one;
  return (select jsonb_build_object('epoch', epoch) from crm._meta);
end $$;
create or replace function crm.sync_leave(p jsonb) returns void language sql volatile set search_path = '' as $$
  update crm._holder set device = null, beat_at = null where device = p ->> 'device';
  delete from crm._devices where id = p ->> 'device';
$$;

revoke all on all functions in schema crm from public, anon, authenticated;
grant execute on all functions in schema crm to service_role;
revoke all on all tables in schema crm from public, anon, authenticated;
update crm._meta set version = greatest(version, 1) where one;
