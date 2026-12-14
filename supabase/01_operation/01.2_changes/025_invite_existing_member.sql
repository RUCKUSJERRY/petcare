-- 025_invite_existing_member : 초대 링크를 소유자/기존 구성원이 열어도 소모되지 않게 (idempotent)
--  전엔 소유자가 링크를 눌러 보거나 이미 구성원인 가족이 열면 아무도 추가되지 않았는데 초대가 accepted 로 바뀌어,
--  가족 단톡에 공유한 링크가 정작 초대받은 사람에게는 '이미 사용된 초대' 로 떴음

-- accept_pet_invitation : 초대 수락 → 구성원으로 등록
--  이미 보호자(소유자)이거나 구성원이면 초대를 쓰지 않고 그 아이 id 만 돌려줌
--  (소유자가 링크를 눌러 보거나 기존 구성원이 열면 링크가 '사용됨' 이 되어 정작 초대받은 사람이 못 썼음)
create or replace function public.accept_pet_invitation(p_token uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_pet uuid; v_status text; v_exp timestamptz;
begin
  select pet_id, status, expires_at into v_pet, v_status, v_exp
  from public.pet_invitations where token = p_token for update;
  if v_pet is null then raise exception 'invalid_invitation'; end if;
  if exists (select 1 from public.pets where id = v_pet and user_id = auth.uid())
     or exists (select 1 from public.pet_members where pet_id = v_pet and user_id = auth.uid()) then
    return v_pet;
  end if;
  if v_status <> 'pending' then raise exception 'not_pending'; end if;
  if v_exp < now() then raise exception 'expired'; end if;
  insert into public.pet_members (pet_id, user_id, role)
    values (v_pet, auth.uid(), 'member')
    on conflict (pet_id, user_id) do nothing;
  update public.pet_invitations set status = 'accepted' where token = p_token;
  return v_pet;
end;
$$;
