'use client'

import { createClient } from '@/lib/supabase/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { careCategoryIcon } from '@/lib/utils'
import { deleteRecordImagesIfUnused } from '@/lib/upload'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { RecordForm, type RecordFormHandle } from './RecordForm'
import type { PetRecord } from '@/types'

/**
 * 기록 상세/수정 모달 — 한 건을 터치하면 바로 수정 가능한 폼을 연다.
 * (별도 '상세 보기 → 수정' 2단계 없이 즉시 편집. 삭제는 헤더에서.)
 */
export function RecordDetailModal({
  recordId, onClose, onChanged, initialMode = 'edit',
}: {
  recordId: string
  onClose: () => void
  onChanged?: () => void
  /** 'view' 면 읽기 화면부터(추억 다시보기 등 '보러' 들어온 경우 실수 수정 방지). [수정] 으로 폼 전환 */
  initialMode?: 'view' | 'edit'
}) {
  const t = useTranslations('records')
  const tc = useTranslations('common')
  const supabase = createClient()
  const qc = useQueryClient()
  const [confirmDel, setConfirmDel] = useState(false)
  const [delError, setDelError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // 상세(진료·미용·식사) 로드 전에는 저장이 조용히 무시되므로, 로드 완료까지 저장 버튼을 잠근다.
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<'view' | 'edit'>(initialMode)
  const formRef = useRef<RecordFormHandle>(null)

  const { data: record, isLoading } = useQuery({
    queryKey: ['record', recordId],
    queryFn: async () => {
      const { data } = await supabase.from('records').select('*').eq('id', recordId).maybeSingle()
      return (data ?? null) as PetRecord | null
    },
  })

  const afterChange = () => {
    qc.invalidateQueries({ queryKey: ['care-schedule'] })
    // 비용 통계(costs 화면)도 이 모달로 금액을 수정·삭제할 수 있으므로 함께 무효화한다.
    // (예전엔 costs 화면에서 금액 수정/삭제 후에도 월·항목 집계가 옛값으로 남았다.)
    qc.invalidateQueries({ queryKey: ['cost-records'] })
    if (record) {
      qc.invalidateQueries({ queryKey: ['today-log', record.pet_id] })
      qc.invalidateQueries({ queryKey: ['today-timeline', record.pet_id] })
      qc.invalidateQueries({ queryKey: ['record-feed', record.pet_id] })
      // 이 모달로 식사·물·배변 기록을 수정/삭제하면 홈 생활 패턴·주간 리포트(활동·성장 레벨)·
      // 월간 회고도 옛값이 남는다 — 기록 편집 경로에서도 다른 경로(QuickLogBar·RecordForm)와
      // 동일하게 함께 무효화해 정합성을 맞춘다.
      qc.invalidateQueries({ queryKey: ['life-pattern', record.pet_id] })
      qc.invalidateQueries({ queryKey: ['weekly-report', record.pet_id] })
      qc.invalidateQueries({ queryKey: ['monthly-recap', record.pet_id] })
      // 홈 '추억 다시보기'는 1시간 캐시라, 수정/삭제한 기록이 옛 타일로 남지 않게 함께 무효화
      qc.invalidateQueries({ queryKey: ['memories', record.pet_id] })
    }
    // 전체(아이 미선택) 타임라인·피드도 갱신
    qc.invalidateQueries({ queryKey: ['today-timeline', null] })
    qc.invalidateQueries({ queryKey: ['record-feed', null] })
    qc.invalidateQueries({ queryKey: ['record', recordId] })
    onChanged?.()
  }

  const remove = async () => {
    if (!record) return
    // 삭제 실패(RLS 등)를 확인하지 않고 이미지를 지우면, 기록은 남고 사진만 사라져
    // 영구적으로 깨진 이미지가 된다. 삭제가 성공한 뒤에만 이미지를 정리한다.
    const { error } = await supabase.from('records').delete().eq('id', record.id)
    if (error) { setDelError(t('errDeleteFailed')); return }
    const imgs = record.photo_urls?.length ? record.photo_urls : (record.photo_url ? [record.photo_url] : [])
    // 같은 스캔으로 저장된 다른 기록이 같은 사진을 쓰면 남겨 둠
    void deleteRecordImagesIfUnused(imgs, record.id)
    afterChange()
    onClose()
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="bg-white w-full max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col" onClick={e => e.stopPropagation()}>
        {/* 헤더: 닫기 · (제목) · 삭제 · 저장 */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-100">
          <div className="flex items-center gap-2 min-w-0">
            <button onClick={onClose} aria-label={tc('close')} className="w-8 h-8 rounded-full bg-gray-100 text-gray-500 shrink-0">✕</button>
            <h2 className="font-bold text-gray-900 flex items-center gap-1.5 min-w-0">
              {record ? (
                <>
                  <span aria-hidden>{careCategoryIcon(record.category)}</span>
                  <span className="truncate">{record.category}</span>
                </>
              ) : t('editTitle')}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {record && mode === 'view' && (
              <button onClick={() => setMode('edit')} className="btn-secondary text-sm py-1.5 px-4">{t('editAction')}</button>
            )}
            {record && mode === 'edit' && (
              <>
                <button
                  onClick={() => { setDelError(null); setConfirmDel(true) }}
                  aria-label={tc('delete')}
                  className="w-8 h-8 rounded-full bg-gray-100 text-gray-500 hover:bg-red-50 hover:text-red-500 transition-colors"
                >🗑</button>
                <button
                  onClick={() => formRef.current?.submit()}
                  disabled={saving || !ready}
                  className="btn-primary text-sm py-1.5 px-4 disabled:opacity-60"
                >{saving ? tc('saving') : tc('save')}</button>
              </>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {!record ? (
            // 조회가 끝났는데 없으면(삭제된 기록을 옛 링크/추억 타일로 연 경우) 무한 로딩 대신 안내
            <p className="text-sm text-gray-400 text-center py-8">{isLoading ? tc('loading') : t('notFound')}</p>
          ) : mode === 'view' ? (
            <RecordView record={record} />
          ) : (
            <RecordForm
              ref={formRef}
              petId={record.pet_id}
              record={record}
              embedded
              onSavingChange={setSaving}
              onReadyChange={setReady}
              onDone={() => { afterChange(); onClose() }}
              onCancel={onClose}
            />
          )}
        </div>
      </div>

      {confirmDel && record && (
        <ConfirmModal
          title={t('deleteConfirm')}
          description={delError ?? undefined}
          confirmLabel={tc('delete')}
          destructive
          onConfirm={remove}
          onCancel={() => setConfirmDel(false)}
        />
      )}
    </div>
  )
}

/** 읽기 전용 기록 보기: 날짜, 제목, 사진, 장소, 비용, 메모 */
function RecordView({ record }: { record: PetRecord }) {
  const photos = record.photo_urls?.length ? record.photo_urls : (record.photo_url ? [record.photo_url] : [])
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs text-gray-400">{record.event_on}</p>
        <p className="font-semibold text-gray-900">{record.title}</p>
      </div>
      {photos.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {photos.map(src => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={src} src={src} alt="" className="w-full aspect-square object-cover rounded-xl border border-gray-100" />
          ))}
        </div>
      )}
      {record.place_name && <p className="text-sm text-gray-600">📍 {record.place_name}</p>}
      {record.cost != null && <p className="text-sm text-gray-600">💳 {record.cost.toLocaleString('ko-KR')}원</p>}
      {record.memo && <p className="text-sm text-gray-800 whitespace-pre-wrap">{record.memo}</p>}
    </div>
  )
}
