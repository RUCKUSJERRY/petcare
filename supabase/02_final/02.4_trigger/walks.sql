-- walks : 산책의 아이를 구성원이 아닌 아이로 바꾸는 것 차단
drop trigger if exists trg_guard_walk_pet on public.walks;
create trigger trg_guard_walk_pet before update on public.walks
  for each row execute function public.guard_walk_pet();
