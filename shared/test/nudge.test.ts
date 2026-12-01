import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { canNudge, waitingOn, type GameView } from '../src/index.ts'

/** 재촉 판단에 쓰는 칸만 채운 판. */
function view(over: Partial<GameView>): GameView {
  return {
    phase: 'picking',
    players: ['a', 'b', 'c'].map((id) => ({ id, currentToken: null, ready: false })),
    jokerPicking: [],
    dealer: null,
    discardingId: null,
    changeVote: null,
    silencedId: null,
    canConfirm: false,
    setup: null,
    reveal: null,
    scan: null,
    continued: [],
    ...over,
  } as unknown as GameView
}

describe('재촉 — 누가 아직인가', () => {
  it('토큰을 쥔 사람이 안 쥔 사람을 재촉한다', () => {
    const v = view({
      players: [
        { id: 'a', currentToken: 1, ready: false },
        { id: 'b', currentToken: null, ready: false },
        { id: 'c', currentToken: null, ready: false },
      ] as GameView['players'],
    })
    assert.deepEqual(waitingOn(v), ['b', 'c'])
    assert.equal(canNudge(v, 'a', 'b'), true)
    assert.equal(canNudge(v, 'b', 'c'), false)
    assert.equal(canNudge(v, 'b', 'a'), false)
    assert.equal(canNudge(v, 'a', 'a'), false)
  })

  it('모두 쥐었으면 확정한 사람이 안 한 사람을 재촉한다', () => {
    const v = view({
      canConfirm: true,
      players: [
        { id: 'a', currentToken: 1, ready: true },
        { id: 'b', currentToken: 2, ready: false },
        { id: 'c', currentToken: 3, ready: true },
      ] as GameView['players'],
    })
    assert.deepEqual(waitingOn(v), ['b'])
  })

  it('「통신두절」인 사람은 재촉받지 않는다', () => {
    const v = view({ silencedId: 'c', players: [
      { id: 'a', currentToken: 1, ready: false },
      { id: 'b', currentToken: null, ready: false },
      { id: 'c', currentToken: null, ready: false },
    ] as GameView['players'] })
    assert.deepEqual(waitingOn(v), ['b'])
  })

  it('결과 공개는 지금 차례인 사람만 기다린다', () => {
    const v = view({
      phase: 'revealing',
      reveal: { order: ['b', 'a', 'c'], revealed: 1, revealIn: 5000, reveals: [], opening: [] },
    })
    assert.deepEqual(waitingOn(v), ['a'])
    assert.equal(canNudge(v, 'c', 'a'), true)
  })

  it('쇼다운은 넘어가기를 안 누른 사람을 기다린다', () => {
    assert.deepEqual(waitingOn(view({ phase: 'showdown', continued: ['a'] })), ['b', 'c'])
  })
})
