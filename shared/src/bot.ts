/**
 * 봇의 머리.
 *
 * **자리에 앉은 한 사람이 받는 것만 받는다** — 판 화면(`GameView`)과 자기 손패. `Game` 은
 * 만지지 않는다. 남의 패를 엿볼 길이 구조로 없으니, 혼자 해보기(화면 안)와 사람 방(서버)에
 * 같은 코드를 그대로 끼운다.
 *
 * 생각하는 법:
 * 1. 상대마다 「있을 법한 손」을 여럿 뽑아 두고, 그 사람이 라운드마다 쥔 토큰과 얼마나
 *    맞는지로 무게를 준다(신호 읽기). 쥔 번호가 쌓일수록 범위가 좁아진다.
 * 2. 그 손들과 내 손을 겨뤄 「상대마다 나보다 약할 확률」을 낸다. 합이 내 아래에 있을
 *    사람 수의 기대값이고, 거기 1을 더한 것이 내가 노릴 번호다.
 * 3. 집을 수 있는 번호마다 값을 매긴다 — 노린 번호와의 거리, 지금 남들이 쥔 번호와의
 *    어긋남, 뺏는 값, 바꾸는 값. 가장 싼 것을 고른다.
 *
 * 토큰은 「지금 패」 기준 선언이라는 약속(안내 대본)을 따른다. 그래야 사람이 봇을 읽고,
 * 봇도 사람을 같은 잣대로 읽는다.
 */

import {
  AUTOMATIC_SPECIALISTS,
  SPECIALIST_NEEDS,
  fitsFact,
  VARIANTS,
  freshDeck,
  isJoker,
  rankValueOf,
  type BotLevel,
  type Card,
  type GameView,
  type VariantRules,
} from '@the-gang/shared'

export interface BotProfile {
  /** 노리는 번호에 얹는 흔들림(번호 칸 단위 표준편차). 일부러 하는 실수다. */
  noise: number
  /** 남의 토큰을 얼마나 흐리게 읽는가. 클수록 신호를 덜 믿는다. */
  readBlur: number
  /** 남이 쥔 것을 뺏을 때 치르는 값. 클수록 덜 뺏는다. */
  stealCost: number
  /** 쥔 것을 다른 번호로 바꿀 때 치르는 값. 왔다 갔다를 막는다. */
  switchCost: number
  /** 한 라운드에 뺏는 최대 횟수. 봇끼리 뺏고 뺏기는 싸움을 끊는다. */
  maxSteals: number
  /** 어긋남이 남은 채로 확정을 미루는 최대 번 수. */
  patience: number
  /** 상대 한 명당 뽑아 두는 손의 수. */
  particles: number
  /** 한 번 움직이기까지 두는 사이(ms). 망설일수록 위쪽으로 간다. */
  think: [number, number]
}

/*
 * 값은 봇끼리 수백 판을 돌려 성공률을 보고 맞췄다(test/bot.test.ts 의 측정).
 * 쉬움은 남의 토큰을 거의 안 보고, 어려움은 잘 안 틀린다.
 */
export const BOT_PROFILES: Record<BotLevel, BotProfile> = {
  easy: { noise: 0.9, readBlur: 0.4, stealCost: 2.6, switchCost: 0.6, maxSteals: 1, patience: 0, particles: 60, think: [1100, 2300] },
  normal: { noise: 0.4, readBlur: 0.15, stealCost: 1.8, switchCost: 0.35, maxSteals: 2, patience: 1, particles: 120, think: [800, 1900] },
  hard: { noise: 0.1, readBlur: 0.06, stealCost: 1.8, switchCost: 0.3, maxSteals: 3, patience: 2, particles: 200, think: [600, 1500] },
}

export type BotAction =
  | { kind: 'take'; token: number }
  | { kind: 'ready' }
  | { kind: 'reveal' }
  /** 결과를 봤다 — 다음 판으로. */
  | { kind: 'continue' }
  /** 게임이 끝나고 누가 재경기를 내면 따른다. */
  | { kind: 'rematch' }
  /** 망설인다. 잠시 뒤에 다시 생각해야 한다. */
  | { kind: 'wait' }
  /** 퇴장 칩(4라운드). */
  | { kind: 'exit'; id: number }
  /** 「통신두절」에 걸린 사람의 토큰을 대신 집어 준다. */
  | { kind: 'assign'; token: number }
  | { kind: 'voteChange'; index: number }
  | { kind: 'dealer'; indices: number[] }
  | { kind: 'joker'; index: number }
  /** 「조율가」 넘길 카드 · 「사기꾼」 외웠다. */
  | { kind: 'setup'; cardIndex?: number }
  | { kind: 'discard'; cardIndex: number }
  | { kind: 'scan'; question: 'rank' | 'category'; value: number }
  /** 해결사를 누가 쓸지 고른다. */
  | { kind: 'voteSpecialist'; pick: string }
  | { kind: 'useSpecialist'; targetId?: string; value?: number; cardIndex?: number }

