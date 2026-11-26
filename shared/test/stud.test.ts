import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import type { Card } from '../src/cards.ts'
import { VARIANTS, studCards } from '../src/variants.ts'
import { Game } from '../src/engine.ts'

describe('세븐 카드 스터드', () => {
  const rules = VARIANTS.stud

  it('라운드마다 사람마다 한 장씩 — 4라운드에 사람당 4장', () => {
    assert.equal(rules.dealt(1, 4), 4)
    assert.equal(rules.dealt(4, 4), 16)
    assert.equal(rules.holeCount, 3)
  })

  it('내 앞의 카드는 내 자리 몫만', () => {
    const community = ['2c', '3c', '4c', '5d', '6d', '7d', '8h', '9h', 'Th', 'Js', 'Qs', 'Ks'] as Card[]
    assert.deepEqual(studCards(community, 1, 3), ['3c', '6d', '9h', 'Qs'])
  })

  it('판이 1라운드부터 사람마다 한 장을 깔고 쇼다운까지 간다', () => {
    let clock = 1_000_000
    const ids = ['a', 'b', 'c']
    const game = new Game('T', ids.map((id) => ({ id, nickname: id, connected: true })), {
      variant: 'stud',
      now: () => clock,
      autoConfirmMs: 0,
    })
    assert.equal(game.view().community.length, 3)
    assert.equal(game.handOf('a')!.length, 3)
    for (let round = 0; round < 4; round += 1) {
      ids.forEach((id, i) => {
        assert.equal(game.takeToken(id, i + 1).ok, true)
        clock += 10_000
      })
      for (const id of ids) assert.equal(game.setReady(id, true).ok, true)
    }
    assert.equal(game.view().community.length, 12)
    assert.ok(game.view().showdown)
  })
})
