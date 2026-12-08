-- 024_guard_pet_owner : 공동관리 구성원이 pets.user_id 를 바꿔 아이를 가로채고 삭제하는 것을 막음
-- pets_member_update 정책이 컬럼을 가리지 않았음. 명의 이전 함수(security definer)는 영향 없음. idempotent.

create or replace function public.guard_pet_owner()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.user_id is distinct from old.user_id then
    raise exception 'pet owner is read-only' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_pet_owner on public.pets;
create trigger trg_guard_pet_owner before update on public.pets
  for each row execute function public.guard_pet_owner();
