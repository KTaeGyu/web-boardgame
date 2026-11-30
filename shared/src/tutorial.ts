/**
 * 혼자 해보는 판.
 *
 * 규칙은 하나도 새로 쓰지 않는다 — 봇도 Game 안에서는 그냥 자리 하나다. 여기 있는 것은
 * 「봇이 언제 무엇을 누르는가」와 「어디서 멈춰 무엇을 알려주는가」뿐이다.
 *
 * 봇의 머리는 `bot.ts` 다. 자리 하나가 받는 것(판 화면 + 자기 손패)만 받으므로 봇끼리도
 * 서로의 패를 모르고, 사람과 똑같이 토큰만 보고 맞춘다.
 *
 * 안내가 떠 있는 동안에는 판이 멈춘다. 읽는 사이에 봇이 움직이면 무엇을 읽었는지와
 * 화면에 무슨 일이 벌어졌는지가 어긋난다.
 */

import type { BotLevel, GameView } from '@the-gang/shared'

import { BotBrain, type BotAction } from './bot.ts'
import type { Game } from './engine.ts'

export interface TutorialTip {
  title: string
  text: string
  /**
   * 읽고 나서 바로 할 일. 화면의 어디를 누르라는 말이다.
   *
   * 규칙만 적어두면 처음 하는 사람은 안내를 닫은 자리에서 멈춘다 — 토큰을 눌러야
   * 가져온다는 것조차 어디에도 적혀 있지 않았다.
   */
  action: string
  /** 이 안내를 띄울 때인가. 위에서부터 차례로 한 번씩만 뜬다. */
  when: (view: GameView, humanId: string) => boolean
}

/**
 * 안내 대본.
 *
 * 규칙 설명이 중심이고, 공략에서 가져온 요령은 그 규칙을 처음 쓰는 자리에 얹었다.
 * 「지금 패 기준으로 집기」는 첫 선언에, 「완성되면 올리기」는 공용 카드가 처음 깔릴 때다.
 */
export const TIPS: TutorialTip[] = [
  {
    title: '말하지 않고 맞추는 게임입니다',
    text:
      '카드 이야기는 금지입니다. 「내 거 좋아」도 안 됩니다. 할 수 있는 말은 토큰 하나뿐입니다.\n\n' +
      '지금 받은 두 장과, 곧 가운데 깔릴 공용 카드를 합쳐 가장 센 다섯 장이 내 손입니다.',
    action: '가운데 놓인 토큰 중 하나를 눌러 가져오세요.',
    when: (view) => view.round === 1,
  },
  {
    title: '토큰은 순위 선언입니다',
    text:
      '작은 번호는 「내가 제일 약하다」, 큰 번호는 「내가 제일 세다」는 뜻입니다.\n\n' +
      '지금 내 패를 기준으로 집으세요. 나중에 좋아질 것 같다고 미리 큰 번호를 집으면, ' +
      '그 선언을 믿고 자기 자리를 정한 사람들이 통째로 어긋납니다.',
    action:
      '번호를 바꾸려면 다른 토큰을 누르고, 아예 물리려면 쥔 토큰을 다시 누르세요. ' +
      '모두가 하나씩 쥐면 아래 「확정」이 열립니다.',
    when: (view, humanId) =>
      view.round === 1 &&
      view.players.some((player) => player.id === humanId && player.currentToken !== null),
  },
  {
    title: '공용 카드 세 장이 깔렸습니다',
    text:
      '라운드마다 순위를 다시 정합니다. 남이 쥔 토큰도 뺏을 수 있고, 뺏긴 사람은 남은 것에서 다시 고릅니다.\n\n' +
      '족보가 완성됐다면 숫자를 올리고, 아직이라면 그대로 두는 편이 좋습니다. ' +
      '나를 앞지른 사람이 생겼다면 하나 내려 자리를 비켜주는 것도 방법입니다.',
    action: '바꿀 번호가 있으면 그 토큰을 누르고, 그대로 갈 거면 「확정」을 누르세요.',
    when: (view) => view.round === 2,
  },
  {
    title: '네 번째 카드입니다',
    text: '남은 선언이 두 번뿐입니다. 확신이 섰다면 자리를 굳히고, 아니라면 아직 바꿀 수 있습니다.',
    action: '토큰을 정하고 「확정」을 누르세요.',
    when: (view) => view.round === 3,
  },
  {
    title: '마지막 카드입니다',
    text: '이번이 마지막 선언입니다. 모두가 확정하면 카드를 공개합니다.',
    action: '마지막 번호를 정하고 「확정」을 누르세요.',
    when: (view) => view.round === 4,
  },
  {
    title: '토큰 순서대로 공개합니다',
    text:
      '1번 토큰을 쥔 사람부터 차례로 자기 카드를 엽니다. 약한 손에서 센 손으로 이어지면 금고가 열리고, ' +
      '한 번이라도 순서가 어긋나면 경보가 울립니다.',
    action: '내 자리가 반짝이면 내 차례입니다 — 내 카드를 눌러 여세요. 다 열리면 「나가기」로 연습을 마칩니다.',
    when: (view) => view.phase !== 'picking',
  },
]

