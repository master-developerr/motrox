-- Row count of every table the backup covers. Run on the source and on the restored copy, then compare:
--   psql "$URL" -At -F ' | ' -f scripts/row-counts.sql
select format('%I.%I', schemaname, tablename) as table_name,
       (xpath('/row/c/text()',
              query_to_xml(format('select count(*) as c from %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint as row_count
from pg_tables
where schemaname in ('public', 'private')
   or (schemaname = 'auth' and tablename in ('users', 'identities'))
order by 1;
