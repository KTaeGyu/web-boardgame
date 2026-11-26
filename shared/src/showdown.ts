/**
 * 쇼다운 판정.
 *
 * 룰북: 빨강 토큰 1번부터 오름차순으로 공개하며, 앞서 공개된 어떤 핸드보다도
 * 약하지 않아야 한다("equal or stronger"). 완전히 같은 핸드(true tie)끼리는
 * 순서가 어떻든 정답이므로, 등호를 허용하는 것만으로 자연스럽게 처리된다.
 */

import type { Card } from './cards.ts'
import { compareHands, describeHand, type HandValue } from './handEval.ts'
import { VARIANTS, type VariantRules } from './variants.ts'

export interface ShowdownEntry {
  playerId: string
  /** 4라운드(빨강) 토큰 번호. 1이 가장 약하다는 선언. */
  token: number
  hole: Card[]
  /**
   * 테이블에서 몇 번째 자리인가. **공용이 사람마다 다른 변형만 쓴다**(바나나스플릿).
   *
   * 토큰 순으로 줄을 세우므로 배열의 차례가 곧 자리가 아니다. 그래서 따로 싣는다.
   */
  seat?: number
}

export interface ShowdownReveal {
  playerId: string
  token: number
  hole: Card[]
  value: HandValue
  description: string
  /** 이 사람이 공개하는 순간 사슬이 끊겼는지. false 인 사람이 실패의 원인이다. */
  ok: boolean
}

export interface ShowdownOptions {
  /** 「근육」을 가진 사람. 같은 족보끼리는 이 사람이 이긴다. */
  muscleId?: string | null
  /**
   * 어떤 포커인가. 손을 만드는 법과 공용 카드 장수가 여기서 온다.
   * 넘기지 않으면 텍사스 홀덤이다 — 테스트가 대부분 그렇게 부른다.
   */
  rules?: VariantRules
  /**
   * 자리가 몇인가. 판에 깔리는 장수가 인원에 따라 달라지는 변형(바나나스플릿)이 쓴다.
   * 넘기지 않으면 참가자 수로 본다 — 쇼다운에는 모두가 서므로 대개 같은 수다.
   */
  seats?: number
}

export interface ShowdownResult {
  success: boolean
  /** 공개 순서(토큰 오름차순)대로. 화면에서 이 순서로 하나씩 뒤집으면 된다. */
  reveals: ShowdownReveal[]
}

export function judgeShowdown(
  entries: readonly ShowdownEntry[],
  community: readonly Card[],
  options: ShowdownOptions = {},
): ShowdownResult {
  const rules = options.rules ?? VARIANTS.texas
  const seats = options.seats ?? entries.length
  const expected = rules.dealt(4, seats)
  if (community.length !== expected) {
    throw new Error(`커뮤니티 카드는 ${expected}장이어야 한다: ${community.length}장 받음`)
  }

  // 같은 별 수(10인 규칙의 0 두 개)끼리는 순서가 없다. 더 낮은 별 수의 손보다만 세면 된다.
  const ordered = entries.slice().sort((a, b) => a.token - b.token)

  /**
   * 지금까지 나온 가장 센 손. 「근육」이 걸리면 같은 족보끼리의 우열이 뒤집히므로,
   * 값만이 아니라 그것이 근육의 손이었는지도 함께 들고 다녀야 한다.
   */
  let strongestSoFar: { value: HandValue; muscle: boolean } | null = null
  /** 지금 보고 있는 별 수 묶음 안에서 가장 센 손. 묶음이 끝나면 strongestSoFar 에 합친다. */
  let groupStrongest: { value: HandValue; muscle: boolean } | null = null
  let groupToken: number | null = null
  const reveals: ShowdownReveal[] = []

  for (const entry of ordered) {
    if (groupToken !== null && entry.token !== groupToken && groupStrongest) {
      if (strongestSoFar === null || compareWithMuscle(groupStrongest, strongestSoFar) > 0) strongestSoFar = groupStrongest
      groupStrongest = null
    }
    groupToken = entry.token
    // 사람마다 쓸 수 있는 공용이 다를 수 있다(바나나스플릿). 자르는 규칙은 표에 있다.
    const usable = rules.communityFor(community, entry.seat ?? 0, seats)
    const value = rules.evaluate(entry.hole, usable)
    const mine = { value, muscle: entry.playerId === options.muscleId }
    const diff = strongestSoFar === null ? 1 : compareWithMuscle(mine, strongestSoFar)
    const ok = diff >= 0
    if (groupStrongest === null || compareWithMuscle(mine, groupStrongest) > 0) groupStrongest = mine

    reveals.push({
      playerId: entry.playerId,
      token: entry.token,
      hole: entry.hole,
      value,
      description: describeHand(value),
      ok,
    })
  }

  return { success: reveals.every((r) => r.ok), reveals }
}

/** 족보가 같을 때만 근육이 끼어든다. 족보가 다르면 평소대로다. */
function compareWithMuscle(
  a: { value: HandValue; muscle: boolean },
  b: { value: HandValue; muscle: boolean },
): number {
  if (a.value.category === b.value.category && a.muscle !== b.muscle) return a.muscle ? 1 : -1
  return compareHands(a.value, b.value)
}