export interface TutorialHooks {
  /** 봇이 무언가 눌렀다. 화면을 새로 보내야 한다. */
  onMoved: () => void
  /** 여기서 멈춘다. 사람이 닫을 때까지 봇은 움직이지 않는다. */
  onTip: (payload: { step: number; total: number; title: string; text: string; action: string }) => void
}

/**
 * 한 튜토리얼 방의 진행자.
 *
 * 스스로 판을 들여다보고 다음 한 수를 예약한다. 예약은 언제나 하나뿐이라,
 * 사람이 중간에 토큰을 뺏어도 그 다음 상태에서 다시 생각한다.
 */
export class Tutorial {
  private readonly game: Game
  private readonly bots: BotBrain[]
  private readonly humanId: string
  private readonly hooks: TutorialHooks
  /** 시험에서 사이를 고정한다. 없으면 봇마다 망설임에 따라 다르다. */
  private readonly delayMs: number | null
  /** 이번에 먼저 생각해 볼 봇. 돌아가며 맡아야 한 봇만 바쁘지 않다. */
  private turn = 0

  private timer: NodeJS.Timeout | null = null
  private fired = 0
  private waiting = false
  private stopped = false

  constructor(
    game: Game,
    humanId: string,
    botIds: string[],
    hooks: TutorialHooks,
    options: { delayMs?: number; level?: BotLevel; rng?: () => number } = {},
  ) {
    this.game = game
    this.humanId = humanId
    this.hooks = hooks
    this.delayMs = options.delayMs ?? null
    this.bots = botIds.map((id) => new BotBrain(id, options.level ?? 'normal', options.rng))
  }

  /** 상태가 달라졌다. 알릴 것이 있으면 멈추고, 없으면 다음 한 수를 예약한다. */
  poke(): void {
    if (this.stopped) return
    this.clear()

    const view = this.game.view()
    const tip = TIPS[this.fired]
    if (tip && tip.when(view, this.humanId)) {
      this.fired += 1
      this.waiting = true
      this.hooks.onTip({
        step: this.fired,
        total: TIPS.length,
        title: tip.title,
        text: tip.text,
        action: tip.action,
      })
      return
    }
    if (this.waiting) return

    this.schedule()
  }

  private schedule(): void {
    const bot = this.bots[this.turn % this.bots.length]
    this.timer = setTimeout(() => {
      this.timer = null
      const moved = this.act()
      if (moved === 'moved') this.hooks.onMoved()
      // 망설이는 봇이 있으면 판이 그대로여도 다시 들여다본다.
      else if (moved === 'wait' && !this.stopped) this.schedule()
    }, this.delayMs ?? bot.thinkMs())
  }

  /** 안내를 닫았다. 멈춰 있던 흐름을 잇는다. */
  resume(): void {
    this.waiting = false
    this.poke()
  }

  /** 봇마다 「남의 토큰을 어떻게 읽었나」. 화면의 (?) 에 뜬다. 자기 패 이야기는 없다. */
  thoughts(): Record<string, string> {
    const view = this.game.view()
    const out: Record<string, string> = {}
    for (const bot of this.bots) {
      const text = bot.explain(view)
      if (text) out[bot.id] = text
    }
    return out
  }

  /** 안내가 떠 있어 멈춘 중인가. 그동안은 사람 카드를 대신 열지 않는다. */
  isWaiting(): boolean {
    return this.waiting
  }

  stop(): void {
    this.stopped = true
    this.clear()
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** 봇 한 명이 한 번 움직인다. 차례를 돌려 가며 먼저 할 일이 있는 봇이 둔다. */
  private act(): 'moved' | 'wait' | 'idle' {
    const view: GameView = this.game.view()
    let waiting = false
    for (let i = 0; i < this.bots.length; i += 1) {
      const bot = this.bots[(this.turn + i) % this.bots.length]
      const action = bot.decide(view, this.game.handOf(bot.id) ?? [])
      if (!action) continue
      if (action.kind === 'wait') {
        waiting = true
        continue
      }
      if (this.apply(bot.id, action)) {
        this.turn += i + 1
        return 'moved'
      }
    }
    return waiting ? 'wait' : 'idle'
  }

  private apply(id: string, action: BotAction): boolean {
    if (action.kind === 'take') return this.game.takeToken(id, action.token).ok
    if (action.kind === 'ready') return this.game.setReady(id, true).ok
    if (action.kind === 'reveal') return this.game.revealCard(id).ok
    return false
  }
}
