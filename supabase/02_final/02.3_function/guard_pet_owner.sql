-- guard_pet_owner : pets.user_id(명의)를 앱 사용자가 직접 못 바꾸게 막는 트리거 함수
-- pets_member_update 정책은 컬럼을 가리지 않아, 공동관리 구성원이 브라우저에서 user_id 를 자기 것으로 바꾼 뒤
-- pets_owner_delete 의 user_id = auth.uid() 조건으로 아이와 모든 기록을 삭제할 수 있었음.
-- 명의 이전은 transfer_pet_ownership(security definer) 로만 함. 앱 사용자 역할(authenticated, anon)만 거절.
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
