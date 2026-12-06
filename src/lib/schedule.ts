import type { RecordCategory } from '@/types'
import { PRODUCT_CATEGORIES } from './records'
import { activeNextDue } from './recurrence'

/**
 * 예정 일정 산출의 단일 출처.
 * 홈(대시보드)과 일정 화면이 각자 구현하던 "항목 라인별 최신 기록 → 다음 예정일" 로직을
 * 여기로 모아 중복·불일치(divergence)를 없앤다.
 */

/** 예정 산출에 필요한 기록의 최소 형태 (event_on 내림차순 정렬 전제) */
export interface ScheduleRow {
  id: string
  pet_id: string
  category: RecordCategory
  title: string
  event_on: string          // YYYY-MM-DD (마지막 시행/발생일)
  next_due_on: string | null
  recur_rule: string | null
}

/** 계산된 예정 항목 */
export interface UpcomingItem {
  record_id: string
  pet_id: string
  category: RecordCategory
  title: string
  last_on: string           // 최신 기록의 event_on
  next_due_on: string       // 활성 다음 예정일 (정렬·배지 기준)
  recur_rule: string | null
}

/**
 * "항목 라인"의 키. 제품성 카테고리(접종·구충 등)만 제목까지 구분하고,
 * 그 외는 아이·카테고리 단위로 하나의 라인으로 본다.
 */
export function scheduleLineKey(pet_id: string, category: RecordCategory, title: string): string {
  return PRODUCT_CATEGORIES.has(category)
    ? `${pet_id}|${category}|${title}`
    : `${pet_id}|${category}`
}

/**
 * 라인별로 "가장 최근 기록"만 남긴다.
 * 입력은 event_on 내림차순으로 정렬돼 있어야 하며(최신이 먼저), 그 순서에서 라인당 첫 행을 채택한다.
 */
export function latestRecordPerLine<T extends { pet_id: string; category: RecordCategory; title: string }>(
  rowsSortedByEventDesc: T[],
): T[] {
  const latest = new Map<string, T>()
  for (const r of rowsSortedByEventDesc) {
    const key = scheduleLineKey(r.pet_id, r.category, r.title)
    if (!latest.has(key)) latest.set(key, r)
  }
  return Array.from(latest.values())
}

/**
 * 라인별 최신 기록에서 활성 다음 예정일을 계산해 "예정 항목" 목록을 만든다.
 * 반복이 끝났거나 예정일이 없는 라인은 제외한다. (정렬은 호출부에서 필요에 맞게 수행)
 */
export function computeUpcoming(rowsSortedByEventDesc: ScheduleRow[]): UpcomingItem[] {
  const items: UpcomingItem[] = []
  const seenLines = new Set<string>()
  for (const r of latestRecordPerLine(rowsSortedByEventDesc)) {
    const due = activeNextDue(r.event_on, r.recur_rule, r.next_due_on)
    if (!due) continue
    items.push({
      record_id: r.id,
      pet_id: r.pet_id,
      category: r.category,
      title: r.title,
      last_on: r.event_on,
      next_due_on: due,
      recur_rule: r.recur_rule,
    })
    seenLines.add(scheduleLineKey(r.pet_id, r.category, r.title))
  }

  // 라인 단위 최신 기록만 채택하면, 비제품 카테고리(진료·건강검진 등 제목을 구분하지 않는 라인)에서
  // "다음 예정일이 있는 예전 기록"이 "예정일 없는 더 최근 기록"에 밀려 통째로 사라진다.
  //   예) 7/1 진료(재검 7/20 예정) → 7/10 진료(일회성, 예정 없음) 기록 시 7/20 재검이 목록·캘린더·
  //       홈 알림·리마인더에서 모두 증발.
  // 이를 보완: 반복이 아닌(recur_rule 없는) 기록 중 저장된 next_due_on 이 남아 있는데, 그 라인이
  // 위에서 한 번도 채택되지 못했다면(=예정이 통째로 드롭된 라인) 가장 최근 기록 1건을 되살린다.
  // 라인 키로 중복을 막으므로 제품·반복 라인(제목까지 키에 포함)에는 영향을 주지 않는다.
  //
  // 단, 그 예정일이 라인의 가장 최근 기록 날짜보다 뒤일 때만 되살린다. 예정일 당일이나 그 뒤에 같은
  // 라인 기록이 생겼다면(예: 알림의 [완료] 가 예정일 없는 새 기록을 남김) 이미 처리된 예정이라,
  // 되살리면 완료해도 '지남' 으로 영영 남는다. 제품 라인(제목까지 키)은 같은 제목의 새 기록이 곧
  // 처리 완료이므로 되살리지 않는다.
  const lineLatestOn = new Map<string, string>()
  for (const r of rowsSortedByEventDesc) {
    const key = scheduleLineKey(r.pet_id, r.category, r.title)
    if (!lineLatestOn.has(key)) lineLatestOn.set(key, r.event_on)
  }
  for (const r of rowsSortedByEventDesc) {
    if (r.recur_rule || !r.next_due_on) continue
    if (PRODUCT_CATEGORIES.has(r.category)) continue
    const key = scheduleLineKey(r.pet_id, r.category, r.title)
    if (seenLines.has(key)) continue
    if (r.next_due_on <= (lineLatestOn.get(key) ?? '')) continue
    const due = activeNextDue(r.event_on, r.recur_rule, r.next_due_on)
    if (!due) continue
    items.push({
      record_id: r.id,
      pet_id: r.pet_id,
      category: r.category,
      title: r.title,
      last_on: r.event_on,
      next_due_on: due,
      recur_rule: r.recur_rule,
    })
    seenLines.add(key)
  }
  return items
}
