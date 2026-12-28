-- =====================================================================
-- Indizes für alle Fremdschlüssel (in beiden Apps gleich)
-- Ohne Index durchsucht Postgres bei Abfragen über die Verknüpfung (z. B. „meine Ligen“ über managers.user_id)
-- und beim Löschen des verknüpften Datensatzes (z. B. prune_athletes) die ganze Tabelle. Läuft nach allen Tabellen,
-- legt nur fehlende an und erfasst so auch neue Tabellen; Test: tests/sql/25_indizes.sql.
-- =====================================================================
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass tbl, c.conname,
           string_agg(quote_ident(a.attname), ', ' order by x.n) cols
      from pg_constraint c
      cross join lateral unnest(c.conkey) with ordinality x(attnum, n)
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = x.attnum
     where c.contype = 'f' and c.connamespace = 'public'::regnamespace
       -- schon abgedeckt: ein Index, der mit genau diesen Spalten beginnt
       and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
                         and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey
                         and c.conkey @> (i.indkey::int2[])[0:cardinality(c.conkey) - 1])
     group by c.oid, c.conrelid, c.conname
  loop
    execute format('create index if not exists %I on %s (%s)', left(r.conname || '_idx', 63), r.tbl, r.cols);
  end loop;
end $$;
