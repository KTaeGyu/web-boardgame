/** 봇의 머리 — 자리 하나의 정보만으로 판단한다. */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { VARIANTS, cardSum, faceCount, rankCount, type Card, type GameView } from '@the-gang/shared'
import { BotBrain } from '../src/bot.ts'
import { Game } from '../src/engine.ts'
import { applyBotAction, askBot } from '../src/botSeat.ts'
import { mulberry32, playOne, rate } from './botPlay.ts'

function freshView(): GameView {
  const game = new Game(
    'BOT',
    ['b1', 'b2', 'b3'].map((id) => ({ id, nickname: id, connected: true })),
    { mode: 'basic', rng: mulberry32(7), lockMs: 0, autoConfirmMs: 0 },
  )
  return game.view()
}

/** 2라운드 화면을 지어낸다. 지난 라운드에 b2·b3 가 쥐었던 번호만 다르다. */
function flopView(signals: [number, number]): GameView {
  const view = freshView()
  return {
    ...view,
    round: 2,
    community: ['2c', '7d', 'Ks'] as Card[],
    players: view.players.map((player) =>
      player.id === 'b1' ? player : { ...player, history: [player.id === 'b2' ? signals[0] : signals[1]] },
    ),
  }
}

const decideOnce = (view: GameView, hole: string[], seed = 1) =>
  new BotBrain('b1', 'hard', mulberry32(seed)).decide(view, hole as Card[])

describe('봇 — 내 자리 어림', () => {
  it('센 손은 높은 번호를, 약한 손은 낮은 번호를 노린다', () => {
    assert.deepEqual(decideOnce(freshView(), ['As', 'Ah']), { kind: 'take', token: 3 })
    assert.deepEqual(decideOnce(freshView(), ['7c', '2d']), { kind: 'take', token: 1 })
  })

  it('남이 쥐었던 번호를 읽는다 — 둘 다 셌으면 내려가고, 둘 다 약했으면 올라간다', () => {
    // 7 원 페어(키커 6). 혼자서는 가운데쯤이다.
    const hole = ['7h', '6s']
    for (const seed of [1, 2, 3]) {
      const underdog = decideOnce(flopView([3, 2]), hole, seed)
      const leader = decideOnce(flopView([2, 1]), hole, seed)
      assert.equal(underdog?.kind, 'take')
      assert.equal(leader?.kind, 'take')
      const low = underdog?.kind === 'take' ? underdog.token : 0
      const high = leader?.kind === 'take' ? leader.token : 0
      assert.ok(low < high, `둘 다 셌을 때 ${low} · 약했을 때 ${high}`)
    }
  })
})

describe('봇 — 정보 경계', () => {
  it('남의 손패가 화면에 실려 있어도 판단이 같다 — 보지 않는다', () => {
    const view = flopView([2, 1])
    const leaked: GameView = {
      ...view,
      players: view.players.map((player) => (player.id === 'b1' ? player : { ...player, hole: ['As', 'Ad'] as Card[] })),
    }
    for (const seed of [1, 2, 3]) {
      assert.deepEqual(decideOnce(view, ['Qh', 'Jh'], seed), decideOnce(leaked, ['Qh', 'Jh'], seed))
    }
  })

  it('확정한 사람의 토큰은 뺏지 않는다', () => {
    const view = freshView()
    const crafted: GameView = {
      ...view,
      centerTokens: [1, 2],
      players: view.players.map((player) => (player.id === 'b2' ? { ...player, currentToken: 3, ready: true } : player)),
    }
    const action = decideOnce(crafted, ['As', 'Ah'])
    assert.equal(action?.kind, 'take')
    assert.notEqual(action?.kind === 'take' && action.token, 3)
  })
})

describe('봇 — 생각 보이기', () => {
  it('남마다 쥔 번호와 읽은 것을 말하고, 제 패 이야기는 하지 않는다', () => {
    const brain = new BotBrain('b1', 'hard', mulberry32(1))
    const view = flopView([3, 1])
    assert.equal(brain.explain(view), null, '아직 생각한 적이 없다')
    brain.decide(view, ['7h', '6s'] as Card[])
    const text = brain.explain(view)!
    const lines = text.split('\n')
    // 1라운드 신호는 공용 카드가 깔리면 흐려진다. 방향만 본다.
    assert.match(lines[0], /^· b2: 1라운드 3번 → (센|중간쯤으로) /)
    assert.match(lines[1], /^· b3: 1라운드 1번 → (약한|중간쯤으로) /)
    assert.doesNotMatch(text, /7h|6s|페어|하이카드|내 패/)
  })

  it('쥔 번호가 없는 사람은 모르겠다고 한다', () => {
    const brain = new BotBrain('b1', 'hard', mulberry32(1))
    const view = freshView()
    brain.decide(view, ['As', 'Ah'] as Card[])
    assert.match(brain.explain(view)!, /b2: 아직 쥔 번호가 없어 모르겠어요/)
  })
})

