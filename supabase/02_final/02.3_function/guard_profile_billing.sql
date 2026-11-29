-- guard_profile_billing : profiles.plan / premium_until 은 서버(service role, SQL 편집기)만 바꿀 수 있게 막는 트리거 함수
-- update_own_profile 정책은 컬럼을 가리지 않아, 브라우저에서 본인 행의 plan 을 'premium' 으로 바꿀 수 있었음.
-- 결제 경로(api/billing/*)는 service role 로 갱신하므로 영향 없음. 앱 사용자 역할(authenticated, anon)만 거절.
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
