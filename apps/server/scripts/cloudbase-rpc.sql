-- 在新建的 CloudBase 环境里执行一次（控制台 → 云数据库 PostgreSQL → SQL 编辑器）。
-- 共享版 PostgreSQL 没有 TCP 直连，服务端经 HTTPS 网关调用这个函数执行 SQL（DB_DRIVER=cloudbase-rpc）。
-- 安全边界：只授权给 service_role（服务端的 CLOUDBASE_API_KEY），PUBLIC / anon / authenticated 一律撤销。
-- 一次调用在数据库里是一个事务；p_sql 可以是用分号隔开的多条语句（迁移用）。

create or replace function public.ab_rpc_query(p_sql text, p_has_rows boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb := '[]'::jsonb;
  v_rec record;
  v_count bigint := 0;
  v_clean text := rtrim(btrim(p_sql), ';');
begin
  if p_has_rows then
    for v_rec in execute v_clean loop
      v_rows := v_rows || jsonb_build_array(to_jsonb(v_rec));
      v_count := v_count + 1;
    end loop;
  else
    execute v_clean;
    get diagnostics v_count = row_count;
  end if;
  return jsonb_build_object('rows', v_rows, 'rowCount', v_count);
end;
$$;

revoke all on function public.ab_rpc_query(text, boolean) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.ab_rpc_query(text, boolean) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.ab_rpc_query(text, boolean) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ab_rpc_query(text, boolean) to service_role';
  end if;
end $$;

notify pgrst, 'reload schema';