describe('봇 — 사람 버릇 배우기', () => {
  /** 판이 끝난 화면. b2 가 센 패(A 트리플)를 쥐고도 늘 1번을 쥐었다. */
  function shyShowdown(heist: number): GameView {
    const view = freshView()
    return {
      ...view,
      heist,
      phase: 'showdown',
      community: ['Ac', '7d', 'Ks', '4h', '9c'] as Card[],
      players: view.players.map((player) =>
        player.id === 'b2' ? { ...player, hole: ['As', 'Ad'] as Card[], history: [1, 1, 1, 1] } : player,
      ),
    }
  }

  const oddsOf = (brain: BotBrain, view: GameView, hole: string[]) =>
    (brain as unknown as { weakerOdds: (v: GameView, h: Card[]) => Map<string, number> }).weakerOdds(view, hole as Card[])

  it('늘 낮게 쥐던 사람의 낮은 번호를 다음 판부터 세게 읽는다', () => {
    const fresh = new BotBrain('b1', 'hard', mulberry32(4))
    const learned = new BotBrain('b1', 'hard', mulberry32(4))
    for (const heist of [1, 2, 3]) {
      assert.deepEqual(learned.decide(shyShowdown(heist), ['2c', '3d']), { kind: 'continue' })
    }
    const next = { ...flopView([1, 2]), heist: 4 }
    const hole = ['7h', '6s']
    fresh.decide(next, hole as Card[])
    learned.decide(next, hole as Card[])
    const before = oddsOf(fresh, next, hole).get('b2')!
    const after = oddsOf(learned, next, hole).get('b2')!
    assert.ok(after < before - 0.1, `b2 가 나보다 약할 확률 ${before.toFixed(2)} → ${after.toFixed(2)}`)
  })
})