/** 그 자리에만 따로 가는 것(`game:dealerPick`·`game:jokerPick` 과 같은 것). */
export interface BotSecrets {
  dealerPick?: { cards: Card[]; need: number } | null
  jokerPick?: Card[] | null
  /** 「정보원」으로 내가 본 남의 카드(쪽지와 같은 것). */
  shown?: { fromId: string; card: Card }[]
}

/** 내 자리가 이만큼 흔들리면(순위 분산 + 어긋남) 퇴장 칩을 먼저 집는다. */
const EXIT_DOUBT = 0.6

/** 기준 손 묶음의 크기. 백분위를 잴 자리다. */
const POOL = 160

/** 어긋남 하나의 값. 노린 번호에서 한 칸 벗어나는 것보다 무겁다. */
const VIOLATION = 1.5

/** 버릇을 믿기 전에 깔아 두는 「버릇 없음」의 무게(라운드 수). 몇 판은 봐야 기운다. */
const HABIT_PRIOR = 6

/** 한 사람의 버릇 — 쥔 번호가 실제 세기보다 얼마나 높게(+)·낮게(−) 나왔나. */
interface Habit {
  sum: number
  count: number
}

interface Particle {
  hole: Card[]
  /** 라운드(1..4)별 세기. 한 번 잰 것은 다시 재지 않는다. */
  strength: (number | undefined)[]
}

export class BotBrain {
  readonly id: string
  readonly profile: BotProfile
  private readonly rng: () => number

  /** 지금 판의 열쇠. 바뀌면 기억을 비운다. */
  private heistKey = ''
  private roundKey = ''
  private particles = new Map<string, Particle[]>()
  /** 사람마다 마지막으로 맞춰 본 「밝혀진 사실」. 달라지면 손들을 다시 거른다. */
  private factKeys = new Map<string, string>()
  /** 공용 카드 묶음 → 무작위 손들의 세기(오름차순). */
  private pools = new Map<string, number[]>()
  private steals = 0
  /** 이번 라운드에 내 것을 가져간 사람들. 바로 되뺏으면 싸움이 된다. */
  private lostTo = new Set<string>()
  /** 지난번에 쥐고 있던 번호. 사라졌으면 누가 가져갔는지 본다. */
  private held: number | null = null
  private hesitations = 0
  /** 퇴장 칩을 남에게 미룬 번 수. 다 미루면 판이 멈추니 끝내는 집는다. */
  private exitWaits = 0
  /** 사람마다의 버릇. 판이 끝나 패가 열릴 때마다 쌓이고, 판이 바뀌어도 남는다. */
  private habits = new Map<string, Habit>()
  private learnedKey = ''
  /** 마지막으로 잰 어긋남. 망설이는 시간에 쓴다. */
  private doubt = 0

  constructor(id: string, level: BotLevel | BotProfile = 'normal', rng: () => number = Math.random) {
    this.id = id
    this.profile = typeof level === 'string' ? BOT_PROFILES[level] : level
    this.rng = rng
  }

  /** 다음 한 수까지 둘 사이. 망설임이 클수록 오래 본다. */
  thinkMs(): number {
    const [low, high] = this.profile.think
    const lean = Math.min(1, this.doubt) * 0.5 + this.rng() * 0.5
    return Math.round(low + (high - low) * lean)
  }

  /**
   * 플레이어에게 보일 「이 봇이 남의 토큰을 어떻게 읽었나」. 판단한 적이 없으면 null.
   *
   * **자기 패는 말하지 않는다** — 카드 이야기는 금지다. 남이 쥔 번호로 그 사람의 패를
   * 어떻게 보는지만 말한다. 그 읽는 법을 배우는 것이 연습의 목적이다.
   */
  explain(view: GameView): string | null {
    if (view.phase !== 'picking' || this.particles.size === 0) return null
    const label = (token: number) => `${view.tokenValues?.[token - 1] ?? token}번`
    const lines: string[] = []
    view.players.forEach((player, at) => {
      if (player.id === this.id) return
      const particles = this.particles.get(player.id) ?? []
      const seen = [
        ...player.history.flatMap((token, index) =>
          token !== null && index + 1 < view.round ? [`${index + 1}라운드 ${label(token)}`] : [],
        ),
        ...(player.currentToken !== null ? [`지금 ${label(player.currentToken)}`] : []),
      ]
      if (seen.length === 0 || particles.length === 0) {
        lines.push(`· ${player.displayName}: 아직 쥔 번호가 없어 모르겠어요`)
        return
      }
      const weights = this.weights(view, player, at, particles)
      let total = 0
      let sum = 0
      particles.forEach((particle, index) => {
        const q = this.percentile(view, at, view.round, this.strengthAt(view, particle, at, view.round))
        total += weights[index]
        sum += weights[index] * q
      })
      const mean = total > 0 ? sum / total : 0.5
      const read = mean >= 0.62 ? '센 패로 보여요' : mean <= 0.38 ? '약한 패로 보여요' : '중간쯤으로 보여요'
      const habit = this.habits.get(player.id)
      const lean = habit && habit.count >= 4 ? this.habitOf(player.id) : 0
      const note =
        lean < -0.08 ? ' (늘 낮게 쥐는 편이라 조금 높게 읽어요)' : lean > 0.08 ? ' (늘 높게 쥐는 편이라 조금 낮게 읽어요)' : ''
      lines.push(`· ${player.displayName}: ${seen.join(' · ')} → ${read}${note}`)
    })
    if (this.hesitations > 0 && this.doubt > 0.6) lines.push('순서가 어긋나 보여서 확정을 잠깐 미루고 있어요.')
    return lines.join('\n')
  }

