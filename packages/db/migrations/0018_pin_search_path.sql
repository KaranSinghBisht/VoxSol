-- Every routine in voxsol keeps the session's temporary schema last. With
-- search_path = '' PostgreSQL still looks in pg_temp first for type and
-- table names, so a session could create a type named like a built-in one
-- (a domain called uuid, with a check that calls its own function) and a
-- security definer function would run that check with the owner's rights.
-- pg_catalog first and pg_temp last closes it. test/search-path.test.ts
-- holds every routine, present and future, to this line.
do $$
declare
  routine pg_catalog.regprocedure;
begin
  for routine in
    select p.oid::pg_catalog.regprocedure
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'voxsol' and p.prokind in ('f', 'p')
  loop
    execute pg_catalog.format('alter routine %s set search_path = pg_catalog, pg_temp', routine);
  end loop;
end
$$;
