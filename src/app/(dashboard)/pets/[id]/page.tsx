'use client'

import { createClient } from '@/lib/supabase/client'
import { calcPetAge, calcHumanAge, lifeStageColor, stageLabel, nextAnniversary, daysTogether, ddayBadge, todayKST } from '@/lib/utils'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useSelectedPet } from '@/contexts/SelectedPetContext'
import type { Breed, Pet } from '@/types'
import { ImagePicker } from '@/components/ui/ImagePicker'
import { PetAvatar } from '@/components/ui/PetAvatar'
import { deleteImageByUrl } from '@/lib/upload'
import { invalidateRecordCaches } from '@/lib/queryInvalidation'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { useUnsavedGuard } from '@/hooks/useUnsavedGuard'
import { WeightSection } from '../_components/WeightSection'
import { PetMembers } from '../_components/PetMembers'
import { PetCharacterCard } from '../_components/PetCharacterCard'
import { WeightInsightCard } from '@/app/(dashboard)/dashboard/_components/WeightInsightCard'
import { LifePatternCard } from '@/app/(dashboard)/dashboard/_components/LifePatternCard'
import { QuickLogBar } from '../_components/QuickLogBar'
import { RecordFeed } from '../_components/RecordFeed'
import { RecordDetailModal } from '../_components/RecordDetailModal'
import { RecordEntryModals } from '../_components/RecordEntryModals'
import { CardSkeletonList } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { BackButton } from '@/components/ui/BackButton'
import Link from 'next/link'