  /** 지금 할 일 하나. 할 것이 없으면 null. */
  decide(view: GameView, hole: readonly Card[], secrets: BotSecrets = {}): BotAction | null {
    const me = view.players.find((player) => player.id === this.id)
    if (!me) return null

    if (view.phase === 'revealing') {
      return view.reveal?.order[view.reveal.revealed] === this.id ? { kind: 'reveal' } : null
    }
    if (view.phase === 'showdown') {
      this.learn(view)
      return view.continued.includes(this.id) ? null : { kind: 'continue' }
    }
    if (view.phase === 'gameOver') {
      return view.rematch.proposed && !view.rematch.agreed.includes(this.id) ? { kind: 'rematch' } : null
    }
    if (view.phase === 'setup') return this.setupMove(view, hole)
    if (view.phase === 'scanning') return this.scanMove(view, hole)
    if (view.phase !== 'picking') return null

    // 토큰보다 먼저 끝내야 하는 단계들. 열려 있는 동안은 토큰을 못 만진다.
    if (secrets.jokerPick?.length) return { kind: 'joker', index: this.jokerChoice(view, hole, secrets.jokerPick) }
    if (view.jokerPicking.length > 0) return null
    if (view.dealer?.picking) {
      return view.dealer.id === this.id && secrets.dealerPick ? this.dealerMove(view, hole, secrets.dealerPick) : null
    }
    if (view.changeVote?.open) {
      return view.changeVote.voted.includes(this.id) ? null : { kind: 'voteChange', index: this.changeChoice(view) }
    }
    if (hole.length === 0) return null
    if (view.discardingId === this.id) return { kind: 'discard', cardIndex: this.discardChoice(view, hole) }
    if (view.silencedId === this.id) return null

    this.remember(view, hole, secrets)
    const belief = this.weakerOdds(view, hole)

    const silenced = view.players.find((player) => player.id === view.silencedId && player.id !== this.id)
    if (silenced && silenced.currentToken === null) return this.assignMove(view, silenced)

    const specialist = this.specialistMove(view, hole)
    if (specialist) return specialist

    const choice = this.choose(view, belief)

    if (choice !== null && choice !== me.currentToken) {
      if (this.holderOf(view, choice)) this.steals += 1
      this.hesitations = 0
      this.held = choice
      return { kind: 'take', token: choice }
    }
    if (me.currentToken === null) return view.lockedTokens.length > 0 ? { kind: 'wait' } : null

    const exit = this.exitMove(view, belief)
    if (exit) return exit
    if (me.ready || !view.canConfirm) return null

    // 어긋남이 남았으면 잠깐 더 본다 — 누가 비켜 줄 수도 있다. 오래는 아니다.
    if (this.doubt > 0.6 && this.hesitations < this.profile.patience) {
      this.hesitations += 1
      return { kind: 'wait' }
    }
    return { kind: 'ready' }
  }

  /**
   * 판이 끝나 패가 열렸다. 그 사람이 라운드마다 쥔 번호와, 그 패가 그때 실제로 어디쯤이었는지를
   * 견주어 버릇으로 쌓는다. 「늘 한 칸 낮게 쥔다」는 사람의 3번을 다음 판부터 조금 높게 읽는다.
   */
  private learn(view: GameView): void {
    const key = `${view.startedAt}:${view.heist}`
    if (key === this.learnedKey) return
    this.learnedKey = key
    const n = view.players.length
    const rules = VARIANTS[view.variant]
    view.players.forEach((player, at) => {
      if (player.id === this.id || !player.hole) return
      const habit = this.habits.get(player.id) ?? { sum: 0, count: 0 }
      player.history.forEach((token, index) => {
        const round = index + 1
        // 변화 투표는 지난 공용이 남아 있지 않다. 마지막 라운드만 잰다.
        if (token === null || (rules.changeVote && round < 4)) return
        const strength = strengthOf(rules, player.hole!, this.communityAt(view, at, round))
        habit.sum += token / (n + 1) - this.percentile(view, at, round, strength)
        habit.count += 1
      })
      this.habits.set(player.id, habit)
    })
  }