describe('봇 — 규칙 변형', () => {
  it('퇴장 칩은 모두가 토큰을 쥐었는데 남아 있으면 집는다 — 판이 멈추지 않게', () => {
    const view = freshView()
    const crafted: GameView = {
      ...view,
      round: 4,
      community: ['2c', '7d', 'Ks', '4h', '9c'] as Card[],
      centerTokens: [],
      exitChips: [{ id: 1, holder: null, locked: false }],
      canConfirm: false,
      players: view.players.map((player, index) => ({ ...player, currentToken: index + 1, history: [index + 1, index + 1, index + 1] })),
    }
    const brain = new BotBrain('b1', 'easy', mulberry32(1))
    let action = brain.decide(crafted, ['2d', '3h'] as Card[])
    for (let i = 0; i < 5 && action?.kind !== 'exit'; i += 1) action = brain.decide(crafted, ['2d', '3h'] as Card[])
    assert.deepEqual(action, { kind: 'exit', id: 1 })
  })

  it('「통신두절」인 사람에게는 지난 라운드 번호에 가까운 토큰을 쥐여 준다', () => {
    const view = freshView()
    const crafted: GameView = {
      ...view,
      round: 4,
      community: ['2c', '7d', 'Ks', '4h', '9c'] as Card[],
      silencedId: 'b3',
      centerTokens: [1, 3],
      players: view.players.map((player) =>
        player.id === 'b3' ? { ...player, history: [3, 3, 3] } : player.id === 'b2' ? { ...player, currentToken: 2 } : player,
      ),
    }
    assert.deepEqual(decideOnce(crafted, ['7h', '6s']), { kind: 'assign', token: 3 })
  })

  it('변화 투표는 가장 낮은 공용 카드에 — 봇끼리 같은 잣대라 한 장으로 모인다', () => {
    const view = freshView()
    const crafted: GameView = {
      ...view,
      round: 2,
      community: ['Kc', '7d', '3s', '9h', 'Ac'] as Card[],
      changeVote: { open: true, voted: [], replaced: [] },
    }
    assert.deepEqual(decideOnce(crafted, ['7h', '6s']), { kind: 'voteChange', index: 2 })
  })

  it('스캔은 남이 낸 표로 모은다 — 다 같아야 정해진다', () => {
    const view = freshView()
    const crafted: GameView = {
      ...view,
      phase: 'scanning',
      community: ['2c', '7d', 'Ks', '4h', '9c'] as Card[],
      scan: { targetId: 'b3', questions: [{ kind: 'rank', votes: [{ playerId: 'b2', value: 11 }], decided: null, correct: null }] },
    }
    assert.deepEqual(decideOnce(crafted, ['7h', '6s']), { kind: 'scan', question: 'rank', value: 11 })
    const target = new BotBrain('b3', 'hard', mulberry32(1))
    assert.equal(target.decide(crafted, ['As', 'Ad'] as Card[]), null, '지목된 사람은 답하지 않는다')
  })

  it('해결사 표는 남이 낸 쪽으로 모으고, 같으면 스스로 나선 사람에게 비켜 준다', () => {
    const view = freshView()
    const crafted: GameView = {
      ...view,
      specialist: 2,
      specialistUsed: false,
      specialistVote: {
        votes: [
          { voterId: 'b1', pick: 'b1' },
          { voterId: 'b2', pick: 'b1' },
          { voterId: 'b3', pick: 'b3' },
        ],
        decided: null,
      },
    }
    assert.deepEqual(decideOnce(crafted, ['7h', '6s']), { kind: 'voteSpecialist', pick: 'b3' })
    const decided: GameView = { ...crafted, specialistVote: { votes: [], decided: 'b1' } }
    assert.deepEqual(decideOnce(decided, ['7h', '6s']), { kind: 'useSpecialist' })
  })

  it('봇끼리도 해결사를 정해 쓴다 — 정보원·도주 운전사·두뇌·해커·잭·근육', () => {
    for (const specialist of [1, 2, 4, 5, 7, 10] as const) {
      const ids = ['b1', 'b2', 'b3', 'b4']
      const game = new Game(
        'SIM',
        ids.map((id) => ({ id, nickname: id, connected: true })),
        {
          mode: 'custom',
          rng: mulberry32(specialist),
          lockMs: 0,
          autoConfirmMs: 0,
          specialistRounds: [specialist, null, null, null, null],
          specialistOnLoss: false,
        },
      )
      const brains = ids.map((id, i) => new BotBrain(id, 'normal', mulberry32(specialist * 10 + i)))
      let used = false
      for (let step = 0; step < 2000 && !used; step += 1) {
        const view = game.view()
        if (view.phase === 'showdown') break
        if (view.specialistUsed && view.specialist === specialist) used = true
        for (const brain of brains) {
          const action = askBot(game, brain)
          if (action && action.kind !== 'wait' && applyBotAction(game, brain.id, action).ok) break
        }
      }
      assert.ok(used, `해결사 ${specialist} 를 안 썼다`)
    }
  })

  it('도전자·해결사·딜러·조커·퇴장 칩이 걸린 판도 멈추지 않는다', () => {
    const tableReveal = true
    for (let challenge = 1; challenge <= 17; challenge += 1) {
      playOne(3, 'normal', challenge, { mode: 'custom', pickedChallenges: [challenge as 1], tableReveal })
    }
    // 「통신두절」 + 퇴장 칩 — 4라운드에 대신 집어 주고 칩도 내야 한다.
    playOne(8, 'normal', 1, { mode: 'custom', pickedChallenges: [15], tableReveal })
    // 조율가(6)·사기꾼(9)은 다 같이 한 번씩 움직여야 넘어간다.
    for (const specialist of [1, 2, 4, 5, 6, 7, 9, 10] as const) {
      playOne(4, 'normal', specialist, { mode: 'custom', specialistRounds: [specialist, null, null, null, null], specialistOnLoss: false, tableReveal })
    }
    for (const dealerMode of [1, 2, 3] as const) playOne(4, 'normal', dealerMode, { dealerMode, tableReveal })
    for (const seed of [1, 2, 3, 4]) playOne(5, 'normal', seed, { jokers: true, tableReveal })
    for (const variant of ['vote', 'stud', 'banana', 'spots'] as const) playOne(4, 'normal', 1, { variant, tableReveal })
    // 스캔 둘(망막·지문)을 한꺼번에.
    playOne(4, 'normal', 1, { mode: 'custom', pickedChallenges: [4, 9], tableReveal })
  })
})

