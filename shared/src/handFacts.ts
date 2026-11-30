/**
 * 해결사가 모두에게 밝힌 「손에 대한 사실」. 화면 문구와 따로 값으로 싣는다 —
 * 엔진이 알림을 만들 때와 봇이 그 알림을 읽을 때 같은 셈을 써야 어긋나지 않는다.
 */

import { rankOf, rankValueOf, type Card } from './cards.ts'
import { isJoker, isWild } from './deluxe.ts'
import type { VariantRules } from './variants.ts'

/** `id` 는 그 사실의 주인이다(두뇌는 물음을 받은 사람). */
export type HandFact =
  | { kind: 'faces'; id: string; count: number }
  | { kind: 'sum'; id: string; total: number }
  | { kind: 'holding'; id: string; name: string; community: Card[] }
  | { kind: 'rankCount'; id: string; rank: number; count: number }

const FACES = new Set(['J', 'Q', 'K'])

/** 투자자 — 그림카드(J·Q·K) 수. */
export function faceCount(hole: readonly Card[]): number {
  return hole.filter((card) => FACES.has(rankOf(card))).length
}

/** 계산가 — 2~10 은 그대로, J·Q·K 는 10, A 는 11. 와일드·조커는 빼고 센다. */
export function cardSum(hole: readonly Card[]): number {
  return hole.reduce((total, card) => {
    if (isWild(card) || isJoker(card)) return total
    const value = rankValueOf(card)
    return total + (value === 14 ? 11 : Math.min(value, 10))
  }, 0)
}

/** 두뇌 — 그 숫자를 몇 장 가졌나. */
export function rankCount(hole: readonly Card[], rank: number): number {
  return hole.filter((card) => rankValueOf(card) === rank).length
}

/** 이 손이 그 사실과 맞는가. */
export function fitsFact(fact: HandFact, hole: readonly Card[], rules: VariantRules): boolean {
  switch (fact.kind) {
    case 'faces':
      return faceCount(hole) === fact.count
    case 'sum':
      return cardSum(hole) === fact.total
    case 'rankCount':
      return rankCount(hole, fact.rank) === fact.count
    case 'holding':
      return (rules.holding(hole, fact.community)?.name ?? '알 수 없음') === fact.name
  }
}