  /** 그 사람의 번호를 읽을 때 빼 줄 몫. 볼 판이 적으면 0 쪽으로 당긴다. */
  private habitOf(playerId: string): number {
    const habit = this.habits.get(playerId)
    return habit ? habit.sum / (habit.count + HABIT_PRIOR) : 0
  }

  /** 판·라운드가 바뀌었으면 기억을 갈고, 공용에 나온 카드를 쥔 손은 다시 뽑는다. */
  private remember(view: GameView, hole: readonly Card[], secrets: BotSecrets = {}): void {
    const heistKey = `${view.startedAt}:${view.heist}`
    if (heistKey !== this.heistKey) {
      this.heistKey = heistKey
      this.particles.clear()
      this.pools.clear()
      this.factKeys.clear()
    }
    const roundKey = `${heistKey}:${view.round}`
    if (roundKey !== this.roundKey) {
      this.roundKey = roundKey
      this.steals = 0
      this.hesitations = 0
      this.exitWaits = 0
      this.lostTo.clear()
      this.held = null
    }
    const me = view.players.find((player) => player.id === this.id)
    if (this.held !== null && me?.currentToken !== this.held) {
      const taker = view.players.find((player) => player.id !== this.id && player.currentToken === this.held)
      if (taker) this.lostTo.add(taker.id)
    }
    this.held = me?.currentToken ?? null

    const seen = new Set<Card>([...hole, ...view.community])
    const unknown = freshDeck().filter((card) => !seen.has(card))
    const rules = VARIANTS[view.variant]
    for (const player of view.players) {
      if (player.id === this.id) continue
      /*
       * 해결사가 밝힌 것(그림카드 수·합·족보 이름·몇 장)과 정보원으로 본 카드.
       * 안 맞는 손은 버리고 맞는 손만 다시 뽑는다. 사실이 새로 생길 때 한 번만 거른다.
       */
      const facts = view.announcements.flatMap((one) => (one.fact && one.fact.id === player.id ? [one.fact] : []))
      const must = (secrets.shown ?? [])
        .filter((one) => one.fromId === player.id && !seen.has(one.card))
        .map((one) => one.card)
        .slice(0, view.holeCount)
      const key = JSON.stringify([facts, must])
      const fresh = this.factKeys.get(player.id) !== key
      this.factKeys.set(player.id, key)
      const fits = (cards: readonly Card[]) =>
        must.every((card) => cards.includes(card)) && facts.every((fact) => fitsFact(fact, cards, rules))

      const list = this.particles.get(player.id) ?? []
      const kept = list.filter(
        (particle) => particle.hole.every((card) => !seen.has(card)) && (!fresh || fits(particle.hole)),
      )
      const rest = unknown.filter((card) => !must.includes(card))
      // 드문 사실(예: 스트레이트)이면 맞는 손을 다 못 찾을 수 있다 — 찾은 것을 되풀어 채운다.
      let budget = facts.length > 0 ? 4000 : 0
      while (kept.length < this.profile.particles) {
        const drawn = [...must, ...this.draw(rest, view.holeCount - must.length)]
        if (budget > 0 && !fits(drawn)) {
          budget -= 1
          continue
        }
        if (budget === 0 && facts.length > 0 && kept.length > 0 && !fits(drawn)) {
          const copy = kept[Math.floor(this.rng() * kept.length)]
          kept.push({ hole: [...copy.hole], strength: [] })
          continue
        }
        kept.push({ hole: drawn, strength: [] })
      }
      this.particles.set(player.id, kept)
    }
  }

  /** 상대마다 「나보다 약할 확률」. */
  private weakerOdds(view: GameView, hole: readonly Card[]): Map<string, number> {
    const rules = VARIANTS[view.variant]
    const seats = view.players.length
    const myAt = view.players.findIndex((player) => player.id === this.id)
    const mine = strengthOf(rules, hole, rules.communityFor(view.community, myAt, seats))

    const odds = new Map<string, number>()
    view.players.forEach((player, at) => {
      if (player.id === this.id) return
      const particles = this.particles.get(player.id) ?? []
      const weights = this.weights(view, player, at, particles)
      let total = 0
      let weaker = 0
      particles.forEach((particle, index) => {
        const theirs = this.strengthAt(view, particle, at, view.round)
        const w = weights[index]
        total += w
        weaker += theirs < mine ? w : theirs === mine ? w / 2 : 0
      })
      odds.set(player.id, total > 0 ? weaker / total : 0.5)
    })
    return odds
  }

