-- guard_walk_pet : 산책의 아이(pet_id)를 구성원이 아닌 아이로 바꾸지 못하게 막는 트리거 함수
-- walks_update_own 정책은 작성자만 확인해, 공개 산책에서 남의 pet_id 를 본 사용자가 자기 산책을 그 아이로 옮기면
-- 그 가족의 '오늘 산책', 주간 리포트, 캐릭터 레벨에 섞였음(가족 산책 공유 정책으로 조회됨).
-- 정책의 with check 로 막으면 공동관리에서 나간 사용자가 예전 산책을 수정할 수 없게 되어, pet_id 가 바뀔 때만 확인함.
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
