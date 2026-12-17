-- config : Realtime 발행 등록 등 신규 DB 부가 설정
-- notifications 테이블을 Realtime 발행 목록에 추가 (재실행 안전)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- 앱 기능 함수: 로그인 사용자만 (anon 불가) (재실행 안전)
revoke execute on function public.accept_pet_invitation(uuid) from public, anon;
revoke execute on function public.get_pet_invitation(uuid) from public, anon;
revoke execute on function public.transfer_pet_ownership(uuid, uuid) from public, anon;
grant execute on function public.accept_pet_invitation(uuid) to authenticated;
grant execute on function public.get_pet_invitation(uuid) to authenticated;
grant execute on function public.transfer_pet_ownership(uuid, uuid) to authenticated;

-- 트리거 함수: 앱 사용자 호출 불가. 실행 권한은 트리거를 만들 때만 확인하므로 회수해도 트리거는 그대로 동작 (재실행 안전)
revoke execute on function public.add_owner_member() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.notify_on_comment() from public, anon, authenticated;
revoke execute on function public.notify_on_like() from public, anon, authenticated;
revoke execute on function public.remove_like_notification() from public, anon, authenticated;
revoke execute on function public.sync_like_count() from public, anon, authenticated;
revoke execute on function public.sync_walk_like_count() from public, anon, authenticated;
revoke execute on function public.guard_profile_billing() from public, anon, authenticated;