  /**
   * 손 하나가 그 사람이 쥔 토큰들과 얼마나 맞는가.
   *
   * n 명 중 t 번째로 약한 사람의 백분위는 평균 t/(n+1) 근처에 모인다(순서통계량).
   * 그 퍼짐에 내가 신호를 흐리게 읽는 만큼을 더해 정규분포로 본다. 지금 쥐고 있는
   * 토큰은 아직 바뀔 수 있으니 더 흐리게 읽는다.
   */
  private weights(
    view: GameView,
    player: GameView['players'][number],
    at: number,
    particles: Particle[],
    /** 라운드가 다 끝난 뒤(스캔) — 네 라운드 이력을 다 읽는다. */
    final = false,
  ): number[] {
    const n = view.players.length
    const rules = VARIANTS[view.variant]
    const signals: { round: number; token: number; blur: number }[] = []
    player.history.forEach((token, index) => {
      const round = index + 1
      // 변화 투표는 지난 라운드의 공용이 지금과 달라 그때의 손을 다시 잴 수 없다.
      if (token === null || (rules.changeVote && round < 4)) return
      if (final ? round <= 4 : round < view.round) signals.push({ round, token, blur: this.profile.readBlur })
    })
    if (!final && player.currentToken !== null) {
      signals.push({ round: view.round, token: player.currentToken, blur: this.profile.readBlur * 1.6 })
    }
    if (signals.length === 0) return particles.map(() => 1)

    const logs = particles.map((particle) => {
      let log = 0
      for (const signal of signals) {
        const strength = this.strengthAt(view, particle, at, signal.round)
        const q = this.percentile(view, at, signal.round, strength)
        const t = signal.token
        const mean = t / (n + 1) - this.habitOf(player.id)
        const spread = (t * (n - t + 1)) / ((n + 1) * (n + 1) * (n + 2)) + signal.blur * signal.blur
        log -= ((q - mean) * (q - mean)) / (2 * spread)
      }
      return log
    })
    const top = Math.max(...logs)
    return logs.map((log) => Math.exp(log - top))
  }

  /** 그 사람이 그 라운드에 쓸 수 있던 공용 카드. */
  private communityAt(view: GameView, at: number, round: number): readonly Card[] {
    const rules = VARIANTS[view.variant]
    const seats = view.players.length
    const shown = rules.changeVote ? view.community : view.community.slice(0, rules.dealt(round as 1, seats))
    return rules.communityFor(shown, at, seats)
  }

  private strengthAt(view: GameView, particle: Particle, at: number, round: number): number {
    const cached = particle.strength[round]
    if (cached !== undefined) return cached
    const value = strengthOf(VARIANTS[view.variant], particle.hole, this.communityAt(view, at, round))
    particle.strength[round] = value
    return value
  }

  /** 무작위 손들 사이에서 이 세기가 어디쯤인가(0..1). */
  private percentile(view: GameView, at: number, round: number, strength: number): number {
    const community = this.communityAt(view, at, round)
    const key = community.join('')
    let pool = this.pools.get(key)
    if (!pool) {
      const seen = new Set<Card>(community)
      const unknown = freshDeck().filter((card) => !seen.has(card))
      const rules = VARIANTS[view.variant]
      pool = Array.from({ length: POOL }, () => strengthOf(rules, this.draw(unknown, view.holeCount), community))
      pool.sort((a, b) => a - b)
      this.pools.set(key, pool)
    }
    let below = 0
    let equal = 0
    for (const value of pool) {
      if (value < strength) below += 1
      else if (value === strength) equal += 1
      else break
    }
    return (below + equal / 2) / pool.length
  }

