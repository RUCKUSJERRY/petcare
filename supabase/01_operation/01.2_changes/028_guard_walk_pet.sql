-- 028_guard_walk_pet : 자기 산책의 pet_id 를 남의 아이로 바꿔 그 가족 산책 통계에 섞는 것을 막음
-- walks_update_own 정책이 pet_id 를 확인하지 않았음. pet_id 가 바뀔 때만 구성원인지 확인. idempotent.

create or replace function public.guard_walk_pet()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.pet_id is distinct from old.pet_id
     and new.pet_id is not null
     and not public.is_pet_member(new.pet_id) then
    raise exception 'walk pet must be a managed pet' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_walk_pet on public.walks;
create trigger trg_guard_walk_pet before update on public.walks
  for each row execute function public.guard_walk_pet();
