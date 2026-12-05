-- 023_guard_profile_billing : profiles.plan / premium_until 을 사용자가 직접 못 바꾸게 막음
-- update_own_profile 정책이 컬럼을 가리지 않아 브라우저에서 스스로 프리미엄으로 바꿀 수 있었음.
-- 결제 경로는 service role 이라 영향 없음. idempotent.

create or replace function public.guard_profile_billing()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.plan is distinct from old.plan
          or new.premium_until is distinct from old.premium_until) then
    raise exception 'plan fields are read-only' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_billing on public.profiles;
create trigger trg_guard_profile_billing before update on public.profiles
  for each row execute function public.guard_profile_billing();