  /**
   * 어느 번호를 쥘 것인가. 쥘 수 있는 번호마다 값을 매겨 가장 싼 것.
   *
   * 남이 쥔 번호와의 어긋남: 나보다 약하다고 본 사람이 내 위 번호를 쥐었거나, 세다고 본
   * 사람이 아래 번호를 쥐었으면 그 확률만큼 값을 치른다. 뺏으면 그 사람은 다시 고를
   * 것이므로 그 사람과의 어긋남은 세지 않는다.
   */
  private choose(view: GameView, odds: Map<string, number>): number | null {
    const me = view.players.find((player) => player.id === this.id)!
    const expected = [...odds.values()].reduce((sum, p) => sum + p, 0)
    const target = expected + 1 + this.gauss() * this.profile.noise

    const locked = new Set(view.lockedTokens)
    const stuck = new Set(view.stuckTokens)
    // 퇴장 칩을 쥔 사람은 결과 공개에서 빠진다 — 그 사람의 번호는 순서에 안 든다.
    const out = new Set(view.round === 4 ? view.exitChips.flatMap((chip) => (chip.holder ? [chip.holder] : [])) : [])
    const free = view.centerTokens.filter((token) => !locked.has(token))
    if (out.has(this.id)) return me.currentToken ?? free[0] ?? null
    const options: number[] = [...free]
    if (me.currentToken !== null) options.push(me.currentToken)
    if (this.steals < this.profile.maxSteals) {
      for (const player of view.players) {
        const token = player.currentToken
        // 「통신두절」인 사람 것을 뺏으면 그 사람은 스스로 다시 못 집는다.
        if (player.id === this.id || token === null || player.ready || player.id === view.silencedId) continue
        if (locked.has(token) || stuck.has(token)) continue
        options.push(token)
      }
    }
    // 붙박이(소음 감지기·환기구)로 내 것이 굳었으면 옮길 수 없다.
    if (me.currentToken !== null && stuck.has(me.currentToken)) return me.currentToken
    if (options.length === 0) return null

    let best: number | null = null
    let bestCost = Number.POSITIVE_INFINITY
    let bestDoubt = 0
    for (const token of options) {
      const holder = this.holderOf(view, token)
      let violation = 0
      for (const player of view.players) {
        if (player.id === this.id || player.id === holder?.id || player.currentToken === null || out.has(player.id)) continue
        const p = odds.get(player.id) ?? 0.5
        violation += player.currentToken < token ? 1 - p : p
      }
      let cost = Math.abs(token - target) + VIOLATION * violation
      if (holder) cost += this.profile.stealCost * (this.lostTo.has(holder.id) ? 2.5 : 1)
      if (me.currentToken !== null && token !== me.currentToken) cost += this.profile.switchCost
      if (cost < bestCost) {
        best = token
        bestCost = cost
        bestDoubt = violation
      }
    }
    this.doubt = bestDoubt
    return best
  }

  /**
   * 퇴장 칩. 쥔 사람은 결과 공개에서 빠지므로, **자리가 가장 흔들리는 사람**이 쥐는 것이 낫다.
   * 내 순위가 애매하면(남마다 「나보다 약할 확률」이 반반에 가까우면) 먼저 집는다.
   * 아니면 남에게 미루다가, 모두가 토큰을 쥐었는데도 칩이 남아 있으면 집는다 — 안 그러면 판이 멈춘다.
   */
  /**
   * 해결사 — 표는 전원이 같은 사람을 골라야 정해진다. 봇이 표를 안 내면 사람만으로는
   * 영영 못 정하니, 남이 낸 표가 있으면 가장 많은 쪽으로 모은다. 같으면 내가 아닌 쪽 —
   * 스스로 나선 사람(대개 사람)에게 비켜 준다. 아무도 안 냈으면 2라운드부터 내가 나선다.
   */
  private specialistMove(view: GameView, hole: readonly Card[]): BotAction | null {
    const card = view.specialist
    if (card === null || view.specialistUsed || AUTOMATIC_SPECIALISTS.includes(card)) return null
    const vote = view.specialistVote
    if (vote?.decided) return vote.decided === this.id ? this.specialistUse(view, hole, card) : null

    const mine = vote?.votes.find((one) => one.voterId === this.id)?.pick ?? null
    const tally = new Map<string, number>()
    for (const one of vote?.votes ?? []) {
      if (one.voterId !== this.id) tally.set(one.pick, (tally.get(one.pick) ?? 0) + 1)
    }
    if (tally.size === 0) {
      if (mine !== null || view.round < 2 || !view.players.find((p) => p.id === this.id)?.currentToken) return null
      return { kind: 'voteSpecialist', pick: this.id }
    }
    const top = Math.max(...tally.values())
    const seats = view.players.map((player) => player.id)
    const best = [...tally]
      .filter(([, count]) => count === top)
      .map(([pick]) => pick)
      .sort((a, b) => Number(a === this.id) - Number(b === this.id) || seats.indexOf(a) - seats.indexOf(b))[0]
    return best === mine ? null : { kind: 'voteSpecialist', pick: best }
  }

  /** 정해진 사람이 나다. 고를 것이 있으면 무난한 쪽으로. 결과는 사람에게 보이는 몫이다. */
  private specialistUse(view: GameView, hole: readonly Card[], card: number): BotAction {
    const needs = SPECIALIST_NEEDS[card as keyof typeof SPECIALIST_NEEDS]
    const at = view.players.findIndex((player) => player.id === this.id)
    const next = view.players[(at + 1) % view.players.length]
    const action: BotAction = { kind: 'useSpecialist' }
    if (needs.target) action.targetId = next.id
    if (needs.ownCard) {
      // 가장 높은 카드 — 보여 줘도 「센 쪽인지」만 알려 준다.
      let high = 0
      hole.forEach((one, index) => {
        if (rankValueOf(one) > rankValueOf(hole[high])) high = index
      })
      action.cardIndex = high
    }
    // 공용에 가장 높이 나온 숫자를 몇 장 가졌나 — 페어·트리플을 가르는 물음이다.
    if (needs.value) {
      const shown = view.community.map((one) => rankValueOf(one)).filter((v) => v >= 2 && v <= 14)
      action.value = shown.length > 0 ? Math.max(...shown) : 14
    }
    return action
  }

