/** 디럭스 추가 금고 — 금고 5개와 금고 카드. */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { TOKEN_LOCK_MS } from '@the-gang/shared'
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

function table(options: GameOptions = {}) {
  let clock = 1_000_000
  const ids = ['p1', 'p2', 'p3']
  const game = new Game('TEST', ids.map((id) => ({ id, nickname: id, connected: true })), {
    now: () => clock,
    rng: mulberry32(7),
    autoConfirmMs: 0,
    vaultCards: true,
    ...options,
  })
  const inner = game as unknown as { vaultDeck: number[]; flipVaultCard: () => void; startHeist: () => void }
  const advance = () => {
    clock += TOKEN_LOCK_MS
  }
  return { game, ids, inner, advance }
}

describe('추가 금고', () => {
  it('켜면 금고 5개를 열어야 이기고, 금고 수 설정보다 앞선다', () => {
    assert.equal(table().game.view().vaultsToWin, 5)
    assert.equal(table({ mode: 'custom', pickedChallenges: [], vaultsToWin: 2 }).game.view().vaultsToWin, 5)
    assert.equal(table({ vaultCards: false }).game.view().vaultsToWin, 3)
    assert.equal(table({ vaultCards: false }).game.view().vaultCards, null)
  })

  it('첫 판에는 다섯 장이 다 남아 있고 어두운 면이 없다', () => {
    const view = table().game.view()
    assert.deepEqual(view.vaultCards, { flipped: [], left: 5, darkRound: null })
  })

  it('성공하면 한 장 뒤집고, 토큰 그림 카드는 다음 판 그 라운드만 어둡게 한다', () => {
    const { game, inner } = table()
    inner.vaultDeck.push(1) // 위에 노랑을 올린다
    inner.flipVaultCard()
    assert.equal(game.view().vaultCards!.darkRound, null, '효과는 다음 판부터')
    inner.startHeist()
    assert.equal(game.view().vaultCards!.darkRound, 2)
    assert.deepEqual(game.view().vaultCards!.flipped, [1])
    inner.vaultDeck.push(4) // 효과 없는 카드
    inner.flipVaultCard()
    inner.startHeist()
    assert.equal(game.view().vaultCards!.darkRound, null, '한 판만 간다')
  })

  it('어두운 라운드의 토큰은 처음 집은 뒤로 뺏을 수도 내려놓을 수도 없다', () => {
    const { game, ids, inner, advance } = table()
    inner.vaultDeck.push(1)
    inner.flipVaultCard()
    inner.startHeist()
    // 1라운드는 평소대로
    assert.equal(game.view().round, 1)
    ids.forEach((id, index) => {
      assert.equal(game.takeToken(id, index + 1).ok, true)
      advance()
    })
    assert.equal(game.takeToken('p1', 2).ok, true, '1라운드는 뺏을 수 있다')
    advance()
    assert.equal(game.takeToken('p2', 1).ok, true)
    advance()
    for (const id of ids) assert.equal(game.setReady(id, true).ok, true)
    assert.equal(game.view().round, 2)
    assert.deepEqual(game.view().stuckTokens, [1, 2, 3])
    ids.forEach((id, index) => {
      assert.equal(game.takeToken(id, index + 1).ok, true)
      advance()
    })
    assert.equal(game.takeToken('p1', 2).ok, false, '뺏을 수 없다')
    assert.equal(game.takeToken('p1', 1).ok, false, '내려놓을 수 없다')
  })

  it('다시 하기에서 금고 카드도 새로 섞는다', () => {
    const { game, inner } = table()
    inner.flipVaultCard()
    assert.equal(game.view().vaultCards!.left, 4)
    ;(game as unknown as { restart: () => void }).restart()
    assert.deepEqual(game.view().vaultCards, { flipped: [], left: 5, darkRound: null })
  })
})
