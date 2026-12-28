begin;
set local search_path = public, extensions, test_support;
-- Jeder Fremdschlüssel hat einen Index, der mit seinen Spalten beginnt (19_indizes.sql)
select is((select count(*)::int from pg_constraint c
            where c.contype = 'f' and c.connamespace = 'public'::regnamespace
              and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
                                and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey
                                and c.conkey @> (i.indkey::int2[])[0:cardinality(c.conkey) - 1])),
          0, 'Alle Fremdschlüssel haben einen Index');
select * from finish();
rollback;