  private exitMove(view: GameView, odds: Map<string, number>): BotAction | null {
    if (view.round !== 4 || view.exitChips.length === 0) return null
    if (view.exitChips.some((chip) => chip.holder === this.id)) return null
    const free = view.exitChips.find((chip) => chip.holder === null && !chip.locked)
    if (!free) return null
    const spread = [...odds.values()].reduce((sum, p) => sum + p * (1 - p), 0) + this.doubt
    if (spread >= EXIT_DOUBT) return { kind: 'exit', id: free.id }
    if (!view.players.every((player) => player.currentToken !== null)) return null
    if (this.exitWaits <= this.profile.patience) {
      this.exitWaits += 1
      return { kind: 'wait' }
    }
    return { kind: 'exit', id: free.id }
  }

  /** 「통신두절」 — 그 사람이 지난 라운드에 쥔 번호에 가장 가까운 것을 쥐여 준다. */
  private assignMove(view: GameView, silenced: GameView['players'][number]): BotAction {
    const locked = new Set(view.lockedTokens)
    const free = view.centerTokens.filter((token) => !locked.has(token))
    if (free.length === 0) return { kind: 'wait' }
    const last = [...silenced.history].reverse().find((token) => token !== null) ?? view.players.length
    const token = free.reduce((best, one) => (Math.abs(one - last) < Math.abs(best - last) ? one : best))
    return { kind: 'assign', token }
  }

  /** 「조율가」는 가장 낮은 카드를 넘기고, 「사기꾼」은 외웠다고만 한다. */
  private setupMove(view: GameView, hole: readonly Card[]): BotAction | null {
    const setup = view.setup
    if (!setup || setup.done.includes(this.id) || hole.length === 0) return null
    if (setup.kind === 'memorize') return { kind: 'setup' }
    let low = 0
    hole.forEach((card, index) => {
      if (rankValueOf(card) < rankValueOf(hole[low])) low = index
    })
    return { kind: 'setup', cardIndex: low }
  }

  /**
   * 바꿀 공용 카드 — 가장 낮은 카드(같으면 앞자리). 표는 다 낼 때까지 서로 안 보이니,
   * 모두가 같은 잣대로 고르면 한 장으로 모인다.
   */
  private changeChoice(view: GameView): number {
    let low = 0
    view.community.forEach((card, index) => {
      if (rankValueOf(card) < rankValueOf(view.community[low])) low = index
    })
    return low
  }

  /** 조커 대신 뽑은 두 장 중 내 손이 더 세지는 쪽. 둘 다 조커면 앞의 것(다시 뽑는다). */
  private jokerChoice(view: GameView, hole: readonly Card[], cards: readonly Card[]): number {
    const rules = VARIANTS[view.variant]
    const at = view.players.findIndex((player) => player.id === this.id)
    const community = rules.communityFor(view.community, at, view.players.length)
    let best = 0
    let bestValue = Number.NEGATIVE_INFINITY
    cards.forEach((card, index) => {
      if (isJoker(card)) return
      const value = strengthOf(rules, [...hole, card], community)
      if (value > bestValue) {
        best = index
        bestValue = value
      }
    })
    return best
  }

  /**
   * 딜러가 공용으로 낼 카드. 변형 1 은 내 손에서 내므로 남는 손이 가장 센 묶음을,
   * 2·3 은 뽑아 둔 것 중 아무거나 하나를 빼고 낸다.
   */
  private dealerMove(view: GameView, hole: readonly Card[], pick: { cards: Card[]; need: number }): BotAction {
    const all = pick.cards.map((_, index) => index)
    if (view.dealer?.mode !== 1) {
      const drop = Math.floor(this.rng() * all.length)
      return { kind: 'dealer', indices: all.filter((index) => index !== drop).slice(0, pick.need) }
    }
    const rules = VARIANTS[view.variant]
    let best = all.slice(0, pick.need)
    let bestValue = Number.NEGATIVE_INFINITY
    for (const chosen of combinations(all, pick.need)) {
      const kept = hole.filter((_, index) => !chosen.includes(index))
      const value = strengthOf(rules, kept, [...view.community, ...chosen.map((index) => hole[index])])
      if (value > bestValue) {
        best = chosen
        bestValue = value
      }
    }
    return { kind: 'dealer', indices: best }
  }

  /** 한 장을 더 받았다 — 버려도 손이 가장 덜 약해지는 카드. */
  private discardChoice(view: GameView, hole: readonly Card[]): number {
    const rules = VARIANTS[view.variant]
    const at = view.players.findIndex((player) => player.id === this.id)
    const community = rules.communityFor(view.community, at, view.players.length)
    let best = 0
    let bestValue = Number.NEGATIVE_INFINITY
    hole.forEach((_, index) => {
      const value = strengthOf(rules, hole.filter((__, other) => other !== index), community)
      if (value > bestValue) {
        best = index
        bestValue = value
      }
    })
    return best
  }

