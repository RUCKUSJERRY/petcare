-- post_list : 게시글 목록 뷰 (작성자/견종/댓글 수 조인)
-- security_invoker: 조회하는 사용자의 RLS 로 실행 (보안 정의자 뷰 경고 해소. 읽는 테이블 정책이 모두 공개 조회라 결과는 같음)
create or replace view public.post_list with (security_invoker = on) as
select
  p.*,
  pr.display_name as author_name,
  pr.avatar_url   as author_avatar,
  b.name_ko       as breed_name,
  (select count(*) from public.comments c where c.post_id = p.id) as comment_count
from public.posts p
left join public.profiles pr on pr.id = p.user_id
left join public.breeds   b  on b.id = p.breed_id;
