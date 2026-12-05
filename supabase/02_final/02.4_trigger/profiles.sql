-- profiles : 요금제 컬럼(plan, premium_until) 사용자 직접 수정 차단
drop trigger if exists trg_guard_profile_billing on public.profiles;
create trigger trg_guard_profile_billing before update on public.profiles
  for each row execute function public.guard_profile_billing();