  /**
   * 스캔. 남이 이미 낸 표가 있으면 그중 가장 많은 쪽으로 모은다 — 다 같은 답이어야 정해진다.
   * 아무도 안 냈으면 지목된 사람이 네 라운드 동안 쥔 번호로 읽은 손에서 가장 그럴듯한 답.
   */
  private scanMove(view: GameView, hole: readonly Card[]): BotAction | null {
    const scan = view.scan
    if (!scan || scan.targetId === this.id) return null
    for (const question of scan.questions) {
      if (question.decided !== null) continue
      const mine = question.votes.find((vote) => vote.playerId === this.id)?.value
      const counts = new Map<number, number>()
      for (const vote of question.votes) {
        if (vote.playerId !== this.id) counts.set(vote.value, (counts.get(vote.value) ?? 0) + 1)
      }
      let want: number
      if (counts.size > 0) {
        const top = Math.max(...counts.values())
        const tops = [...counts.keys()].filter((value) => counts.get(value) === top)
        want = mine !== undefined && tops.includes(mine) ? mine : tops[0]
      } else {
        want = mine ?? this.scanGuess(view, hole, scan.targetId, question.kind)
      }
      if (want !== mine) return { kind: 'scan', question: question.kind, value: want }
    }
    return null
  }

  private scanGuess(view: GameView, hole: readonly Card[], targetId: string, kind: 'rank' | 'category'): number {
    const at = view.players.findIndex((player) => player.id === targetId)
    const target = view.players[at]
    const known = new Set<Card>([...hole, ...view.community, ...view.players.flatMap((player) => player.hole ?? [])])
    let particles = (this.particles.get(targetId) ?? []).filter((particle) => particle.hole.every((card) => !known.has(card)))
    if (particles.length === 0) {
      const unknown = freshDeck().filter((card) => !known.has(card))
      particles = Array.from({ length: this.profile.particles }, () => ({ hole: this.draw(unknown, view.holeCount), strength: [] }))
    }
    const weights = this.weights(view, target, at, particles, true)
    const score = new Map<number, number>()
    particles.forEach((particle, index) => {
      const w = weights[index]
      if (kind === 'category') {
        const category = Math.floor(this.strengthAt(view, particle, at, 4))
        score.set(category, (score.get(category) ?? 0) + w)
      } else {
        for (const rank of new Set(particle.hole.map(rankValueOf))) {
          score.set(rank, (score.get(rank) ?? 0) + w)
        }
      }
    })
    let best = kind === 'rank' ? 14 : 1
    let bestScore = -1
    for (const [value, total] of score) {
      if (total > bestScore) {
        best = value
        bestScore = total
      }
    }
    return best
  }

  private holderOf(view: GameView, token: number) {
    return view.players.find((player) => player.id !== this.id && player.currentToken === token) ?? null
  }

  private draw(cards: readonly Card[], count: number): Card[] {
    const picked = new Set<number>()
    while (picked.size < Math.min(count, cards.length)) picked.add(Math.floor(this.rng() * cards.length))
    return [...picked].map((index) => cards[index])
  }

  private gauss(): number {
    const u = Math.max(this.rng(), 1e-9)
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.rng())
  }
}

/** 손의 세기를 수 하나로. 같은 라운드의 손끼리만 견준다. */
export function strengthOf(rules: VariantRules, hole: readonly Card[], community: readonly Card[]): number {
  if (hole.length + community.length >= 5) {
    try {
      return rules.evaluate(hole, community).score.reduce((acc, part, index) => acc + part / Math.pow(64, index), 0)
    } catch {
      // 오마하처럼 공용이 덜 깔려 짝이 안 맞는 판은 아래 어림으로 간다.
    }
  }
  return partialStrength([...hole, ...community])
}

/** 다섯 장이 안 될 때 — 같은 끗수 묶음(페어·트리플…)과 높은 카드만으로 어림한다. */
function partialStrength(cards: readonly Card[]): number {
  const counts = new Map<number, number>()
  for (const card of cards) {
    if (card[0] === 'Z') continue
    const value = rankValueOf(card)
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])
  const shape = groups.map(([, count]) => count)
  const category = shape[0] >= 4 ? 7 : shape[0] === 3 ? 3 : shape[0] === 2 && shape[1] === 2 ? 2 : shape[0] === 2 ? 1 : 0
  return groups.reduce((acc, [rank], index) => acc + rank / Math.pow(64, index + 1), category)
}

function combinations(items: readonly number[], size: number): number[][] {
  if (size === 0) return [[]]
  return items.flatMap((item, index) => combinations(items.slice(index + 1), size - 1).map((rest) => [item, ...rest]))
}
