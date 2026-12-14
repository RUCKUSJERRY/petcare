-- 026_walks_family_share : 공동관리 가족끼리 산책 공유 (idempotent)
--  1. 조회: 공동관리 중인 아이의 산책은 가족도 볼 수 있게 (비공개 산책 포함, 커뮤니티 공개 여부와 별개)
--  2. 생성: 구성원이 아닌 아이 id 로 산책을 남길 수 없게

-- walks : RLS (본인 기록 + 공개 기록 + 공동관리 중인 아이의 산책 조회, 본인만 생성/수정/삭제)
--  공동관리 가족끼리 산책이 안 보여 홈 '오늘 산책', 주간 리포트, 캐릭터 레벨이 가족마다 달랐음 (기록은 공유되는데 산책만 아니었음)
alter table public.walks enable row level security;
drop policy if exists "walks_select" on public.walks;
drop policy if exists "walks_insert_own" on public.walks;
drop policy if exists "walks_update_own" on public.walks;
drop policy if exists "walks_delete_own" on public.walks;
create policy "walks_select" on public.walks for select
  using (auth.uid() = user_id or is_public = true or (pet_id is not null and public.is_pet_member(pet_id)));
create policy "walks_insert_own" on public.walks for insert
  with check (auth.uid() = user_id and (pet_id is null or public.is_pet_member(pet_id)));
create policy "walks_update_own" on public.walks for update
  using (auth.uid() = user_id);
create policy "walks_delete_own" on public.walks for delete
  using (auth.uid() = user_id);
