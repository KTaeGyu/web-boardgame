/**
 * 도전자 11~17 이 판을 바꾸는 자리 — 공용 장수, 와일드카드(만능열쇠), 겹친 공용(조커).
 *
 * 변형 표(`VARIANTS`)는 그대로 두고 그 위에 씌운다. 판(engine)과 화면이 같은 씌우개를
 * 거쳐야 쇼다운·스캔·「지금 내 손」이 같은 답을 한다.
 */

import { freshDeck, type Card } from './cards.ts'
import { ROW_ONLY_CHALLENGES, type ChallengeId } from './extraCards.ts'
import { CATEGORY_LABEL, compareHands, type HandValue, type Holding } from './handEval.ts'
import type { GameView, Round, Stacked } from './game.ts'
import type { PokerVariant } from './protocol.ts'
import { VARIANTS, type VariantRules } from './variants.ts'

/** 만능열쇠가 덱에 넣는 와일드카드. 랭크 표에 없는 글자라 평가기에 그대로 넣으면 안 된다. */
export const WILD_CARD = 'W*' as Card
/** 조커 두 장. 손에도 판에도 남지 않는다 — 나오는 즉시 다른 카드로 바뀐다. */
export const JOKER_CARDS = ['Za', 'Zb'] as unknown as Card[]

export const isWild = (card: Card): boolean => card === WILD_CARD
export const isJoker = (card: Card): boolean => card[0] === 'Z'

/** 이 포커 방식에서 이 도전자를 걸 수 있는가. */
export function challengeFits(challenge: ChallengeId, variant: PokerVariant): boolean {
  const rules = VARIANTS[variant]
  // 장수를 바꾸는 카드는 공용이 한 줄로 차례차례 깔리는 방식에서만 뜻이 있다.
  return (rules.layout === 'row' && !rules.changeVote) || !ROW_ONLY_CHALLENGES.includes(challenge)
}

/** 역주행 — 플롭·턴·리버가 뒤집혀 1 · 1 · 3. */
const REVERSED: Record<Round, number> = { 1: 0, 2: 1, 3: 2, 4: 5 }

/** 그 라운드가 시작될 때 깔려 있어야 할 공용 장수. 한 줄 공용이 아니면 변형 표 그대로다. */
export function dealtWith(rules: VariantRules, challenges: readonly ChallengeId[]) {
  return (round: Round, seats: number): number => {
    if (rules.layout !== 'row') return rules.dealt(round, seats)
    const has = (id: ChallengeId) => challenges.includes(id)
    let count = has(11) ? REVERSED[round] : rules.dealt(round, seats)
    if (has(12) && round >= 3) count += 1
    if (has(17) && round >= (has(11) ? 2 : 4)) count += 1
    return count
  }
}

interface World {
  hole: Card[]
  community: Card[]
  /** 와일드카드가 무엇이 되었나. 없으면 null. */
  wildAs: Card | null
}

/** 겹친 자리마다 한 장씩 고르는 모든 경우. 조커가 둘이어도 3 × 3 = 9 가지다. */
function stackChoices(community: readonly Card[], stacked: readonly Stacked[]): Card[][] {
  let worlds: Card[][] = [[...community]]
  for (const stack of stacked) {
    if (stack.at >= community.length) continue
    const options = [community[stack.at], ...stack.cards]
    worlds = worlds.flatMap((world) =>
      options.map((card) => {
        const next = [...world]
        next[stack.at] = card
        return next
      }),
    )
  }
  return worlds
}

/**
 * 와일드카드를 나머지 카드로 하나씩 바꿔 본다.
 *
 * 내가 쓸 수 있는 카드와 겹치는 것은 빼 — 같은 카드 두 장으로 플러시나 파이브카드가
 * 생기지 않게 한다. 「가장 높은 족보」는 이 안에서 고른다.
 */
