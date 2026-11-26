/**
 * 포커 핸드 평가.
 *
 * 더 갱의 쇼다운은 "앞사람보다 같거나 강하면 통과"이므로, 평가 결과는
 * 우열뿐 아니라 "완전히 같음"까지 구분할 수 있어야 한다. 그래서 족보 이름이
 * 아니라 사전식으로 비교 가능한 숫자 배열(score)을 돌려준다.
 * score 가 완전히 일치하면 그것이 룰북의 true tie 다.
 */

import { type Card, rankLabel, rankValueOf, rankValueOf as rankValue, suitOf } from './cards.ts'

/** 숫자가 클수록 강하다. 로열 스트레이트 플러시는 별도 카테고리가 아니라 A탑 스트레이트 플러시다. */
export const HandCategory = {
  HighCard: 0,
  Pair: 1,
  TwoPair: 2,
  ThreeOfAKind: 3,
  Straight: 4,
  Flush: 5,
  FullHouse: 6,
  FourOfAKind: 7,
  StraightFlush: 8,
} as const

export type HandCategory = (typeof HandCategory)[keyof typeof HandCategory]

export const CATEGORY_LABEL: Record<HandCategory, string> = {
  [HandCategory.HighCard]: '하이카드',
  [HandCategory.Pair]: '원 페어',
  [HandCategory.TwoPair]: '투 페어',
  [HandCategory.ThreeOfAKind]: '트리플',
  [HandCategory.Straight]: '스트레이트',
  [HandCategory.Flush]: '플러시',
  [HandCategory.FullHouse]: '풀하우스',
  [HandCategory.FourOfAKind]: '포카드',
  [HandCategory.StraightFlush]: '스트레이트 플러시',
}

export interface HandValue {
  category: HandCategory
  /** [카테고리, 타이브레이커...] 사전식 비교용. 길이는 카테고리마다 다르지만 같은 카테고리끼리는 항상 같다. */
  score: number[]
  /** 실제로 쓰인 5장. 쇼다운 화면에서 강조 표시하는 데 쓴다. */
  cards: Card[]
  label: string
}

const WHEEL = [14, 5, 4, 3, 2] // A2345 는 A 를 1 로 보아 탑이 5 다.

/** 내림차순 랭크값 5개가 스트레이트면 탑 랭크를, 아니면 null 을 준다. */
function straightTop(descRanks: number[]): number | null {
  if (descRanks.length !== 5) return null
  if (new Set(descRanks).size !== 5) return null
  if (descRanks.every((r, i) => r === WHEEL[i])) return 5
  return descRanks[0] - descRanks[4] === 4 ? descRanks[0] : null
}

/** 정확히 5장짜리 핸드를 평가한다. */
export function evaluateFive(hand: readonly Card[]): HandValue {
  if (hand.length !== 5) throw new Error(`5장이어야 한다: ${hand.length}장 받음`)

  const values = hand.map(rankValueOf).sort((a, b) => b - a)
  const isFlush = new Set(hand.map(suitOf)).size === 1
  const top = straightTop(values)

  // 같은 랭크끼리 묶어 (개수, 랭크) 내림차순 정렬. 포카드/풀하우스/페어류가 전부 여기서 갈린다.
  const counts = new Map<number, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  const groups = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0] - a[0])
    .map(([rank, count]) => ({ rank, count }))
  const shape = groups.map((g) => g.count).join('')
  const byGroup = groups.map((g) => g.rank)

  const build = (category: HandCategory, tiebreak: number[]): HandValue => ({
    category,
    score: [category, ...tiebreak],
    cards: hand.slice(),
    label: CATEGORY_LABEL[category],
  })

  if (isFlush && top !== null) return build(HandCategory.StraightFlush, [top])
  // 「잭」 카드가 진짜 J 넷과 만나면 같은 랭크가 다섯 장이 된다.
  // 룰북대로 J 포카드에 J 키커로 친다.
  if (shape === '5') return build(HandCategory.FourOfAKind, [byGroup[0], byGroup[0]])
  if (shape === '41') return build(HandCategory.FourOfAKind, byGroup)
  if (shape === '32') return build(HandCategory.FullHouse, byGroup)
  if (isFlush) return build(HandCategory.Flush, values)
  if (top !== null) return build(HandCategory.Straight, [top])
  if (shape === '311') return build(HandCategory.ThreeOfAKind, byGroup)
  if (shape === '221') return build(HandCategory.TwoPair, byGroup)
  if (shape === '2111') return build(HandCategory.Pair, byGroup)
  return build(HandCategory.HighCard, values)
}

