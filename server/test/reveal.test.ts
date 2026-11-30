/** 테이블에서 한 사람씩 여는 결과 공개. */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { REVEAL_AWAY_MS, REVEAL_TIMEOUT_MS, TOKEN_LOCK_MS, type ChallengeId } from '@the-gang/shared'
import { Game } from '@the-gang/shared/engine'

function mulberry32(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

function table(picked: ChallengeId[] = []) {
  let clock = 1_000_000
  const ids = ['p1', 'p2', 'p3']
  const game = new Game(
    'TEST',
    ids.map((id) => ({ id, nickname: id, connected: true })),
    {
      now: () => clock,
      rng: mulberry32(5),
      autoConfirmMs: 0,
      tableReveal: true,
      ...(picked.length > 0 ? { mode: 'custom' as const, pickedChallenges: picked } : {}),
    },
  )
  const advance = (ms: number) => {
    clock += ms
  }
  const passRound = () => {
    ids.forEach((id, index) => {
      assert.equal(game.takeToken(id, index + 1).ok, true)
      advance(TOKEN_LOCK_MS)
    })
    for (const id of ids) assert.equal(game.setReady(id, true).ok, true)
  }
  for (let round = 0; round < 4; round += 1) passRound()
  return { game, ids, advance }
}

/** 내 차례의 카드를 다 연다 — 한 번에 한 장씩. */
function openAll(game: Game, id: string): boolean {
  for (let i = 0; i < 10; i += 1) {
    const view = game.view()
    if (view.phase !== 'revealing' || view.reveal?.order[view.reveal.revealed] !== id) return i > 0
    if (!game.revealCard(id).ok) return false
  }
  return false
}

describe('테이블 공개', () => {
  it('마지막 확정 뒤에는 아직 아무 카드도 안 나간다', () => {
    const { game } = table()
    const view = game.view()
    assert.equal(view.phase, 'revealing')
    assert.deepEqual(view.reveal?.order, ['p1', 'p2', 'p3'])
    assert.equal(view.reveal?.revealed, 0)
    assert.equal(view.reveal?.revealIn, REVEAL_TIMEOUT_MS)
    for (const player of view.players) assert.equal(player.hole, null)
    assert.equal(view.showdown, null)
  })

  it('1번부터 차례대로, 자기 차례에만 연다', () => {
    const { game } = table()
    assert.equal(game.revealCard('p2').ok, false, '아직 p1 차례')
    assert.equal(openAll(game, 'p1'), true)

    const view = game.view()
    assert.equal(view.reveal?.revealed, 1)
    assert.equal(view.reveal?.reveals.length, 1)
    assert.notEqual(view.players.find((p) => p.id === 'p1')!.hole, null, '연 사람 카드는 모두에게')
    assert.equal(view.players.find((p) => p.id === 'p2')!.hole, null, '안 연 사람은 그대로')

    assert.equal(openAll(game, 'p2'), true)
    assert.equal(openAll(game, 'p3'), true)
    const done = game.view()
    assert.ok(done.phase === 'showdown' || done.phase === 'gameOver')
    assert.equal(done.showdown?.reveals.length, 3)
    assert.equal(done.vaults + done.alarms, 1, '다 연 뒤에야 금고·경보가 센다')
  })

  it('카드는 한 장씩 열리고, 다 열어야 판정이 난다', () => {
    const { game } = table()
    assert.equal(game.revealCard('p1', 1).ok, true)
    let view = game.view()
    assert.equal(view.reveal?.revealed, 0, '한 장만 열면 아직 내 차례')
    assert.equal(view.reveal?.opening[0], null)
    assert.notEqual(view.reveal?.opening[1], null, '연 장은 모두에게 보인다')
    assert.equal(view.players.find((p) => p.id === 'p1')!.hole, null, '판정 전에는 손패째로는 안 나간다')
    assert.equal(game.revealCard('p1', 1).ok, false, '연 장은 다시 못 연다')
    assert.equal(game.revealCard('p1', 5).ok, false, '없는 자리')
    assert.equal(game.revealCard('p1').ok, true, '자리를 안 주면 남은 장')
    view = game.view()
    assert.equal(view.reveal?.revealed, 1)
    assert.equal(view.reveal?.reveals.length, 1)
    assert.deepEqual(view.reveal?.opening, [null, null], '다음 사람은 아직 하나도 안 열었다')
  })

  it('안 열면 시간이 지나 저절로 열린다', () => {
    const { game, advance } = table()
    advance(REVEAL_TIMEOUT_MS - 1)
    assert.equal(game.autoReveal(), false)
    advance(1)
    assert.equal(game.autoReveal(), true)
    assert.equal(game.view().reveal?.revealed, 1)
  })

  it('차례가 온 사람이 자리를 비웠으면 짧게만 기다린다', () => {
    const { game, advance } = table()
    game.setConnected('p2', false)
    assert.equal(openAll(game, 'p1'), true)
    assert.equal(game.view().reveal?.revealIn, REVEAL_AWAY_MS)
    advance(REVEAL_AWAY_MS)
    assert.equal(game.autoReveal(), true)
  })

  it('스캔이 걸리면 마지막 사람을 열기 전에 묻는다', () => {
    const { game } = table([4])
    assert.equal(openAll(game, 'p1'), true)
    assert.equal(openAll(game, 'p2'), true)
    let view = game.view()
    assert.equal(view.phase, 'scanning')
    assert.equal(view.players.find((p) => p.id === 'p3')!.hole, null, '지목된 사람은 아직')

    for (const id of ['p1', 'p2']) assert.equal(game.voteScan(id, 'rank', 14).ok, true)
    view = game.view()
    assert.equal(view.phase, 'revealing')
    assert.equal(view.showdown, null)
    assert.equal(openAll(game, 'p3'), true)
    assert.ok(game.view().showdown)
  })
})
