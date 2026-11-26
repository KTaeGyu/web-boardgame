import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { Game } from '../src/engine.ts'
import { challengeFits } from '../src/deluxe.ts'

function table() {
  let clock = 1_000_000
  const ids = ['a', 'b', 'c']
  const game = new Game('T', ids.map((id) => ({ id, nickname: id, connected: true })), {
    variant: 'vote',
    now: () => clock,
    autoConfirmMs: 0,
  })
  const pass = () => {
    ids.forEach((id, i) => {
      assert.equal(game.takeToken(id, i + 1).ok, true)
      clock += 10_000
    })
    for (const id of ids) assert.equal(game.setReady(id, true).ok, true)
  }
  return { game, ids, pass }
}

describe('변화 투표', () => {
  it('공용 다섯 장이 처음부터 깔리고 1라운드에는 투표가 없다', () => {
    const { game } = table()
    assert.equal(game.view().community.length, 5)
    assert.equal(game.view().changeVote?.open, false)
  })

  it('2라운드 머리에 투표가 열리고, 그동안 토큰을 못 집는다', () => {
    const { game, pass } = table()
    pass()
    assert.equal(game.view().round, 2)
    assert.equal(game.view().changeVote?.open, true)
    assert.equal(game.takeToken('a', 1).ok, false)
  })

  it('표가 가장 많은 카드가 바뀐다', () => {
    const { game, pass } = table()
    pass()
    const before = game.view().community
    game.voteChange('a', 2)
    game.voteChange('b', 2)
    assert.equal(game.view().changeVote?.open, true, '아직 한 명 남았다')
    assert.deepEqual(game.view().changeVote?.voted.sort(), ['a', 'b'])
    game.voteChange('c', 4)
    const after = game.view().community
    assert.equal(game.view().changeVote?.open, false)
    assert.deepEqual(game.view().changeVote?.replaced, [2])
    assert.notEqual(after[2], before[2])
    assert.equal(after[4], before[4])
    assert.equal(game.takeToken('a', 1).ok, true)
  })

  it('표가 갈려 동률이면 동률인 카드 모두 바뀐다', () => {
    const { game, pass } = table()
    pass()
    const before = game.view().community
    game.voteChange('a', 0)
    game.voteChange('b', 1)
    game.voteChange('c', 3)
    assert.deepEqual(game.view().changeVote?.replaced, [0, 1, 3])
    const after = game.view().community
    assert.equal(after[2], before[2])
    assert.notEqual(after[0], before[0])
  })

  it('자리를 비운 사람은 기다리지 않는다', () => {
    const { game, pass } = table()
    pass()
    game.voteChange('a', 1)
    game.voteChange('b', 1)
    game.setConnected('c', false)
    assert.equal(game.view().changeVote?.open, false)
  })

  it('끝까지 가면 쇼다운이 열린다', () => {
    const { game, ids, pass } = table()
    pass()
    for (let round = 2; round <= 4; round += 1) {
      for (const id of ids) game.voteChange(id, 0)
      pass()
    }
    assert.ok(game.view().showdown)
  })

  it('장수를 바꾸는 도전자는 이 방식에서 빠진다', () => {
    assert.equal(challengeFits(11, 'vote'), false)
    assert.equal(challengeFits(2, 'vote'), true)
  })
})