function* worldsOf(hole: readonly Card[], community: readonly Card[], stacked: readonly Stacked[]): Generator<World> {
  const all = [...hole, ...community, ...stacked.flatMap((stack) => stack.cards)]
  for (const board of stackChoices(community, stacked)) {
    const inHole = hole.findIndex(isWild)
    const inBoard = board.findIndex(isWild)
    if (inHole < 0 && inBoard < 0) {
      yield { hole: [...hole], community: board, wildAs: null }
      continue
    }
    for (const card of freshDeck()) {
      if (all.includes(card)) continue
      const h = [...hole]
      const b = [...board]
      if (inHole >= 0) h[inHole] = card
      else b[inBoard] = card
      yield { hole: h, community: b, wildAs: card }
    }
  }
}

const backToWild = (cards: Card[], wildAs: Card | null): Card[] =>
  wildAs === null ? cards : cards.map((card) => (card === wildAs ? WILD_CARD : card))

/** 와일드카드가 무엇이 되었는지까지 함께 돌려주는 판정. 스캔(숫자 맞히기)이 쓴다. */
export function evaluateSpecial(
  rules: VariantRules,
  hole: readonly Card[],
  community: readonly Card[],
  stacked: readonly Stacked[],
): { value: HandValue; wildAs: Card | null } {
  let best: { value: HandValue; wildAs: Card | null } | null = null
  for (const world of worldsOf(hole, community, stacked)) {
    const value = rules.evaluate(world.hole, world.community)
    if (best === null || compareHands(value, best.value) > 0) best = { value, wildAs: world.wildAs }
  }
  if (!best) throw new Error('판정할 경우가 하나도 없다')
  return { value: { ...best.value, cards: backToWild(best.value.cards, best.wildAs) }, wildAs: best.wildAs }
}

const CATEGORY_ORDER = Object.values(CATEGORY_LABEL)

/** 라운드 도중의 「지금 내 손」. 판정할 수 있으면 판정으로, 아니면 족보 이름의 높낮이로 고른다. */
function holdingSpecial(
  rules: VariantRules,
  hole: readonly Card[],
  community: readonly Card[],
  stacked: readonly Stacked[],
): Holding | null {
  let best: { holding: Holding; value: HandValue | null; wildAs: Card | null } | null = null
  for (const world of worldsOf(hole, community, stacked)) {
    const holding = rules.holding(world.hole, world.community)
    if (!holding) continue
    let value: HandValue | null = null
    try {
      value = rules.evaluate(world.hole, world.community)
    } catch {
      value = null
    }
    const better =
      best === null ||
      (value && best.value
        ? compareHands(value, best.value) > 0
        : CATEGORY_ORDER.indexOf(holding.name) > CATEGORY_ORDER.indexOf(best.holding.name))
    if (better) best = { holding, value, wildAs: world.wildAs }
  }
  if (!best) return null
  return { ...best.holding, used: backToWild(best.holding.used, best.wildAs) }
}

/**
 * 변형 표에 도전자 11~17 을 씌운다.
 *
 * 와일드도 겹친 자리도 없으면 원래 함수를 그대로 부른다 — 카드가 안 걸린 판의 답과
 * 비용이 예전과 같아야 한다.
 */
export function specialRules(
  rules: VariantRules,
  challenges: () => readonly ChallengeId[],
  stacked: () => readonly Stacked[],
): VariantRules {
  const plain = (hole: readonly Card[], community: readonly Card[]) =>
    stacked().length === 0 && !hole.some(isWild) && !community.some(isWild)
  return {
    ...rules,
    dealt: (round, seats) => dealtWith(rules, challenges())(round, seats),
    evaluate: (hole, community) =>
      plain(hole, community) ? rules.evaluate(hole, community) : evaluateSpecial(rules, hole, community, stacked()).value,
    holding: (hole, community) =>
      plain(hole, community) ? rules.holding(hole, community) : holdingSpecial(rules, hole, community, stacked()),
  }
}

/** 화면이 공개 상태만 들고 같은 판정을 하도록. */
export function rulesForView(view: GameView): VariantRules {
  return specialRules(
    VARIANTS[view.variant],
    () => view.challenges,
    () => view.stacked ?? [],
  )
}