describe('봇 — 해결사가 밝힌 것 읽기', () => {
  const particlesOf = (brain: BotBrain, id: string) =>
    (brain as unknown as { particles: Map<string, { hole: Card[] }[]> }).particles.get(id) ?? []

  it('투자자·계산가·두뇌·도주 운전사가 밝힌 것과 안 맞는 손은 버린다', () => {
    const view = freshView()
    const crafted: GameView = {
      ...view,
      round: 2,
      community: ['2c', '7d', 'Ks'] as Card[],
      announcements: [
        { playerId: 'b2', text: '', fact: { kind: 'faces', id: 'b2', count: 2 } },
        { playerId: 'b3', text: '', fact: { kind: 'sum', id: 'b3', total: 21 } },
      ],
    }
    const brain = new BotBrain('b1', 'hard', mulberry32(3))
    brain.decide(crafted, ['5h', '6s'] as Card[])
    for (const particle of particlesOf(brain, 'b2')) assert.equal(faceCount(particle.hole), 2)
    for (const particle of particlesOf(brain, 'b3')) assert.equal(cardSum(particle.hole), 21)

    const asked: GameView = {
      ...crafted,
      announcements: [
        { playerId: 'b1', text: '', fact: { kind: 'rankCount', id: 'b2', rank: 7, count: 1 } },
        { playerId: 'b3', text: '', fact: { kind: 'holding', id: 'b3', name: '원 페어', community: ['2c', '7d', 'Ks'] as Card[] } },
      ],
    }
    brain.decide(asked, ['5h', '6s'] as Card[])
    for (const particle of particlesOf(brain, 'b2')) assert.equal(rankCount(particle.hole, 7), 1)
    const rules = VARIANTS.texas
    for (const particle of particlesOf(brain, 'b3')) {
      assert.equal(rules.holding(particle.hole, ['2c', '7d', 'Ks'] as Card[])?.name, '원 페어')
    }
  })

  it('정보원으로 본 카드는 그 사람 손에 묶는다', () => {
    const brain = new BotBrain('b1', 'hard', mulberry32(4))
    brain.decide(freshView(), ['5h', '6s'] as Card[], { shown: [{ fromId: 'b3', card: 'As' as Card }] })
    const particles = particlesOf(brain, 'b3')
    assert.ok(particles.length > 0)
    for (const particle of particles) assert.ok(particle.hole.includes('As' as Card))
  })

  it('엔진이 알림에 값을 싣고, 정보원 카드는 본 사람에게만 넘긴다', () => {
    const ids = ['b1', 'b2', 'b3']
    const game = new Game(
      'SIM',
      ids.map((id) => ({ id, nickname: id, connected: true })),
      { mode: 'custom', rng: mulberry32(9), lockMs: 0, autoConfirmMs: 0, specialistRounds: [8, null, null, null, null], specialistOnLoss: false },
    )
    const facts = game.view().announcements.map((one) => one.fact)
    assert.equal(facts.length, 3)
    ids.forEach((id, at) => assert.deepEqual(facts[at], { kind: 'sum', id, total: cardSum(game.handOf(id)!) }))

    const informant = new Game(
      'SIM',
      ids.map((id) => ({ id, nickname: id, connected: true })),
      { mode: 'custom', rng: mulberry32(9), lockMs: 0, autoConfirmMs: 0, specialistRounds: [1, null, null, null, null], specialistOnLoss: false },
    )
    for (const id of ids) informant.voteSpecialist(id, 'b1')
    assert.equal(informant.useSpecialist('b1', { targetId: 'b2', cardIndex: 0 }).ok, true)
    assert.deepEqual(informant.shownTo('b2'), [{ fromId: 'b1', card: informant.handOf('b1')![0] }])
    assert.deepEqual(informant.shownTo('b3'), [])
  })
})

describe('봇끼리 한 판', () => {
  it('어느 난이도로도 판이 멈추지 않고 끝난다', () => {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      for (const count of [2, 3, 4, 6, 7, 10]) {
        // 7인부터 퇴장 칩이 나온다.
        for (const seed of [1, 2]) playOne(count, level, seed)
      }
    }
  })

  it('난이도가 갈린다 — 어려움이 쉬움보다 자주 연다', () => {
    const easy = rate(3, 'easy', 60, 500).success
    const hard = rate(3, 'hard', 60, 500).success
    assert.ok(hard > easy + 0.1, `쉬움 ${easy} · 어려움 ${hard}`)
  })

  it('한 번 판단은 6인 어려움에서도 짧다', () => {
    const { slowest } = rate(6, 'hard', 5, 900)
    assert.ok(slowest < 200, `${slowest.toFixed(1)}ms`)
  })
})