export default function PetDetailPage({ params }: { params: { id: string } }) {
  const t = useTranslations('petDetail')
  const tc = useTranslations('common')
  const router = useRouter()
  const searchParams = useSearchParams()
  // 홈 빠른 기록 버튼에서 ?add=weight 로 진입하면 체중 폼을 펼친 채로 시작
  const addTarget = searchParams.get('add')
  // 홈 '추억 다시보기' 기록 타일에서 ?record=id 로 진입하면 그 기록 상세 모달을 바로 연다.
  const recordParam = searchParams.get('record')
  // 새 아이 등록 직후(?welcome=1)엔 기록 영역이 화면 아래쪽이라 첫 기록까지 스크롤이 필요했다.
  // 맨 위에 원탭 기록 카드를 띄워 등록 > 첫 기록 이탈을 줄인다. 기록하면 완료 안내로 바뀐다.
  const [welcome, setWelcome] = useState<null | 'ask' | 'done'>(searchParams.get('welcome') === '1' ? 'ask' : null)
  const weightRef = useRef<HTMLDivElement>(null)
  const membersRef = useRef<HTMLDivElement>(null)
  const supabase = createClient()
  const queryClient = useQueryClient()
  const { selectedPetId, setSelectedPetId } = useSelectedPet()
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  // 저장 후 편집 폼이 조용히 닫히면 저장됐는지 확신이 안 든다 — 잠깐 '저장됨' 토스트로 확인시킨다.
  const [saved, setSaved] = useState(false)
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [uid, setUid] = useState<string | null>(null)
  // 기록 패널: 항목 상세 모달 / 직접기록·스캔 모달
  const [detailId, setDetailId] = useState<string | null>(null)
  // 추억 타일(?record=)로 들어오면 보기 화면부터, 목록에서 누르면 바로 수정(기존 동작)
  const [detailMode, setDetailMode] = useState<'view' | 'edit'>('edit')
  const [recModal, setRecModal] = useState<null | 'manual' | 'scan'>(null)
  const [form, setForm] = useState({
    name: '', breed_id: '', birth_year: '', birth_month: '', birth_day: '', adopted_on: '', gender: '', weight_kg: '',
  })
  const [careType, setCareType] = useState<'own' | 'foster'>('own')
  const [ageUnknown, setAgeUnknown] = useState(false)

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null))
  }, [supabase])

  // 저장 토스트 타이머 정리
  useEffect(() => () => { if (savedTimer.current) clearTimeout(savedTimer.current) }, [])

  const { data: pet, refetch, isPending } = useQuery({
    queryKey: ['pet', params.id],
    queryFn: async () => {
      const { data } = await supabase
        .from('pets')
        .select('*, breed:breeds(*)')
        .eq('id', params.id)
        .single()
      // 삭제됨/오탐/RLS 거부 시 data 는 null 로 정착한다. null 을 그대로 반환하되,
      // 화면에서는 '로딩'(isPending)과 '없음'(정착된 null)을 구분해 처리한다.
      return (data ?? null) as (Pet & { breed: Breed }) | null
    },
  })

  const { data: allBreeds } = useQuery({
    queryKey: ['breeds-all'],
    queryFn: async () => {
      const { data } = await supabase.from('breeds').select('id,name_ko,species').order('name_ko')
      return (data ?? []) as Pick<Breed, 'id' | 'name_ko' | 'species'>[]
    },
  })

  // 이 상세 페이지에 들어오면 헤더/플로팅 빠른기록(FAB)의 '선택된 아이'를 지금 보고 있는
  // 아이로 맞춘다. (이 동기화가 없으면 다견 사용자가 A가 선택된 상태에서 B의 상세로 들어와
  // FAB로 기록할 때 엉뚱하게 A에게 기록되던 버그가 있었다.)
  useEffect(() => {
    if (pet && selectedPetId !== params.id) setSelectedPetId(params.id)
  }, [pet, params.id, selectedPetId, setSelectedPetId])

  useEffect(() => {
    if (pet) {
      setForm({
        name: pet.name,
        breed_id: pet.breed_id ?? '',
        birth_year: pet.birth_year != null ? String(pet.birth_year) : '',
        birth_month: pet.birth_month != null ? String(pet.birth_month) : '',
        birth_day: pet.birth_day ? String(pet.birth_day) : '',
        adopted_on: pet.adopted_on ?? '',
        gender: pet.gender ?? '',
        weight_kg: pet.weight_kg ? String(pet.weight_kg) : '',
      })
      setCareType(pet.care_type ?? 'own')
      setAgeUnknown(pet.birth_year == null)
      setPhotoUrl(pet.photo_url)
    }
  }, [pet])

  // ?add=weight 진입 시 체중 섹션으로 부드럽게 스크롤
  useEffect(() => {
    if (!pet || addTarget !== 'weight') return
    const el = weightRef.current
    if (el) {
      const t = setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150)
      return () => clearTimeout(t)
    }
  }, [pet, addTarget])

  // ?welcome=1 은 한 번만 쓰고 주소에서 지운다(새로고침/뒤로가기로 다시 뜨지 않게).
  useEffect(() => {
    if (searchParams.get('welcome') === '1') router.replace(`/pets/${params.id}`, { scroll: false })
  }, [searchParams, router, params.id])

  // ?record=id 진입 시 그 기록 상세 모달을 연다(추억 타일 딥링크). URL 은 한 번만 반영.
  useEffect(() => {
    if (recordParam) { setDetailMode('view'); setDetailId(recordParam) }
  }, [recordParam])

  // #members 해시로 진입(더보기 '공동 관리' 딥링크)하면 구성원 섹션으로 스크롤한다.
  // (구성원 섹션이 화면 하단이라, 바로 목적지가 보이도록 발견성을 높인다.)
  useEffect(() => {
    if (!pet || typeof window === 'undefined' || window.location.hash !== '#members') return
    const el = membersRef.current
    if (el) {
      const t = setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 200)
      return () => clearTimeout(t)
    }
  }, [pet])

  // 기록(원탭·직접·스캔) 후 이 아이의 오늘/피드/예정/생활패턴/주간/월간 등 공용 기록 캐시를 갱신하고,
  // 이 화면의 캐릭터·성장 카드 전용 키(기분·연속·레벨)는 공용 집합에 없으므로 여기서 덧붙인다.
  const afterRecord = () => {
    invalidateRecordCaches(queryClient, params.id)
    queryClient.invalidateQueries({ queryKey: ['pet-streak', params.id] })
    queryClient.invalidateQueries({ queryKey: ['pet-care-points', params.id] })
  }

  const handleSave = async () => {
    // 등록 폼과 동일하게 이름만 필수 — 품종·생년월일·성별은 선택(모를 수 있음).
    // 빈 값은 null 로 저장한다(품종 FK·성별 CHECK 제약 위배 방지, parseInt('')=NaN 방지).
    if (!form.name.trim()) { setSaveError(t('errNameRequired')); return }
    setSaving(true)
    setSaveError(null)
    const { error } = await supabase.from('pets').update({
      name: form.name,
      breed_id: form.breed_id || null,
      birth_year: !ageUnknown && form.birth_year ? parseInt(form.birth_year) : null,
      birth_month: !ageUnknown && form.birth_month ? parseInt(form.birth_month) : null,
      birth_day: ageUnknown || !form.birth_day ? null : parseInt(form.birth_day),
      adopted_on: form.adopted_on || null,
      gender: form.gender || null,
      weight_kg: form.weight_kg ? parseFloat(form.weight_kg) : null,
      photo_url: photoUrl,
      care_type: careType,
    }).eq('id', params.id)
    setSaving(false)
    if (error) {
      setSaveError(t('errSaveFailed'))
      // 저장이 실패하면 이번에 새로 올린 사진은 어디서도 참조되지 않는 고아가 된다.
      // 정리하고 폼을 원본 사진으로 되돌린다.
      if (photoUrl && photoUrl !== pet?.photo_url) {
        deleteImageByUrl(photoUrl)
        setPhotoUrl(pet?.photo_url ?? null)
      }
      return
    }
    // 사진을 바꾼/지운 경우 기존 커밋 파일 정리(고아 방지)
    if (pet?.photo_url && pet.photo_url !== photoUrl) {
      deleteImageByUrl(pet.photo_url)
    }
    await refetch()
    // 공용 펫 목록 캐시도 갱신 (헤더/다른 화면 반영)
    queryClient.invalidateQueries({ queryKey: ['my-pets'] })
    setEditing(false)
    // 저장 완료 확인 토스트 (잠깐 노출)
    setSaved(true)
    if (savedTimer.current) clearTimeout(savedTimer.current)
    savedTimer.current = setTimeout(() => setSaved(false), 2000)
  }

  const handleDelete = async () => {
    setDeleteError(null)
    const { error } = await supabase.from('pets').delete().eq('id', params.id)
    if (error) {
      setDeleteError(t('errDeleteFailed'))
      setShowDeleteModal(false)
      return
    }
    // 사진 파일 정리
    if (pet?.photo_url) deleteImageByUrl(pet.photo_url)
    // 삭제한 아이가 선택돼 있었다면 해제하고, 펫 목록 캐시 무효화
    if (selectedPetId === params.id) setSelectedPetId(null)
    queryClient.invalidateQueries({
      predicate: q => typeof q.queryKey[0] === 'string' && (q.queryKey[0] as string).startsWith('my-pets'),
    })
    router.push('/dashboard')
  }

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))

  // 편집 중 변경분이 있는데 하단 탭/FAB 등으로 이탈하면 수정 내용이 조용히 사라진다 —
  // 작성 중이면 이탈 확인을 띄운다(커뮤니티 글쓰기와 동일한 가드). 원본 대비 변경이 있을 때만 dirty.
  const dirty = editing && !saving && pet != null && (
    form.name !== pet.name ||
    form.breed_id !== (pet.breed_id ?? '') ||
    form.birth_year !== (pet.birth_year != null ? String(pet.birth_year) : '') ||
    form.birth_month !== (pet.birth_month != null ? String(pet.birth_month) : '') ||
    form.birth_day !== (pet.birth_day ? String(pet.birth_day) : '') ||
    form.adopted_on !== (pet.adopted_on ?? '') ||
    form.gender !== (pet.gender ?? '') ||
    form.weight_kg !== (pet.weight_kg ? String(pet.weight_kg) : '') ||
    careType !== (pet.care_type ?? 'own') ||
    ageUnknown !== (pet.birth_year == null) ||
    photoUrl !== pet.photo_url
  )
  // 로딩 중에는 스켈레톤을, 조회가 끝났는데도 없으면(삭제/권한없음) 안내를 보여준다.
  // (이전엔 두 경우 모두 '불러오는 중'만 떠서 없는 아이 진입 시 영원히 로딩처럼 보였다.)
  if (isPending) return <div className="px-4 py-6"><CardSkeletonList count={3} /></div>
  if (!pet) return (
    <div className="px-4 py-6">
      <EmptyState
        variant="error"
        icon="🐾"
        title={t('notFoundTitle')}
        hint={t('notFoundHint')}
        action={
          <Link href="/pets" className="btn-primary text-sm py-1.5 px-4 inline-block">
            {t('toPetList')}
          </Link>
        }
      />
    </div>
  )

  const age = calcPetAge(pet.birth_year, pet.birth_month, pet.species)

  return (
    <div className="px-4 py-6 space-y-5">
      {/* 저장 완료 토스트 — 화면 하단 중앙에 잠깐 뜬다 */}
      {saved && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-[60] flex items-center gap-1.5 rounded-full bg-gray-900 text-white text-sm font-medium px-4 py-2 shadow-lg" role="status">
          <span aria-hidden>✓</span> {t('saved')}
        </div>
      )}
      {/* 헤더.
          - 조회: 뒤로가기(BackButton) + 이름 + '수정' 진입 버튼.
          - 편집: 좌측 뒤로가기 화살표를 '편집 취소'로 재사용한다. 예전엔 좌측 뒤로가기(<)와
            우측 '취소' 두 개가 모두 뒤로 가는 것처럼 보여 중복이었다 → 우측 취소를 없애고,
            편집 중 <는 페이지를 벗어나는 대신 편집만 취소해 상세로 돌아온다(변경 내용 폐기).
            (조회 모드에서 <를 다시 누르면 목록으로 나간다.) */}
      <div className="flex items-center justify-between">
        {editing ? (
          <button
            onClick={() => { setEditing(false); setSaveError(null) }}
            className="text-gray-400"
            aria-label={tc('cancel')}
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
        ) : (
          // 알림·공유링크·새로고침 등 히스토리가 없는 진입에서도 목록으로 빠져나갈 수 있도록
          // fallbackHref 를 갖춘 공용 BackButton 사용(직접 router.back() 은 막다른 길이 됐다).
          <BackButton fallbackHref="/pets" />
        )}
        <h1 className="text-xl font-bold text-gray-900">{pet.name}</h1>
        {editing ? (
          // 편집 폼이 길어(사진·이름·품종·나이·입양일·성별·체중) 저장 버튼이 최하단에만 있으면
          // 스크롤해야 저장할 수 있다 — 헤더에도 항상 닿는 저장 버튼을 둔다(최하단 버튼과 동일 동작).
          <button
            onClick={handleSave}
            disabled={saving}
            className="text-sm text-primary-600 font-semibold disabled:opacity-50 shrink-0"
          >
            {saving ? tc('saving') : tc('save')}
          </button>
        ) : (
          <button
            onClick={() => { setEditing(true); setSaveError(null) }}
            className="text-sm text-primary-600 font-semibold"
          >
            {t('edit')}
          </button>
        )}
      </div>

      {welcome && !editing && (
        <div className="card border border-primary-200 bg-primary-50 space-y-2" role="region" aria-label={t('recordSection')}>
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold text-gray-900">
              {welcome === 'ask' ? t('welcomeTitle', { name: pet.name }) : t('welcomeDone')}
            </p>
            <button type="button" onClick={() => setWelcome(null)}
              className="text-xs text-gray-500 shrink-0 min-h-[32px] px-1">
              {t('welcomeClose')}
            </button>
          </div>
          {welcome === 'ask' && <p className="text-xs text-gray-600">{t('welcomeDesc')}</p>}
          {/* 완료 후에도 바를 유지해야 방금 기록의 되돌리기 토스트가 사라지지 않는다. */}
          <QuickLogBar
            petId={params.id}
            onOpenDetail={setDetailId}
            onLogged={() => { afterRecord(); setWelcome('done') }}
          />
        </div>
      )}

      {/* 프로필 카드 */}
      {!editing ? (
        <div className="card flex items-center gap-4">
          <PetAvatar photoUrl={pet.photo_url} species={pet.species} name={pet.name}
            className="w-16 h-16 bg-primary-100" emojiClassName="text-3xl" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-lg font-bold text-gray-900">{pet.name}</span>
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${lifeStageColor(stageLabel(age))}`}>
                {stageLabel(age)}
              </span>
              {pet.care_type === 'foster' && (
                <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-teal-100 text-teal-700">{t('fosterBadge')}</span>
              )}
            </div>
            {/* 품종·성별은 선택값이라 없을 수 있다 — 있는 항목만 ' · '로 이어 붙여 빈 구분자가 남지 않게 한다. */}
            <p className="text-sm text-gray-500 mt-0.5">
              {[pet.breed?.name_ko, age.displayText, pet.gender].filter(Boolean).join(' · ')}
            </p>
            {pet.weight_kg && <p className="text-sm text-gray-400 mt-0.5">{pet.weight_kg}kg</p>}
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              {/* 사람 나이 환산 — 생년이 있을 때만. 강아지는 품종 크기(소형/중형/대형)를 반영한다.
                  '지금 몇 살쯤일까'를 직관적으로 보여줘 건강 관리 감각을 돕는 정보성 칩('약'=근삿값). */}
              {!age.unknown && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-medium">
                  <span aria-hidden>👤</span> {t('humanAge', { years: calcHumanAge(age.months, pet.species, pet.breed?.size_category) })}
                </span>
              )}
              {pet.birth_month && pet.birth_day && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-pink-50 text-pink-600 font-medium">
                  {t('birthday')} {t('birthdayValue', { month: pet.birth_month, day: pet.birth_day })}
                  {(() => {
                    const next = nextAnniversary(pet.birth_month, pet.birth_day)
                    return next ? ` · ${ddayBadge(next, todayKST()).text}` : ''
                  })()}
                </span>
              )}
              {(() => {
                const days = daysTogether(pet.adopted_on)
                return days != null ? (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-primary-50 text-primary-600 font-medium">
                    {t('together', { days })}
                  </span>
                ) : null
              })()}
            </div>
          </div>
        </div>
      ) : (
        <div className="card space-y-4">
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-2">{t('photo')}</label>
            <ImagePicker
              bucket="pet-photos"
              value={photoUrl}
              onUploaded={url => { setPhotoUrl(url); setPhotoError(null) }}
              onError={setPhotoError}
              shape="circle"
            />
            {photoError && <p className="text-sm text-red-500 mt-1.5">{photoError}</p>}
          </div>
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">{t('name')}</label>
            <input className="input" value={form.name} onChange={e => set('name', e.target.value)} />
          </div>
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">{pet.species === 'cat' ? t('breedCat') : t('breedDog')}</label>
            {/* 품종은 선택값(모를 수 있음) — 빈 옵션이 없으면 미지정 아이를 열었을 때 첫 품종이
                선택된 듯 보이고 무심코 저장하면 엉뚱한 품종이 배정됐다. '모름' 옵션으로 되돌릴 수 있게 한다. */}
            <select className="input" value={form.breed_id} onChange={e => set('breed_id', e.target.value)}>
              <option value="">{t('breedNone')}</option>
              {(allBreeds ?? []).filter(b => b.species === pet.species).map(b => (
                <option key={b.id} value={b.id}>{b.name_ko}</option>
              ))}
            </select>
          </div>
          {/* 돌봄 유형 (본인 반려 / 임시보호) */}
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">{t('careTypeLabel')}</label>
            <div className="grid grid-cols-2 gap-2">
              {([['own', t('careOwn')], ['foster', t('careFoster')]] as const).map(([ct, label]) => (
                <button key={ct} type="button" onClick={() => setCareType(ct)}
                  className={`py-2.5 rounded-lg border text-sm font-medium transition-colors ${
                    careType === ct ? 'bg-primary-500 text-white border-primary-500' : 'bg-white text-gray-600 border-gray-200'
                  }`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="flex items-center gap-2 text-sm text-gray-700 mb-2">
              <input type="checkbox" checked={ageUnknown} onChange={e => setAgeUnknown(e.target.checked)}
                className="w-4 h-4 accent-primary-500" />
              {t('ageUnknownLabel')}
            </label>
            {ageUnknown ? (
              <p className="text-xs text-gray-400">{t('ageUnknownHint')}</p>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-sm font-medium text-gray-700 block mb-1">{t('birthYear')}</label>
                  <input className="input" type="number" inputMode="numeric" value={form.birth_year}
                    onChange={e => set('birth_year', e.target.value)} />
                </div>
                <div>
                  <label className="text-sm font-medium text-gray-700 block mb-1">{t('birthMonth')}</label>
                  <select className="input" value={form.birth_month} onChange={e => set('birth_month', e.target.value)}>
                    <option value="">{t('monthSelect')}</option>
                    {Array.from({ length: 12 }, (_, i) => (
                      <option key={i+1} value={i+1}>{t('monthN', { n: i+1 })}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-sm font-medium text-gray-700 block mb-1">{t('birthDay')}</label>
                  <select className="input" value={form.birth_day} onChange={e => set('birth_day', e.target.value)}>
                    <option value="">{t('daySelect')}</option>
                    {Array.from({ length: 31 }, (_, i) => (
                      <option key={i+1} value={i+1}>{t('dayN', { n: i+1 })}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">{t('adoptedOn')}</label>
            <input className="input" type="date" max={todayKST()}
              value={form.adopted_on} onChange={e => set('adopted_on', e.target.value)} />
          </div>
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">{t('gender')}</label>
            <div className="grid grid-cols-2 gap-2">
              {['수컷', '암컷'].map(g => (
                <button key={g} type="button" onClick={() => set('gender', g)}
                  className={`py-2.5 rounded-lg border text-sm font-medium transition-colors ${
                    form.gender === g ? 'bg-primary-500 text-white border-primary-500' : 'bg-white text-gray-600 border-gray-200'
                  }`}>
                  {g === '수컷' ? t('genderMale') : t('genderFemale')}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">{t('weight')}</label>
            <input className="input" type="number" inputMode="decimal" step="0.1" value={form.weight_kg}
              onChange={e => set('weight_kg', e.target.value)} />
          </div>
          {saveError && <p className="text-sm text-red-500">{saveError}</p>}
          <button onClick={handleSave} disabled={saving} className="btn-primary w-full py-3">
            {saving ? tc('saving') : t('saveProfile')}
          </button>
        </div>
      )}

      {/* 내 아이 기록 (조회 모드에서만) */}
      {!editing && (
        <>
          {/* 캐릭터·성장 카드 — 홈 요약카드에만 있던 기분 이모지·말풍선·연속·성장 레벨을
              아이 하나에 집중하는 상세 화면에도 그대로 노출(발견성·정서적 신호·일관성). */}
          <PetCharacterCard petId={params.id} petName={pet.name} />

          {/* 체중 추세 인사이트 + 생활 패턴(추이·공백 이상 신호) — 홈에서만 보이던 건강 정보를
              아이를 직접 관리하는 이 화면에서도 보여준다(정보 고도화). 데이터가 적으면 스스로 숨는다. */}
          <WeightInsightCard petId={params.id} />
          <LifePatternCard petId={params.id} />

          {/* 원탭 생활기록 + 시간순 피드 + 직접기록/스캔 — 홈 요약카드와 동일한 기록 진입을
              이 아이의 상세 페이지에서도 그대로 제공(상세가 요약카드의 상위집합이 되도록). */}
          <div className="card space-y-2">
            <p className="text-sm font-semibold text-gray-500">{t('recordSection')}</p>
            <QuickLogBar
              petId={params.id}
              onOpenDetail={setDetailId}
              onLogged={afterRecord}
            />
            <RecordFeed petId={params.id} scroll onSelect={setDetailId} />
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button type="button" onClick={() => setRecModal('manual')}
                className="flex items-center justify-center gap-1 bg-gray-50 border border-gray-200 text-gray-700 rounded-lg py-2 text-xs font-medium hover:bg-gray-100 transition-colors">
                <span aria-hidden>📝</span> {t('recordManual')}
              </button>
              <button type="button" onClick={() => setRecModal('scan')}
                className="flex items-center justify-center gap-1 bg-gray-50 border border-gray-200 text-gray-700 rounded-lg py-2 text-xs font-medium hover:bg-gray-100 transition-colors">
                <span aria-hidden>📷</span> {t('recordScan')}
              </button>
            </div>
          </div>

          <div ref={weightRef}>
            <WeightSection petId={params.id} defaultOpen={addTarget === 'weight'} />
          </div>
          <div ref={membersRef} id="members">
            <PetMembers petId={params.id} petName={pet.name} />
          </div>
        </>
      )}

      {/* 삭제 에러 */}
      {deleteError && (
        <p className="text-sm text-red-500 text-center">{deleteError}</p>
      )}

      {/* 삭제 버튼 — 소유자(등록자)만. 구성원은 '공동 관리에서 나가기' 사용 */}
      {!editing && pet.user_id === uid && (
        <button
          onClick={() => setShowDeleteModal(true)}
          className="w-full py-3 rounded-lg border border-red-200 text-red-500 text-sm font-medium hover:bg-red-50 transition-colors inline-flex items-center justify-center gap-1"
        >
          <span aria-hidden>🗑</span> {t('deletePet')}
        </button>
      )}

      {/* 삭제 확인 모달 */}
      {showDeleteModal && (
        <ConfirmModal
          title={t('deleteModalTitle', { name: pet.name })}
          description={t('deleteModalDesc')}
          confirmLabel={tc('delete')}
          destructive
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteModal(false)}
        />
      )}

      {/* 기록 상세/직접기록/스캔 모달 */}
      {detailId && (
        <RecordDetailModal recordId={detailId} initialMode={detailMode} onClose={() => { setDetailId(null); setDetailMode('edit') }} onChanged={afterRecord} />
      )}
      {/* 직접입력·스캔 모달 — 공용 컴포넌트(체중은 이 화면에선 상단 인라인 섹션으로 상시 노출) */}
      <RecordEntryModals
        petId={params.id}
        modal={recModal}
        manualTitle={t('recordManual')}
        onClose={() => setRecModal(null)}
        onSaved={() => { setRecModal(null); afterRecord() }}
      />

      {/* 편집 중 이탈 확인 — 가드는 '편집 중'에만 마운트해 히스토리를 건드린다.
          (조회 전용 화면인 상세에 상시 두면 직접 진입 시 뒤로가기 fallback 이 어긋난다) */}
      {editing && <EditLeaveGuard dirty={dirty} />}
    </div>
  )
}

/**
 * 아이 수정 폼 이탈 가드 — 편집 중 변경분이 있을 때만 뒤로가기/새로고침에 확인을 띄운다.
 * useUnsavedGuard 는 마운트 시 히스토리에 가드 항목을 쌓으므로, 편집 중일 때만 렌더링해
 * 조회 모드의 뒤로가기(fallback 포함)에는 영향을 주지 않는다.
 */
function EditLeaveGuard({ dirty }: { dirty: boolean }) {
  const tc = useTranslations('common')
  const { promptLeave, confirmLeave, cancelLeave } = useUnsavedGuard(dirty)
  if (!promptLeave) return null
  return (
    <ConfirmModal
      title={tc('leaveTitle')}
      description={tc('leaveDesc')}
      confirmLabel={tc('leaveConfirm')}
      cancelLabel={tc('keepEditing')}
      destructive
      onConfirm={confirmLeave}
      onCancel={cancelLeave}
    />
  )
}
