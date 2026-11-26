/** 딜러 변형 1·2·3. */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { Game, type GameOptions } from '@the-gang/shared/engine'

function table(options: GameOptions) {
  let clock = 1_000_000
  const ids = ['a', 'b', 'c']
  const game = new Game('T', ids.map((id) => ({ id, nickname: id, connected: true })), {
    now: () => clock,
    autoConfirmMs: 0,
    ...options,
  })
  const pass = () => {
    ids.forEach((id, i) => {
      assert.equal(game.takeToken(id, i + 1).ok, true, `${id} 토큰`)
      clock += 10_000
    })
    for (const id of ids) assert.equal(game.setReady(id, true).ok, true)
  }
  const choose = () => {
    const dealer = game.view().dealer!
    const pick = game.dealerOptionsOf(dealer.id)!
    assert.equal(game.dealerChoose(dealer.id, Array.from({ length: pick.need }, (_, i) => i)).ok, true)
  }
  return { game, ids, pass, choose }
}

describe('딜러 변형 1 — 손패에서 공용을 낸다', () => {
  it('딜러는 일곱 장을 받고, 플롭에서 셋을 골라 낸다', () => {
    const { game, pass } = table({ dealerMode: 1 })
    const dealer = game.view().dealer!
    assert.equal(game.handOf(dealer.id)!.length, 7)
    pass()
    assert.equal(game.view().dealer?.picking, true)
    assert.equal(game.view().dealer?.need, 3)
    assert.equal(game.takeToken('a', 1).ok, false, '고르는 동안 토큰은 막힌다')
    assert.equal(game.dealerOptionsOf('b' === dealer.id ? 'a' : 'b'), null, '딜러가 아니면 후보를 못 본다')
    const hand = game.handOf(dealer.id)!
    assert.equal(game.dealerChoose(dealer.id, [6, 0, 3]).ok, true)
    assert.deepEqual(game.view().community, [hand[6], hand[0], hand[3]])
    assert.equal(game.handOf(dealer.id)!.length, 4)
  })

  it('리버까지 내면 딜러도 두 장이 남고 쇼다운까지 간다', () => {
    const { game, pass, choose } = table({ dealerMode: 1 })
    const dealer = game.view().dealer!.id
    pass()
    for (let round = 2; round <= 4; round += 1) {
      choose()
      pass()
    }
    assert.equal(game.handOf(dealer)!.length, 2)
    assert.ok(game.view().showdown)
  })
})

describe('딜러 변형 2·3 — 뽑아서 고른다', () => {
  it('플롭은 넷 중 셋, 턴은 둘 중 하나. 변형 2 는 라운드마다 딜러가 넘어간다', () => {
    const { game, pass, choose } = table({ dealerMode: 2 })
    pass()
    const first = game.view().dealer!.id
    assert.equal(game.dealerOptionsOf(first)!.cards.length, 4)
    choose()
    pass()
    const second = game.view().dealer!.id
    assert.notEqual(second, first)
    assert.equal(game.dealerOptionsOf(second)!.cards.length, 2)
  })

  it('변형 3 은 판 안에서는 딜러가 그대로다', () => {
    const { game, pass, choose } = table({ dealerMode: 3 })
    pass()
    const first = game.view().dealer!.id
    choose()
    pass()
    assert.equal(game.view().dealer!.id, first)
  })

  it('딜러가 자리를 비우면 대신 골라 판이 멈추지 않는다', () => {
    const { game, pass } = table({ dealerMode: 2 })
    pass()
    game.setConnected(game.view().dealer!.id, false)
    assert.equal(game.view().dealer?.picking, false)
    assert.equal(game.view().community.length, 3)
  })

  it('공용이 한 줄이 아닌 방식에서는 꺼진다', () => {
    const { game } = table({ dealerMode: 2, variant: 'banana' })
    assert.equal(game.view().dealer, null)
  })
})
