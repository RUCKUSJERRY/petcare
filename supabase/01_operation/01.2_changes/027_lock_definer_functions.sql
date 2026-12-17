-- 027_lock_definer_functions : Supabase 보안 점검 경고 정리 (idempotent)
--  1. post_list 뷰를 security_invoker 로 (보안 정의자 뷰 오류 해소). 읽는 테이블 정책이 모두 공개 조회라 결과는 같음
--  2. 앱 기능 함수 3개: 로그인하지 않은 요청(anon)은 호출 불가. PUBLIC 기본 실행 권한까지 회수해야 anon 이 막힘
--  3. 트리거 함수: 앱 사용자 호출 불가. 실행 권한은 트리거를 만들 때만 확인하므로 트리거는 그대로 동작
--  4. touch_updated_at 에 search_path = public 고정
-- 운영 DB 에는 2026-12-17 에 같은 내용을 적용함 (security_lockdown_definer_and_billing_guard_20261217)
-- 그때 023(guard_profile_billing) 이 운영 DB 에 없어서 같은 이름의 함수와 트리거를 함께 만들었음. 023 을 다시 실행해도 안전

alter view public.post_list set (security_invoker = on);

revoke execute on function public.accept_pet_invitation(uuid) from public, anon;
revoke execute on function public.get_pet_invitation(uuid) from public, anon;
revoke execute on function public.transfer_pet_ownership(uuid, uuid) from public, anon;
grant execute on function public.accept_pet_invitation(uuid) to authenticated;
grant execute on function public.get_pet_invitation(uuid) to authenticated;
grant execute on function public.transfer_pet_ownership(uuid, uuid) to authenticated;

revoke execute on function public.add_owner_member() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.notify_on_comment() from public, anon, authenticated;
revoke execute on function public.notify_on_like() from public, anon, authenticated;
revoke execute on function public.remove_like_notification() from public, anon, authenticated;
revoke execute on function public.sync_like_count() from public, anon, authenticated;
revoke execute on function public.sync_walk_like_count() from public, anon, authenticated;
revoke execute on function public.guard_profile_billing() from public, anon, authenticated;

alter function public.touch_updated_at() set search_path = public;
