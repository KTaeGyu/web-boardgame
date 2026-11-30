/** 봇끼리만 한 판을 끝까지 돌린다. 시험과 값 맞추기가 함께 쓴다. */

import type { BotLevel } from '@the-gang/shared'
import { BotBrain, type BotAction, type BotProfile } from '../src/bot.ts'
import { Game, type GameOptions } from '../src/engine.ts'

export function mulberry32(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

export interface PlayResult {
  success: boolean
  /** 한 번 판단에 걸린 가장 긴 시간(ms). */
  slowest: number
  decisions: number
  steals: number
}

/** 한 판(첫 heist)만. 결과 공개 판정이 나오면 끝난다. */
export function playOne(count: number, levels: BotLevel | BotProfile | (BotLevel | BotProfile)[], seed: number, options: GameOptions = {}): PlayResult {
  const ids = Array.from({ length: count }, (_, i) => `b${i + 1}`)
  const rng = mulberry32(seed)
  const game = new Game(
    'SIM',
    ids.map((id) => ({ id, nickname: id, connected: true })),
    { mode: 'basic', rng, lockMs: 0, autoConfirmMs: 0, ...options },
  )
  const brains = ids.map((id, i) => new BotBrain(id, Array.isArray(levels) ? levels[i % levels.length] : levels, mulberry32(seed * 31 + i)))
  let slowest = 0
  let decisions = 0
  let steals = 0
  let turn = 0
  for (let step = 0; step < 4000; step += 1) {
    const view = game.view()
    if (view.showdown) return { success: view.showdown.success, slowest, decisions, steals }
    let acted = false
    let waited = false
    for (let i = 0; i < brains.length && !acted; i += 1) {
      const brain = brains[(turn + i) % brains.length]
      const started = performance.now()
      const action: BotAction | null = brain.decide(view, game.handOf(brain.id) ?? [])
      slowest = Math.max(slowest, performance.now() - started)
      decisions += 1
      if (!action) continue
      if (action.kind === 'wait') {
        waited = true
        continue
      }
      if (action.kind === 'take' && view.players.some((p) => p.id !== brain.id && p.currentToken === action.token)) steals += 1
      const ok =
        action.kind === 'take'
          ? game.takeToken(brain.id, action.token).ok
          : action.kind === 'ready'
            ? game.setReady(brain.id, true).ok
            : game.revealCard(brain.id).ok
      if (ok) {
        acted = true
        turn += i + 1
      }
    }
    if (!acted && !waited) throw new Error(`판이 멈췄다: ${view.phase} 라운드 ${view.round}`)
  }
  throw new Error('너무 오래 걸린다')
}

export function rate(count: number, level: BotLevel | BotProfile, games: number, seed = 1): { success: number; slowest: number; steals: number } {
  let wins = 0
  let slowest = 0
  let steals = 0
  for (let g = 0; g < games; g += 1) {
    const result = playOne(count, level, seed + g)
    if (result.success) wins += 1
    slowest = Math.max(slowest, result.slowest)
    steals += result.steals
  }
  return { success: wins / games, slowest, steals: steals / games }
}
