// Use the existing SQL protocol so installed drivers can browse the PostgreSQL catalog too.
export const POSTGRES_SCHEMA_QUERY = `
SELECT pg_catalog.current_database() AS database_name,
       n.nspname AS table_schema,
       r.relname AS table_name,
       CASE r.relkind
         WHEN 'r' THEN 'TABLE'
         WHEN 'p' THEN 'PARTITIONED TABLE'
         WHEN 'v' THEN 'VIEW'
         WHEN 'm' THEN 'MATERIALIZED VIEW'
         WHEN 'f' THEN 'FOREIGN TABLE'
       END AS table_type
FROM (VALUES (1)) AS connection(ready)
LEFT JOIN pg_catalog.pg_namespace n ON
  n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname !~ '^pg_(toast|temp)'
  AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
LEFT JOIN pg_catalog.pg_class r ON
  r.relnamespace = n.oid
  AND r.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND (
    pg_catalog.has_table_privilege(r.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    OR pg_catalog.has_any_column_privilege(r.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
  )
ORDER BY n.nspname, r.relname`
