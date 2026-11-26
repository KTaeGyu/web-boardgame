/** 도전자 11~17 — 공용 장수, 잔금, 만능열쇠, 통신두절, 조커. */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  CHALLENGES,
  HandCategory,
  JOKER_CARDS,
  TOKEN_LOCK_MS,
  VARIANTS,
  WILD_CARD,
  canPick,
  challengeFits,
  conflictsWith,
  evaluateSpecial,
  type Card,
  type ChallengeId,
  type PokerVariant,
} from '@the-gang/shared'
import { ExtraDealer } from '@the-gang/shared/extraDealer'
import { Game, type GameOptions } from '@the-gang/shared/engine'

function mulberry32(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

function gameWith(picked: ChallengeId[], options: { seed?: number; count?: number; variant?: PokerVariant } = {}) {
  let clock = 1_000_000
  const ids = Array.from({ length: options.count ?? 3 }, (_, i) => `p${i + 1}`)
  const game = new Game(
    'TEST',
    ids.map((id) => ({ id, nickname: id, connected: true })),
    {
      now: () => clock,
      rng: mulberry32(options.seed ?? 11),
      mode: 'custom',
      pickedChallenges: picked,
      variant: options.variant,
      autoConfirmMs: 0,
    },
  )
  return {
    game,
    ids,
    advance: () => {
      clock += TOKEN_LOCK_MS
    },
  }
}

type Ctx = ReturnType<typeof gameWith>

/** 조커를 고르는 사람이 있으면 조커가 아닌 첫 장을 고른다. */
function settleJokers(ctx: Ctx) {
  for (const id of ctx.ids) {
    for (let guard = 0; guard < 5; guard += 1) {
      const pick = ctx.game.jokerPickOf(id)
      if (!pick) break
      const index = pick.findIndex((card) => card[0] !== 'Z')
      assert.equal(ctx.game.pickJoker(id, Math.max(index, 0)).ok, true)
    }
  }
}

/** 한 라운드를 넘긴다. 통신두절에 걸린 사람의 토큰은 남이 집어 준다. */
function passRound(ctx: Ctx) {
  settleJokers(ctx)
  const view = ctx.game.view()
  ctx.ids.forEach((id, index) => {
    const token = index + 1
    const result =
      view.silencedId === id && view.round === 4
        ? ctx.game.assignToken(ctx.ids.find((other) => other !== id)!, token)
        : ctx.game.takeToken(id, token)
    assert.equal(result.ok, true, `${id} 의 ${token}번 — ${!result.ok ? result.message : ''}`)
    ctx.advance()
  })
  for (const id of ctx.ids) {
    if (ctx.game.view().silencedId === id && ctx.game.view().round === 4) continue
    const result = ctx.game.setReady(id, true)
    assert.equal(result.ok, true, `${id} 확정 — ${!result.ok ? result.message : ''}`)
  }
}

describe('카드 표', () => {
  it('11~17 이 모두 더미에 들어간다', () => {
    for (const id of [11, 12, 13, 14, 15, 16, 17] as const) assert.equal(CHALLENGES[id].ready, true)
  })

  it('부딪히는 짝은 서로를 잠근다', () => {
    assert.deepEqual(conflictsWith(11).sort(), [3, 7])
    assert.deepEqual(conflictsWith(15), [5])
    assert.equal(canPick(3, [11]), false)
    assert.equal(canPick(5, [15]), false)
    assert.equal(canPick(12, [11, 17]), true)
  })

  it('공용이 한 줄이 아닌 방식에서는 장수를 바꾸는 카드를 못 건다', () => {
    assert.equal(challengeFits(11, 'spots'), false)
    assert.equal(challengeFits(16, 'banana'), false)
    assert.equal(challengeFits(14, 'spots'), true)
    assert.equal(challengeFits(12, 'omaha'), true)
    const { game } = gameWith([11, 13], { variant: 'spots' })
    assert.deepEqual(game.view().challenges, [13])
  })

  it('고급 모드 더미는 방식에 안 맞는 카드를 뽑지 않는다', () => {
    const dealer = new ExtraDealer('advanced', mulberry32(1), [], [], { allowed: (id) => challengeFits(id, 'circle') })
    const seen = new Set<number>()
    for (let i = 0; i < 40; i += 1) for (const id of dealer.next(true).challenges) seen.add(id)
    for (const id of [11, 12, 16, 17]) assert.equal(seen.has(id), false, `${id} 가 나왔다`)
    assert.equal(seen.has(13), true)
  })

  it('마스터 시프의 두 장은 서로 부딪히지 않는다', () => {
    for (let seed = 1; seed < 60; seed += 1) {
      const dealer = new ExtraDealer('masterThief', mulberry32(seed))
      for (let i = 0; i < 12; i += 1) {
        const [a, b] = dealer.next(i === 0 ? null : true).challenges
        if (a !== undefined && b !== undefined) assert.equal(conflictsWith(a).includes(b), false, `${a}·${b}`)
      }
    }
  })
})

describe('공용 장수 — 역주행·불청객·불청객2', () => {
  function counts(picked: ChallengeId[]) {
    const ctx = gameWith(picked)
    const seen = [ctx.game.view().community.length]
    for (let round = 1; round < 4; round += 1) {
      passRound(ctx)
      seen.push(ctx.game.view().community.length)
    }
    return { seen, total: ctx.game.view().communityTotal }
  }

  it('역주행은 1 · 1 · 3 으로 연다', () => {
    assert.deepEqual(counts([11]), { seen: [0, 1, 2, 5], total: 5 })
  })

  it('불청객은 3라운드에 한 장 더', () => {
    assert.deepEqual(counts([12]), { seen: [0, 3, 5, 6], total: 6 })
  })

  it('불청객2는 4라운드에 한 장 더, 역주행과 함께면 2라운드에', () => {
    assert.deepEqual(counts([17]), { seen: [0, 3, 4, 6], total: 6 })
    assert.deepEqual(counts([11, 17]), { seen: [0, 2, 3, 6], total: 6 })
  })

  it('셋이 함께 걸려도 쇼다운까지 간다', () => {
    const ctx = gameWith([11, 12, 17])
    for (let round = 0; round < 4; round += 1) passRound(ctx)
    const view = ctx.game.view()
    assert.equal(view.community.length, 7)
    assert.ok(view.showdown, '쇼다운이 나왔다')
  })
})

describe('잔금', () => {
  it('한 장 덜 받고 2라운드에 나머지를 받는다', () => {
    const ctx = gameWith([13])
    assert.equal(ctx.game.handOf('p1')!.length, 1)
    assert.equal(ctx.game.view().holeCount, 1)
    passRound(ctx)
    assert.equal(ctx.game.handOf('p1')!.length, 2)
    assert.equal(ctx.game.view().holeCount, 2)
  })

  it('빠른 접근과 함께면 시작부터 다 받는다', () => {
    const ctx = gameWith([1, 13])
    assert.equal(ctx.game.view().round, 2)
    assert.equal(ctx.game.handOf('p1')!.length, 2)
  })
})

describe('만능열쇠 — 와일드카드', () => {
  const texas = VARIANTS.texas
  const c = (cards: string) => cards.split(' ') as Card[]

  it('가장 높은 족보로 쓰인다', () => {
    const { value, wildAs } = evaluateSpecial(texas, [WILD_CARD, 'As' as Card], c('Ks Qs Js 2d 3c'), [])
    assert.equal(value.category, HandCategory.StraightFlush)
    assert.equal(wildAs, 'Ts')
    assert.ok(value.cards.includes(WILD_CARD), '쓰인 카드에 와일드가 그대로 보인다')
  })

  it('이미 있는 카드로는 되지 않는다 — 같은 카드 두 장은 없다', () => {
    const { value } = evaluateSpecial(texas, [WILD_CARD, 'As' as Card], c('Ah Ad Ac 2d 3c'), [])
    assert.equal(value.category, HandCategory.FourOfAKind)
  })

  it('덱에 한 장이 섞여 있다', () => {
    const { game } = gameWith([14])
    const deck = (game as unknown as { deck: Card[] }).deck
    const hands = ['p1', 'p2', 'p3'].flatMap((id) => game.handOf(id)!)
    assert.equal(deck.length + hands.length + game.view().community.length, 53)
  })

  it('와일드가 걸린 판도 쇼다운까지 간다', () => {
    for (let seed = 1; seed < 15; seed += 1) {
      const ctx = gameWith([14], { seed })
      for (let round = 0; round < 4; round += 1) passRound(ctx)
      assert.ok(ctx.game.view().showdown)
    }
  })
})

describe('통신두절', () => {
  it('3라운드에 가장 큰 토큰을 쥔 사람은 4라운드에 아무것도 못 한다', () => {
    const ctx = gameWith([15])
    passRound(ctx)
    passRound(ctx)
    passRound(ctx)
    const view = ctx.game.view()
    assert.equal(view.round, 4)
    assert.equal(view.silencedId, 'p3', '3라운드 3번 토큰')
    assert.equal(ctx.game.isSilenced('p3'), true)
    assert.equal(ctx.game.takeToken('p3', 1).ok, false)
    assert.equal(ctx.game.assignToken('p3', 1).ok, false, '스스로는 못 정한다')

    assert.equal(ctx.game.assignToken('p1', 2).ok, true)
    ctx.advance()
    assert.equal(ctx.game.view().players.find((p) => p.id === 'p3')!.currentToken, 2)
    assert.equal(ctx.game.takeToken('p1', 1).ok, true)
    ctx.advance()
    assert.equal(ctx.game.takeToken('p2', 3).ok, true)
    ctx.advance()
    assert.equal(ctx.game.setReady('p3', true).ok, false)
    assert.equal(ctx.game.setReady('p1', true).ok, true)
    assert.equal(ctx.game.setReady('p2', true).ok, true)
    assert.ok(ctx.game.view().showdown, '말 못 하는 사람을 기다리지 않는다')
  })

  it('3라운드 전에는 아무도 안 걸린다', () => {
    const ctx = gameWith([15])
    passRound(ctx)
    assert.equal(ctx.game.view().silencedId, null)
    assert.equal(ctx.game.isSilenced('p3'), false)
  })
})

describe('조커', () => {
  const texas = VARIANTS.texas
  const c = (cards: string) => cards.split(' ') as Card[]

  it('겹친 자리에서는 각자 유리한 한 장을 쓴다', () => {
    // 2번 자리에 2d 밑에 Ts 가 겹쳐 있다 — Ts 를 고르면 로열이다.
    const stacked = [{ at: 1, cards: c('Ts') }]
    const { value } = evaluateSpecial(texas, c('As Ks'), c('Qs 2d Js 3c 4h'), stacked)
    assert.equal(value.category, HandCategory.StraightFlush)
  })

  it('손에 들어온 조커는 두 장을 뽑아 하나로 바꾼다', () => {
    const ctx = gameWith([16])
    const seat = (ctx.game as unknown as { seats: { id: string; hole: Card[] }[] }).seats[0]
    seat.hole = [JOKER_CARDS[0], seat.hole[1]]
    const view = ctx.game.view()
    assert.deepEqual(view.jokerPicking, ['p1'])
    assert.equal(ctx.game.handOf('p1')!.length, 1, '조커는 버려졌다')
    assert.ok(view.announcements.some((a) => a.playerId === 'p1'), '조커를 받았다고 모두에게 알린다')

    const pick = ctx.game.jokerPickOf('p1')!
    assert.equal(pick.length, 2)
    const index = pick.findIndex((card) => card[0] !== 'Z')
    assert.equal(ctx.game.pickJoker('p1', index).ok, true)
    assert.equal(ctx.game.handOf('p1')!.length, 2)
    assert.deepEqual(ctx.game.view().jokerPicking, [])
  })

  it('조커를 고르는 동안에는 확정할 수 없다', () => {
    const ctx = gameWith([16])
    const seat = (ctx.game as unknown as { seats: { hole: Card[] }[] }).seats[1]
    seat.hole = [JOKER_CARDS[1], seat.hole[1]]
    ctx.game.view()
    ctx.ids.forEach((id, index) => {
      ctx.game.takeToken(id, index + 1)
      ctx.advance()
    })
    assert.equal(ctx.game.setReady('p1', true).ok, false)
  })

  it('공용에 조커가 나오면 그 자리에 두 장이 겹친다', () => {
    const ctx = gameWith([16])
    const inner = ctx.game as unknown as { deck: Card[]; community: Card[]; placeCommunity: () => void }
    // draw 는 맨 뒤에서 꺼낸다.
    inner.deck.push('2c' as Card, '9h' as Card, JOKER_CARDS[0])
    inner.placeCommunity()
    const view = ctx.game.view()
    assert.equal(view.community.at(-1), '9h')
    assert.deepEqual(view.stacked.at(-1), { at: view.community.length - 1, cards: ['2c'] })
  })

  it('조커가 걸린 판도 쇼다운까지 간다', () => {
    for (let seed = 1; seed < 25; seed += 1) {
      const ctx = gameWith([16, 14], { seed })
      for (let round = 0; round < 4; round += 1) passRound(ctx)
      assert.ok(ctx.game.view().showdown)
    }
  })
})

describe('공식 조커 모듈(방 설정)', () => {
  const deckOf = (options: GameOptions) => {
    const game = new Game('TEST', ['a', 'b', 'c'].map((id) => ({ id, nickname: id, connected: true })), {
      rng: mulberry32(2),
      autoConfirmMs: 0,
      ...options,
    })
    const inner = game as unknown as { deck: Card[]; seats: { hole: Card[] }[] }
    return [...inner.deck, ...inner.seats.flatMap((s) => s.hole)]
  }

  it('켜면 도전자 없이도 덱에 조커 둘이 섞인다', () => {
    const cards = deckOf({ mode: 'basic', jokers: true })
    assert.equal(cards.filter((c) => JOKER_CARDS.includes(c as never)).length, 2)
    assert.equal(deckOf({ mode: 'basic' }).some((c) => c[0] === 'Z'), false)
  })

  it('공용이 한 줄이 아니면 켜도 섞이지 않는다', () => {
    assert.equal(deckOf({ mode: 'basic', jokers: true, variant: 'banana' }).some((c) => c[0] === 'Z'), false)
  })
})
