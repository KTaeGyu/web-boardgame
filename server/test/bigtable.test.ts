/** 디럭스 다인원 규칙 — 9·10인의 0 칩, 7~10인의 퇴장 칩. */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { TOKEN_LOCK_MS, officialExitChips, tokenValuesFor } from '@the-gang/shared'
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

function table(count: number, options: GameOptions = {}) {
  let clock = 1_000_000
  const ids = Array.from({ length: count }, (_, i) => `p${i + 1}`)
  const game = new Game(
    'TEST',
    ids.map((id) => ({ id, nickname: id, connected: true })),
    { now: () => clock, rng: mulberry32(3), autoConfirmMs: 0, ...options },
  )
  const advance = () => {
    clock += TOKEN_LOCK_MS
  }
  const grab = () =>
    ids.forEach((id, index) => {
      assert.equal(game.takeToken(id, index + 1).ok, true)
      advance()
    })
  const confirm = () => {
    for (const id of ids) assert.equal(game.setReady(id, true).ok, true, id)
  }
  return { game, ids, advance, grab, confirm }
}

describe('별 수', () => {
  it('8인까지는 1..인원수, 9인은 0 하나, 10인은 0 둘', () => {
    assert.deepEqual(tokenValuesFor(6), [1, 2, 3, 4, 5, 6])
    assert.deepEqual(tokenValuesFor(8), [1, 2, 3, 4, 5, 6, 7, 8])
    assert.deepEqual(tokenValuesFor(9), [0, 1, 2, 3, 4, 5, 6, 7, 8])
    assert.deepEqual(tokenValuesFor(10), [0, 0, 1, 2, 3, 4, 5, 6, 7, 8])
    assert.deepEqual(tokenValuesFor(10, 'sequential'), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })

  it('퇴장 칩은 7인 1 · 8~9인 2 · 10인 3', () => {
    assert.deepEqual([5, 6, 7, 8, 9, 10].map(officialExitChips), [0, 0, 1, 2, 2, 3])
  })

  it('판이 별 수를 내보낸다', () => {
    const { game } = table(10)
    assert.deepEqual(game.view().tokenValues, [0, 0, 1, 2, 3, 4, 5, 6, 7, 8])
  })
})

describe('퇴장 칩', () => {
  function toRiver(count: number, options: GameOptions = {}) {
    const ctx = table(count, options)
    for (let round = 0; round < 3; round += 1) {
      ctx.grab()
      ctx.confirm()
    }
    assert.equal(ctx.game.view().round, 4)
    return ctx
  }

  it('4라운드에만 나오고, 다 나가야 확정할 수 있다', () => {
    const { game, grab, advance } = toRiver(7)
    assert.equal(game.view().exitChips.length, 1)
    grab()
    assert.equal(game.view().canConfirm, false, '퇴장 칩이 남았다')
    assert.equal(game.takeExit('p7', 1).ok, true)
    advance()
    assert.equal(game.view().canConfirm, true)
    assert.equal(game.view().exitChips[0].holder, 'p7')
  })

  it('퇴장 칩을 쥔 사람은 결과 공개에서 빠진다', () => {
    const { game, ids, grab, advance } = toRiver(7)
    grab()
    assert.equal(game.takeExit('p3', 1).ok, true)
    advance()
    for (const id of ids) assert.equal(game.setReady(id, true).ok, true)
    const view = game.view()
    assert.deepEqual(view.exited, ['p3'])
    assert.equal(view.showdown?.reveals.length, 6)
    assert.equal(view.showdown?.reveals.some((r) => r.playerId === 'p3'), false)
  })

  it('한 사람이 한 장만 쥔다 — 다른 칩을 집으면 쥐던 것은 가운데로', () => {
    const { game, advance } = toRiver(8)
    assert.equal(game.takeExit('p1', 1).ok, true)
    advance()
    assert.equal(game.takeExit('p1', 2).ok, true)
    advance()
    const chips = game.view().exitChips
    assert.equal(chips.find((c) => c.id === 1)?.holder, null)
    assert.equal(chips.find((c) => c.id === 2)?.holder, 'p1')
  })

  it('남의 것을 뺏을 수 있고, 쥔 것을 다시 누르면 내려놓는다', () => {
    const { game, advance } = toRiver(7)
    assert.equal(game.takeExit('p1', 1).ok, true)
    advance()
    assert.equal(game.takeExit('p2', 1).ok, true)
    advance()
    assert.equal(game.view().exitChips[0].holder, 'p2')
    assert.equal(game.takeExit('p2', 1).ok, true)
    assert.equal(game.view().exitChips[0].holder, null)
  })

  it('「직접 고르기」에서 수를 바꿀 수 있다', () => {
    const { game } = toRiver(7, { mode: 'custom', pickedChallenges: [], exitChips: 0 })
    assert.equal(game.view().exitChips.length, 0)
  })

  it('6인 이하는 공식으로는 없지만, 쉽게 하려면 하나를 둘 수 있다', () => {
    assert.equal(toRiver(6).game.view().exitChips.length, 0)
    assert.equal(toRiver(6, { mode: 'custom', pickedChallenges: [], exitChips: 1 }).game.view().exitChips.length, 1)
  })

  it('10인 판도 끝까지 간다', () => {
    const { game, ids, grab, advance } = toRiver(10, { tableReveal: true })
    grab()
    for (let id = 1; id <= 3; id += 1) {
      assert.equal(game.takeExit(`p${id}`, id).ok, true)
      advance()
    }
    for (const id of ids) assert.equal(game.setReady(id, true).ok, true)
    const order = game.view().reveal!.order
    assert.equal(order.length, 7)
    const holeCount = game.view().holeCount
    for (const id of order) {
      for (let card = 0; card < holeCount; card += 1) assert.equal(game.revealCard(id).ok, true)
    }
    assert.ok(game.view().showdown)
  })
})
