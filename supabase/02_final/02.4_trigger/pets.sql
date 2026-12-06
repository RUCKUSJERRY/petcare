-- pets : 등록 시 등록자를 owner 구성원으로 자동 추가하는 트리거
drop trigger if exists trg_pet_owner_member on public.pets;
create trigger trg_pet_owner_member after insert on public.pets
  for each row execute function public.add_owner_member();

-- pets : 명의(user_id) 직접 변경 차단 (이전은 transfer_pet_ownership 으로만)
drop trigger if exists trg_guard_pet_owner on public.pets;
create trigger trg_guard_pet_owner before update on public.pets
  for each row execute function public.guard_pet_owner();
