/**
 * 봇의 한 수를 판에 옮긴다. 혼자 해보기·봇끼리 시험·사람 방의 봇 자리가 함께 쓴다.
 *
 * 봇에게 넘기는 것은 사람 자리가 받는 것과 같다 — 판 화면, 내 손패, 그리고 그 자리에만
 * 따로 가는 것(딜러가 고를 카드·조커 대신 뽑은 두 장).
 */

import type { BotLevel } from './protocol.ts'
import { BotBrain, type BotAction, type BotSecrets } from './bot.ts'
import type { Game, PrivateNote } from './engine.ts'

export function botSecrets(game: Game, id: string): BotSecrets {
  return { dealerPick: game.dealerOptionsOf(id), jokerPick: game.jokerPickOf(id), shown: game.shownTo(id) }
}

/** 봇 하나에게 지금 할 일을 묻는다. */
export function askBot(game: Game, brain: BotBrain): BotAction | null {
  return brain.decide(game.view(), game.handOf(brain.id) ?? [], botSecrets(game, brain.id))
}

/**
 * 판이 받아들였으면 ok. `notes` 는 그 수로 생긴 「그 사람에게만 가는 쪽지」다 — 「조율가」를
 * 마지막으로 낸 사람이 봇이면 모두의 쪽지가 여기서 나온다. 서버는 이것을 각자에게 보낸다.
 */
export function applyBotAction(game: Game, id: string, action: BotAction): { ok: boolean; notes: PrivateNote[] } {
  if (action.kind === 'setup') {
    const result = game.submitSetup(id, action.cardIndex)
    return result.ok ? { ok: true, notes: result.value.notes } : { ok: false, notes: [] }
  }
  if (action.kind === 'useSpecialist') {
    const { kind: _, ...input } = action
    const result = game.useSpecialist(id, input)
    return result.ok ? { ok: true, notes: result.value.note ? [result.value.note] : [] } : { ok: false, notes: [] }
  }
  if (action.kind === 'discard') {
    const result = game.discard(id, action.cardIndex)
    return result.ok ? { ok: true, notes: result.value.note ? [result.value.note] : [] } : { ok: false, notes: [] }
  }
  return { ok: plain(game, id, action), notes: [] }
}

function plain(game: Game, id: string, action: Exclude<BotAction, { kind: 'setup' | 'discard' | 'useSpecialist' }>): boolean {
  switch (action.kind) {
    case 'take':
      return game.takeToken(id, action.token).ok
    case 'ready':
      return game.setReady(id, true).ok
    case 'reveal':
      return game.revealCard(id).ok
    case 'continue':
      return game.continueAfterHeist(id).ok
    case 'rematch':
      return game.proposeRematch(id, true).ok
    case 'exit':
      return game.takeExit(id, action.id).ok
    case 'assign':
      return game.assignToken(id, action.token).ok
    case 'voteChange':
      return game.voteChange(id, action.index).ok
    case 'dealer':
      return game.dealerChoose(id, action.indices).ok
    case 'joker':
      return game.pickJoker(id, action.index).ok
    case 'scan':
      return game.voteScan(id, action.question, action.value).ok
    case 'voteSpecialist':
      return game.voteSpecialist(id, action.pick).ok
    case 'wait':
      return false
  }
}

export interface BotMove {
  id: string
  action: BotAction
  notes: PrivateNote[]
  /** 판·라운드가 넘어갔거나 카드가 오갔다 — 사람들에게 손패를 다시 보내야 한다. */
  hands: boolean
}

export interface BotTableOptions {
  level?: BotLevel
  rng?: () => number
  /** 시험에서 사이를 고정한다. 없으면 봇마다 망설임에 따라 다르다. */
  delayMs?: number | null
  /** 이 봇들이 하지 않을 것. 연습판은 다음 판으로 넘기지 않는다. */
  skip?: BotAction['kind'][]
}

/**
 * 한 판의 봇들. 판을 들여다보고 다음 한 수를 예약한다.
 *
 * 예약은 언제나 하나뿐이다 — 상태가 바뀔 때마다(`poke`) 지우고 다시 건다. 사람이 중간에
 * 토큰을 뺏어도 그다음 상태에서 다시 생각한다. 봇은 돌아가며 맡아 한 봇만 바쁘지 않다.
 */
export class BotTable {
  private readonly game: Game
  private brains: BotBrain[]
  private readonly level: BotLevel
  private readonly rng: (() => number) | undefined
  private readonly onMoved: (move: BotMove) => void
  private readonly delayMs: number | null
  private readonly skip: Set<BotAction['kind']>
  private turn = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(game: Game, botIds: string[], onMoved: (move: BotMove) => void, options: BotTableOptions = {}) {
    this.game = game
    this.onMoved = onMoved
    this.delayMs = options.delayMs ?? null
    this.skip = new Set(options.skip ?? [])
    this.level = options.level ?? 'normal'
    this.rng = options.rng
    this.brains = botIds.map((id) => new BotBrain(id, this.level, this.rng))
  }

  has(id: string): boolean {
    return this.brains.some((brain) => brain.id === id)
  }

  /** 끊긴 사람 자리를 맡는다. 다음 수부터 이 자리도 둔다. */
  seat(id: string): void {
    if (this.has(id)) return
    this.brains.push(new BotBrain(id, this.level, this.rng))
    this.poke()
  }

  /** 주인이 돌아왔다. 자리를 돌려준다. */
  unseat(id: string): void {
    this.brains = this.brains.filter((brain) => brain.id !== id)
    if (this.brains.length === 0) this.clear()
    else this.poke()
  }

  get size(): number {
    return this.brains.length
  }

  /** 상태가 달라졌다. 다음 한 수를 다시 예약한다. */
  poke(): void {
    if (this.stopped || this.brains.length === 0) return
    this.clear()
    this.schedule()
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  stop(): void {
    this.stopped = true
    this.clear()
  }

  /** 봇마다 「남의 토큰을 어떻게 읽었나」. 자기 패 이야기는 없다. */
  thoughts(): Record<string, string> {
    const view = this.game.view()
    const out: Record<string, string> = {}
    for (const brain of this.brains) {
      const text = brain.explain(view)
      if (text) out[brain.id] = text
    }
    return out
  }

  private schedule(): void {
    const brain = this.brains[this.turn % this.brains.length]
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.stopped) return
      const result = this.act()
      if (result === 'wait' && !this.stopped) this.schedule()
    }, this.delayMs ?? brain.thinkMs())
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  /** 봇 한 명이 한 번 움직인다. 먼저 할 일이 있는 봇이 둔다. */
  private act(): 'moved' | 'wait' | 'idle' {
    let waiting = false
    for (let i = 0; i < this.brains.length; i += 1) {
      const brain = this.brains[(this.turn + i) % this.brains.length]
      const action = askBot(this.game, brain)
      if (!action || this.skip.has(action.kind)) continue
      if (action.kind === 'wait') {
        waiting = true
        continue
      }
      const before = stage(this.game)
      const applied = applyBotAction(this.game, brain.id, action)
      if (!applied.ok) continue
      this.turn += i + 1
      this.onMoved({ id: brain.id, action, notes: applied.notes, hands: applied.notes.length > 0 || stage(this.game) !== before })
      return 'moved'
    }
    return waiting ? 'wait' : 'idle'
  }
}

function stage(game: Game): string {
  const view = game.view()
  return `${view.startedAt}:${view.heist}:${view.round}`
}