/** 사전식 비교. a 가 강하면 양수, 약하면 음수, 완전히 같으면 0(= true tie). */
export function compareHands(a: HandValue, b: HandValue): number {
  const len = Math.max(a.score.length, b.score.length)
  for (let i = 0; i < len; i++) {
    const diff = (a.score[i] ?? 0) - (b.score[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** C(n,5) 조합을 전부 훑는다. 7장이면 21가지뿐이라 최적화보다 명확함을 택했다. */
function* fiveCardCombos(cards: readonly Card[]): Generator<Card[]> {
  const n = cards.length
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++)
            yield [cards[a], cards[b], cards[c], cards[d], cards[e]]
}

/** k 장짜리 조합을 모두. 장수가 적어 나이브해도 된다 — 가장 큰 경우가 C(9,5)=126 이다. */
export function* combinations<T>(items: readonly T[], k: number): Generator<T[]> {
  if (k === 0) {
    yield []
    return
  }
  for (let i = 0; i <= items.length - k; i++) {
    for (const rest of combinations(items.slice(i + 1), k - 1)) yield [items[i], ...rest]
  }
}

/** 받은 카드 전부 중 최선의 5장. 홀카드를 반드시 써야 한다는 제약은 없다(텍사스·바나나스플릿). */
export function evaluateBest(cards: readonly Card[]): HandValue {
  if (cards.length < 5) throw new Error(`최소 5장이 필요하다: ${cards.length}장 받음`)
  let best: HandValue | null = null
  for (const combo of fiveCardCombos(cards)) {
    const value = evaluateFive(combo)
    if (best === null || compareHands(value, best) > 0) best = value
  }
  return best!
}

export function evaluateHoleAndCommunity(hole: readonly Card[], community: readonly Card[]): HandValue {
  return evaluateBest([...hole, ...community])
}

/**
 * 오마하 — **홀카드에서 정확히 2장, 공용에서 정확히 3장.**
 *
 * 이 제약이 오마하의 전부다. 손에 A 가 넉 장 있어도 두 장만 쓸 수 있고, 공용에
 * 플러시가 완성돼 있어도 내 손에 같은 무늬 두 장이 없으면 그 플러시는 내 것이 아니다.
 * 텍사스의 「일곱 장 중 최선의 다섯 장」과는 답이 다르므로 평가기를 따로 둔다.
 *
 * 「보안 카메라」로 홀이 한 장 늘어도 **고르는 수는 여전히 둘**이다.
 * 세는 양은 C(홀,2) × C(5,3) — 홀 5장이어도 100번이라 눈에 띄지 않는다.
 */
export function evaluateOmaha(hole: readonly Card[], community: readonly Card[]): HandValue {
  if (hole.length < 2) throw new Error(`홀카드가 두 장은 있어야 한다: ${hole.length}장 받음`)
  if (community.length < 3) throw new Error(`공용 카드가 세 장은 있어야 한다: ${community.length}장 받음`)

  let best: HandValue | null = null
  for (const two of combinations(hole, 2)) {
    for (const three of combinations(community, 3)) {
      const value = evaluateFive([...two, ...three])
      if (best === null || compareHands(value, best) > 0) best = value
    }
  }
  return best!
}

/**
 * 사람이 읽는 족보 이름. `이름(인자)` 형태로 통일한다.
 *
 * 인자는 그 족보를 결정지은 숫자다 — 투 페어는 높은 쪽부터, 풀하우스는
 * 트리플이 먼저다. 로열은 인자가 없어도 무엇인지 분명하다.
 */
export function describeHand(value: HandValue): string {
  const name = rankLabel
  const [, ...tb] = value.score
  const label = CATEGORY_LABEL[value.category]

  switch (value.category) {
    case HandCategory.StraightFlush:
      return tb[0] === 14 ? '로열 스트레이트 플러시' : `${label}(${name(tb[0])})`
    case HandCategory.FullHouse:
    case HandCategory.TwoPair:
      return `${label}(${name(tb[0])}, ${name(tb[1])})`
    default:
      // 나머지는 최상위 숫자 하나로 충분하다. 플러시와 스트레이트는 탑 카드다.
      return `${label}(${name(tb[0])})`
  }
}

export interface Holding {
  description: string
  /** 족보 이름만. 「원 페어」까지고 무슨 페어인지는 담지 않는다. */
  name: string
  /** 그 족보를 이루는 카드들. 화면에서 어떤 조합인지 짚어 보여주는 데 쓴다. */
  used: Card[]
}

/**
 * 지금 손에 잡힌 최선의 족보와, 그것을 이루는 카드들. 카드가 몇 장이든 답한다.
 *
 * 프리플롭에는 홀카드 두 장뿐이라 5장 평가기를 쓸 수 없다. 그때도
 * "원 페어인지 하이카드인지"는 말할 수 있어야 해서 따로 센다.
 */
export function bestHolding(cards: readonly Card[]): Holding | null {
  if (cards.length < 2) return null
  if (cards.length >= 5) {
    const value = evaluateBest(cards)
    return { description: describeHand(value), name: CATEGORY_LABEL[value.category], used: value.cards }
  }

  const name = rankLabel
  const byRank = new Map<number, Card[]>()
  for (const card of cards) {
    const rank = rankValueOf(card)
    byRank.set(rank, [...(byRank.get(rank) ?? []), card])
  }
  const groups = [...byRank.entries()]
    .map(([rank, members]) => ({ rank, members }))
    .sort((a, b) => b.members.length - a.members.length || b.rank - a.rank)

  const [first, second] = groups
  const label = (category: HandCategory) => CATEGORY_LABEL[category]

  const made = (category: HandCategory, args: number[], used: Card[]): Holding => ({
    description: `${label(category)}(${args.map(name).join(', ')})`,
    name: label(category),
    used,
  })

  if (first.members.length === 4) return made(HandCategory.FourOfAKind, [first.rank], first.members)
  if (first.members.length === 3) return made(HandCategory.ThreeOfAKind, [first.rank], first.members)
  if (first.members.length === 2 && second?.members.length === 2) {
    return made(HandCategory.TwoPair, [first.rank, second.rank], [...first.members, ...second.members])
  }
  if (first.members.length === 2) return made(HandCategory.Pair, [first.rank], first.members)

  const top = groups.reduce((best, group) => (group.rank > best.rank ? group : best))
  return made(HandCategory.HighCard, [top.rank], top.members)
}

/** 이름만 필요할 때. */
export function describeHolding(cards: readonly Card[]): string | null {
  return bestHolding(cards)?.description ?? null
}

/**
 * 사람이 읽기 좋은 차례로 늘어놓는다.
 *
 * 족보를 이룬 카드가 앞에 선다 — 같은 숫자가 여럿이면 그것이 이 손이 센 이유이고,
 * 뒤의 것은 키커라 큰 것부터 읽는 편이 빠르다. 판정에는 영향이 없다.
 * 서버가 고른 다섯 장은 딜 순서 그대로라, 무엇이 짝이었는지 눈으로 세어야 했다.
 *
 * 휠(A2345)만 예외다. 여기서 A 는 1처럼 쓰이므로 맨 뒤에 세운다 —
 * 앞에 두면 「A 로 시작하는 다섯 장」으로 읽혀 무엇이 이어졌는지가 흐려진다.
 */
export function orderForReading(cards: readonly Card[]): Card[] {
  // 만능열쇠의 와일드카드(W*)는 숫자가 없다 — 맨 앞에 세운다.
  const rankValueOf = (card: Card) => (card[0] === 'W' ? 15 : rankValue(card))
  const count = new Map<number, number>()
  for (const card of cards) {
    const rank = rankValueOf(card)
    count.set(rank, (count.get(rank) ?? 0) + 1)
  }

  const wheel = count.size === 5 && [14, 5, 4, 3, 2].every((rank) => count.has(rank))

  return [...cards].sort((a, b) => {
    const left = rankValueOf(a)
    const right = rankValueOf(b)
    const pairedLeft = count.get(left) ?? 0
    const pairedRight = count.get(right) ?? 0
    if (pairedLeft !== pairedRight) return pairedRight - pairedLeft
    if (wheel && left !== right && (left === 14 || right === 14)) return left === 14 ? 1 : -1
    return right - left
  })
}
