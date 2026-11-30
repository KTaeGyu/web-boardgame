/**
 * 게임 진행. 한 방에 하나씩 살아 있다.
 *
 * 소켓도 타이머도 모른다. 시간은 주입받고, 잠금은 「언제까지 잠겼는가」로만 적는다.
 * 그래야 토큰 잠금이나 라운드 전환을 실제로 기다리지 않고 검증할 수 있다.
 *
 * 은닉 정보는 여기서 새지 않는다. view() 는 쇼다운 전까지 누구의 홀카드도 담지 않고,
 * 내 카드를 보려면 handOf() 를 따로 물어야 한다.
 *
 * 도전자·해결사 카드는 이 안에서 규칙을 바꾼다. 어느 판에 무엇이 걸리는지는
 * ExtraDealer 가 정하고, 걸린 카드가 무엇을 하는지는 여기에 있다.
 */

import {
  ALARMS_TO_LOSE,
  ALARMS_TO_LOSE_MASTER,
  AUTO_CONFIRM_MS,
  AUTO_CONFIRM_RIVER_MS,
  REVEAL_AWAY_MS,
  REVEAL_TIMEOUT_MS,
  officialExitChips,
  tokenValuesFor,
  type TokenStyle,
  type DealerMode,
  DEALER_EXTRA,
  ROUNDS,
  TOKEN_LOCK_MS,
  VAULTS_TO_WIN,
  VAULTS_TO_WIN_DELUXE,
  VAULT_CARD_DARK,
  VAULT_CARD_IDS,
  AUTOMATIC_SPECIALISTS,
  CHALLENGES,
  JACK_CARD,
  SETUP_SPECIALISTS,
  SPECIALIST_NEEDS,
  displayNames,
  freshDeck,
  judgeShowdown,
  rankLabel,
  rankOf,
  rankValueOf,
  shuffle,
  type Announcement,
  type Card,
  type ChallengeId,
  type ErrorCode,
  type GameMode,
  type GamePhase,
  type GameView,
  type Result,
  type Round,
  type ScanState,
  type SetupState,
  type ShowdownEntry,
  type ShowdownResult,
  type SpecialistId,
  type PokerVariant,
  VARIANTS,
  type VariantRules,
  JOKER_CARDS,
  WILD_CARD,
  challengeFits,
  evaluateSpecial,
  isJoker,
  isWild,
  specialRules,
  type Stacked,
} from '@the-gang/shared'

import { ExtraDealer } from './extraDealer.ts'
import { cardSum, faceCount, rankCount, type HandFact } from './handFacts.ts'

function err<T>(code: ErrorCode, message: string): Result<T> {
  return { ok: false, code, message }
}

const OK: Result<null> = { ok: true, value: null }

const FACE_RANKS = new Set(['J', 'Q', 'K'])
/** 퇴장 칩의 잠금은 토큰 잠금과 같은 표에 둔다. 번호가 겹치지 않게 띄운다. */
const EXIT_LOCK = 1000

interface Seat {
  id: string
  nickname: string
  connected: boolean
  hole: Card[]
  /** 라운드별로 확정한 토큰. 인덱스 0 이 1라운드. */
  history: (number | null)[]
  /** 이번 라운드에 토큰마다 몇 번 가져갔나. 라운드가 넘어가면 비운다. */
  takes: Map<number, number>
  /** history 의 짝 — 확정한 토큰을 그 라운드에 몇 번 가져갔나. */
  takeHistory: (number | null)[]
  /** 조커를 바꾸려고 뽑은 두 장. 고르기 전까지는 손에 없다. */
  jokerPick: Card[] | null
  ready: boolean
}

export interface GameOptions {
  now?: () => number
  rng?: () => number
  lockMs?: number
  /** 어떤 포커인가. 없으면 텍사스 홀덤이다. */
  variant?: PokerVariant
  mode?: GameMode
  /** 「직접 고르기」에서 방장이 고른 도전자 카드. */
  pickedChallenges?: readonly ChallengeId[]
  /** 「직접 고르기」에서 방장이 고른 해결사 카드. */
  specialistRounds?: readonly (SpecialistId | null)[]
  /**
   * 모두가 토큰을 쥔 뒤 자동으로 확정되기까지의 시간(ms, 1~3라운드). 0 이면 리버까지 재지 않는다.
   *
   * 연습판이 0 이다 — 안내가 떠 있는 동안 봇이 멈추는데, 시계는 멈추지 않아
   * 읽는 사이에 라운드가 넘어가 버린다.
   */
  autoConfirmMs?: number
  /** 리버의 자동 확정 시간(ms). */
  autoConfirmRiverMs?: number
  /** 「가져간 횟수」를 보이는가. */
  showTakeCounts?: boolean
  /** 공식 조커 모듈 — 도전자와 상관없이 덱에 조커 둘. */
  jokers?: boolean
  /** 딜러 변형 1·2·3(0 은 끔). 공용이 한 줄로 차례차례 깔리는 방식에서만 걸린다. */
  dealerMode?: DealerMode
  /**
   * 결과를 테이블에서 한 사람씩 열게 하는가. 끄면 마지막 확정과 함께 한꺼번에 판정한다
   * (연습판·예전 시험이 그 길이다).
   */
  tableReveal?: boolean
  /** 토큰에 적힌 별 수 — 공식(9·10인은 0 이 낀다) 또는 1..인원수. */
  tokenStyle?: TokenStyle
  /** 4라운드 퇴장 칩 수. 없으면 공식 수(7인 1 · 8~9인 2 · 10인 3). */
  exitChips?: number
  /** 「직접 고르기」에서 판마다 무작위로 더 얹을 도전자 수. */
  randomChallenges?: number
  /** 무작위 도전자를 직전 판을 이겼을 때만 뽑는가. */
  randomChallengesOnWin?: boolean
  /** 한 번 나온 무작위 도전자가 그다음 판에도 남는가. */
  randomChallengesStay?: boolean
  /** 배치표 맨 윗줄 — 그 판의 해결사를 무작위로 뽑는가. */
  specialistRandomRounds?: readonly boolean[]
  /** 해결사를 직전 판을 졌을 때만 내보내는가. */
  specialistOnLoss?: boolean
  /** 무작위로는 뽑지 않을 것들. 손으로 세워 둔 해결사는 이 말과 무관하게 나온다. */
  excludedChallenges?: readonly ChallengeId[]
  excludedSpecialists?: readonly SpecialistId[]
  /**
   * 몇 개를 열면 이기고 몇 번 울리면 지는가. 「직접 고르기」에서만 넘어온다.
   * 다른 모드는 원작 그대로이고, 마스터 시프의 경보 2는 모드가 정하므로 여기서 받지 않는다.
   */
  vaultsToWin?: number
  alarmsToLose?: number
  /** 추가 금고 모듈 — 금고 5개 + 금고 카드. 금고 수 설정보다 앞선다. */
  vaultCards?: boolean
}

/** 카드가 특정 한 사람에게만 알려주는 것. 드로어의 그 카드에 적힌다. */
export interface PrivateNote {
  toId: string
  heist: number
  specialist: number
  title: string
  text?: string
  cards?: Card[]
}

/**
 * 한 사람에게만 잠깐 뜨는 알림.
 *
 * 공개 상태는 「지금 어떤가」만 말해서, 내 토큰이 사라진 것이 남이 가져갔기 때문인지
 * 내가 옮겼기 때문인지 화면이 알 수 없다. 그 차이를 아는 것은 여기뿐이다.
 */
export interface Toast {
  toId: string
  text: string
  tone?: 'info' | 'warn'
}

export interface StartingPlayer {
  id: string
  nickname: string
  connected: boolean
}

export class Game {
  readonly roomCode: string
  private readonly now: () => number
  private readonly rng: () => number
  private readonly lockMs: number
  private readonly autoConfirmMs: number
  private readonly autoConfirmRiverMs: number
  private readonly showTakeCounts: boolean
  private readonly jokers: boolean
  private readonly tableReveal: boolean
  private readonly tokenStyle: TokenStyle
  private readonly exitCount: number
  private readonly variant: PokerVariant
  /**
   * 그 변형의 표. 몇 장을 받고 언제 몇 장이 열리고 무엇으로 손을 만드나.
   *
   * 판은 어떤 포커인지 모른다 — 이 표를 그대로 따르기만 한다. 그래서 변형을 더할 때
   * 여기 손댈 곳이 없고, 도전자·해결사 카드도 표 위에서 그대로 돈다.
   */
  private readonly rules: VariantRules
  /** 도전자 11~17 을 씌우기 전의 변형 표. */
  private readonly baseRules: VariantRules
  private readonly mode: GameMode
  private readonly vaultsToWin: number
  private readonly vaultCards: boolean
  /** 아직 안 뒤집힌 금고 카드. 맨 뒤가 위다. */
  private vaultDeck: number[] = []
  private vaultFlipped: number[] = []
  /** 이번 판·다음 판에 어두운 면인 라운드. */
  private darkRound: 2 | 3 | null = null
  private nextDarkRound: 2 | 3 | null = null
  private readonly alarmsToLose: number
  private readonly picked: readonly ChallengeId[]
  private readonly specialistRounds: readonly (SpecialistId | null)[]
  /** 방에서 정한 뽑기 설정. 재경기에서 뽑는 자리를 다시 세울 때도 이것을 쓴다. */
  private readonly dealing: ConstructorParameters<typeof ExtraDealer>[4]
  private dealer: ExtraDealer
  private startedAt: number

  private seats: Seat[] = []
  private deck: Card[] = []
  private community: Card[] = []
  /** 조커로 겹친 공용 자리. */
  private stacked: Stacked[] = []
  /** 「통신두절」 — 4라운드에 아무것도 못 하는 사람. */
  private silencedId: string | null = null
  /** 「잔금」 — 아직 못 받은 한 장이 있는가. */
  private owed = false
  /** 테이블 공개 — 여는 차례와 연 사람 수, 다 열었을 때의 판정. */
  private revealOrder: string[] = []
  private revealedCount = 0
  private revealAt: number | null = null
  /** 지금 차례인 사람이 연 카드(손패 자리). 다 열면 다음 차례로 넘어간다. */
  private revealOpened: number[] = []
  /** 이번 판에 「정보원」으로 보여 준 카드. 본 사람 자리에만 가는 정보다. */
  private shownCards: { toId: string; fromId: string; card: Card }[] = []
  private revealJudged: ShowdownResult | null = null
  /** 아직 묻지 않은 스캔. 마지막 사람 차례가 오면 연다. */
  private pendingScan: ('rank' | 'category')[] = []
  /** 4라운드 퇴장 칩 — 칩 번호 → 쥔 사람. */
  private exits = new Map<number, string>()
  /** 이번 판 결과 공개에서 빠지는 사람. 4라운드가 끝날 때 정해진다. */
  private exited = new Set<string>()
  private heist = 0
  private vaults = 0
  private alarms = 0
  private round: Round = 1
  private phase: GamePhase = 'picking'
  /** 토큰 번호 → 쥐고 있는 사람. 값이 없으면 중앙에 있다. */
  private holders = new Map<number, string>()
  /** 토큰 번호 → 잠금이 풀리는 시각. 날아가는 동안 아무도 만질 수 없다. */
  private lockedUntil = new Map<number, number>()
  private showdown: ShowdownResult | null = null
  private continued = new Set<string>()
  /** 재경기에 동의한 사람들. 아무도 손을 들지 않았으면 비어 있다. */
  private rematchAgreed = new Set<string>()

  /** 이번 판에 걸린 카드들. */
  private challenges: ChallengeId[] = []
  private specialist: SpecialistId | null = null
  private specialistUsed = false
  /** 「근육」을 맡은 사람. 쇼다운에서 같은 족보끼리의 우열을 뒤집는다. */
  private muscleId: string | null = null
  private announcements: Announcement[] = []
  /** 다음 전송에 실려 나갈 개인 알림. 한 번 나가면 비운다. */
  private toasts: Toast[] = []
  /** 직전 판의 결과. 다음 판에 무엇이 걸릴지가 여기서 갈린다. */
  private lastSuccess: boolean | null = null
  /**
   * 토큰을 처음 나눈 라운드. 보통 1이지만 「빠른 접근」이 걸리면 2다.
   * 감지기가 「처음 선언」을 보고 대상을 고르므로 그 기준이 필요하다.
   */
  private firstChipRound: Round = 1
  /**
   * 그 라운드에 누가 몇 번을 쥐었는지. 「정전」이 이력을 지워도 이건 남아야 한다 —
   * 동작 감지기와 레이저 감지선이 이 값을 보고 대상을 고른다.
   */
  private firstRoundTokens = new Map<string, number>()
  /** 감지기가 누구의 손을 갈아엎었는지. 판이 바뀔 때까지 남는다. */
  private sensorFired: { challenge: ChallengeId; playerId: string } | null = null
  /** 딜 직후 다 같이 하는 단계. 「조율가」와 「사기꾼」이 쓴다. */
  private setup: { kind: 'pass' | 'memorize'; picks: Map<string, number>; done: Set<string> } | null = null
  /** 해결사를 누가 쓸지 정하는 투표. 첫 표가 열고, 만장일치로 닫힌다. */
  private specialistVote: { votes: Map<string, string>; decided: string | null } | null = null
  /** 한 장을 더 받아 지금 버릴 카드를 고르고 있는 사람. */
  private discardingId: string | null = null
  /**
   * 자동 확정이 걸리는 시각. 재고 있지 않으면 null 이다.
   *
   * **시계는 상태를 내다볼 때(view) 맞춰진다.** 켜고 끄는 자리를 토큰이 오가는 길마다
   * 붙이면 그중 하나를 빠뜨리게 되고, 그 라운드만 시계가 안 도는 모양으로 나타난다.
   * 조건을 한 곳에서 다시 보는 편이 안전하다 — 서버는 무엇이든 바뀌면 곧바로 상태를
   * 내보내므로, 「마지막 토큰이 놓인 때」와 「시계가 시작된 때」는 사실상 같은 순간이다.
   */
  private autoAt: number | null = null

  /** 스캔이 열려 있는 동안의 상태. 모든 물음의 답이 정해지면 쇼다운으로 넘어간다. */
  private scan: {
    targetId: string
    questions: {
      kind: 'rank' | 'category'
      votes: Map<string, number>
      decided: number | null
      correct: boolean | null
    }[]
  } | null = null

  constructor(roomCode: string, players: StartingPlayer[], options: GameOptions = {}) {
    this.roomCode = roomCode
    this.now = options.now ?? Date.now
    this.rng = options.rng ?? Math.random
    this.lockMs = options.lockMs ?? TOKEN_LOCK_MS
    this.autoConfirmMs = options.autoConfirmMs ?? AUTO_CONFIRM_MS
    this.autoConfirmRiverMs = options.autoConfirmRiverMs ?? AUTO_CONFIRM_RIVER_MS
    this.showTakeCounts = options.showTakeCounts === true
    this.jokers = options.jokers === true
    this.tableReveal = options.tableReveal === true
    this.tokenStyle = options.tokenStyle ?? 'official'
    // 결과 공개에 적어도 둘은 남아야 순서가 뜻이 있다.
    this.exitCount = Math.max(0, Math.min(options.exitChips ?? officialExitChips(players.length), players.length - 2))
    this.variant = options.variant ?? 'texas'
    this.baseRules = VARIANTS[this.variant]
    this.rules = specialRules(
      this.baseRules,
      () => this.challenges,
      () => this.stacked,
    )
    // 딜러는 공용이 한 줄로 차례차례 깔리는 방식(텍사스·오마하)에서만.
    const dealerFits = this.baseRules.layout === 'row' && !this.baseRules.changeVote
    this.dealerMode = dealerFits ? (options.dealerMode ?? 0) : 0
    this.mode = options.mode ?? 'basic'
    this.vaultCards = options.vaultCards === true
    this.vaultsToWin = this.vaultCards ? VAULTS_TO_WIN_DELUXE : (options.vaultsToWin ?? VAULTS_TO_WIN)
    // 마스터 시프의 경보 2는 모드의 정의라 설정보다 앞선다.
    this.alarmsToLose =
      this.mode === 'masterThief' ? ALARMS_TO_LOSE_MASTER : (options.alarmsToLose ?? ALARMS_TO_LOSE)
    // 이 포커 방식에서 뜻이 없는 카드는 고른 것이어도 걸지 않는다(화면이 먼저 잠근다).
    this.picked = (options.pickedChallenges ?? []).filter((id) => challengeFits(id, this.variant))
    this.specialistRounds = options.specialistRounds ?? []
    this.dealing = {
      random: options.randomChallenges ?? 0,
      onWin: options.randomChallengesOnWin ?? false,
      stay: options.randomChallengesStay ?? false,
      specialistRandom: options.specialistRandomRounds ?? [],
      specialistOnLoss: options.specialistOnLoss ?? true,
      excludedChallenges: options.excludedChallenges ?? [],
      excludedSpecialists: options.excludedSpecialists ?? [],
      allowed: (id: ChallengeId) => challengeFits(id, this.variant),
    }
    this.dealer = this.newDealer()
    this.startedAt = this.now()
    this.seats = players.map((player) => ({
      id: player.id,
      nickname: player.nickname,
      connected: player.connected,
      hole: [],
      history: [],
      takes: new Map(),
      takeHistory: [],
      jokerPick: null,
      ready: false,
    }))
    this.startHeist()
  }

  /** 토큰 번호는 1..인원수. 원작에서 인원수보다 큰 별의 칩을 상자에 도로 넣는 것과 같다. */
  private get tokenNumbers(): number[] {
    return this.seats.map((_, index) => index + 1)
  }

  /** 토큰마다 적힌 별 수. 9·10인 공식 규칙에서만 번호와 다르다. */
  private get tokenValues(): number[] {
    return tokenValuesFor(this.seats.length, this.tokenStyle)
  }

  private valueOf(token: number | null | undefined): number {
    if (token === null || token === undefined) return -1
    return this.tokenValues[token - 1] ?? token
  }

  /** 그 별 수가 적힌 토큰 번호. 여럿이면 첫 것. */
  private tokenWithValue(value: number): number {
    const at = this.tokenValues.indexOf(value)
    return at < 0 ? value : at + 1
  }

  /** 결과 공개에 서는 사람들, 마지막 라운드 별 수 오름차순. */
  private showdownSeats(): Seat[] {
    return this.seats
      .filter((seat) => !this.exited.has(seat.id))
      .sort((a, b) => this.valueOf(a.history[3]) - this.valueOf(b.history[3]))
  }

  private showdownEntry(seat: Seat): ShowdownEntry {
    return {
      playerId: seat.id,
      token: this.valueOf(seat.history[3]),
      hole: seat.hole,
      seat: this.seats.indexOf(seat),
    }
  }

  private has(challenge: ChallengeId): boolean {
    return this.challenges.includes(challenge)
  }

  /** 덱에 조커가 섞이는가 — 도전자 「조커」이거나 방 설정의 조커 모듈(한 줄 공용일 때만). */
  private hasJokers(): boolean {
    return this.has(16) || (this.jokers && this.baseRules.layout === 'row' && !this.baseRules.changeVote)
  }

  // ── 변화 투표 ───────────────────────────────────────────

  /** 이번 라운드 머리의 투표. 열려 있는 동안은 토큰도 확정도 막힌다. */
  private changeVotes: Map<string, number> | null = null
  private changeReplaced: number[] = []

  private openChangeVote(): void {
    this.changeReplaced = []
    this.changeVotes = this.baseRules.changeVote && this.round >= 2 ? new Map() : null
  }

  /** 바꿀 공용 카드에 한 표. 다시 내면 고친다. 접속한 사람이 다 내면 그때 바뀐다. */
  voteChange(playerId: string, index: number): Result<null> {
    if (this.phase !== 'picking' || !this.changeVotes) return err('WRONG_PHASE', '지금은 바꿀 카드를 고를 때가 아닙니다.')
    if (!this.seats.some((s) => s.id === playerId)) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    if (!Number.isInteger(index) || index < 0 || index >= this.community.length) {
      return err('INVALID_TOKEN', '없는 카드입니다.')
    }
    this.changeVotes.set(playerId, index)
    this.settleChangeVote()
    return OK
  }

  private settleChangeVote(): void {
    const votes = this.changeVotes
    if (!votes) return
    const voters = this.seats.filter((seat) => seat.connected)
    if (voters.length === 0 || !voters.every((seat) => votes.has(seat.id))) return
    const counts = new Map<number, number>()
    for (const seat of voters) {
      const at = votes.get(seat.id)!
      counts.set(at, (counts.get(at) ?? 0) + 1)
    }
    const top = Math.max(...counts.values())
    const replaced = [...counts.entries()].filter(([, n]) => n === top).map(([at]) => at).sort((a, b) => a - b)
    for (const at of replaced) this.community[at] = this.draw()
    this.changeVotes = null
    this.changeReplaced = replaced
    const names = replaced.map((at) => `${at + 1}번째`).join(' · ')
    for (const seat of this.seats) this.tell(seat.id, `변화 투표 — ${names} 공용 카드를 바꿨습니다`)
  }

  // ── 딜러 변형 ───────────────────────────────────────────

  private dealerMode: DealerMode = 0
  private dealerAt = 0
  /** 딜러가 고르는 중. 변형 1 은 손패에서(`options` 없음), 2·3 은 뽑아 둔 `options` 에서. */
  private dealerChoice: { need: number; options: Card[] | null } | null = null

  private dealerSeat() {
    return this.dealerMode ? this.seats[this.dealerAt % this.seats.length] : undefined
  }

  /** 공용이 비어 있는 자리를 딜러 고르기로 연다. 열었으면 true(직접 깔지 않는다). */
  private openDealerChoice(): boolean {
    const seat = this.dealerSeat()
    if (!seat || this.round < 2) return false
    const quota = this.rules.dealt(this.round, this.seats.length)
    let need = quota - this.community.length
    if (need <= 0) return false
    if (this.dealerMode === 1) {
      // 손에 남겨야 할 장수를 넘으면 모자란 만큼은 덱에서 바로 깐다(불청객 같은 카드가 장수를 늘릴 때).
      const spare = Math.max(0, seat.hole.length - this.holeCount)
      while (need > spare) {
        this.placeCommunity()
        need -= 1
      }
      if (need === 0) return false
      this.dealerChoice = { need, options: null }
    } else {
      const options: Card[] = []
      while (options.length < need + 1) {
        const card = this.draw()
        if (!isJoker(card)) options.push(card)
      }
      this.dealerChoice = { need, options }
    }
    if (!seat.connected) this.autoDealerChoice()
    return true
  }

  /** 딜러에게만 보일 고를 카드. 딜러가 아니거나 고를 때가 아니면 null. */
  dealerOptionsOf(playerId: string): { cards: Card[]; need: number } | null {
    const seat = this.dealerSeat()
    if (!this.dealerChoice || seat?.id !== playerId) return null
    return { cards: [...(this.dealerChoice.options ?? seat.hole)], need: this.dealerChoice.need }
  }

  dealerChoose(playerId: string, indices: number[]): Result<null> {
    const seat = this.dealerSeat()
    const choice = this.dealerChoice
    if (!choice || !seat) return err('WRONG_PHASE', '지금은 딜러가 고를 때가 아닙니다.')
    if (seat.id !== playerId) return err('WRONG_PHASE', '딜러만 고를 수 있습니다.')
    const pool = choice.options ?? seat.hole
    const unique = new Set(indices)
    if (
      indices.length !== choice.need ||
      unique.size !== indices.length ||
      indices.some((i) => !Number.isInteger(i) || i < 0 || i >= pool.length)
    ) {
      return err('INVALID_TOKEN', `카드 ${choice.need}장을 고르세요.`)
    }
    const chosen = indices.map((i) => pool[i])
    if (!choice.options) seat.hole = seat.hole.filter((_, i) => !unique.has(i))
    this.community.push(...chosen)
    this.dealerChoice = null
    for (const one of this.seats) this.tell(one.id, `딜러 ${seat.nickname} — 공용 카드를 놓았습니다`)
    // 변형 2 는 라운드마다 왼쪽으로 넘긴다.
    if (this.dealerMode === 2) this.dealerAt = (this.dealerAt + 1) % this.seats.length
    return OK
  }

  /** 딜러가 자리를 비웠으면 앞에서부터 대신 고른다. */
  private autoDealerChoice(): void {
    const seat = this.dealerSeat()
    if (!seat || !this.dealerChoice) return
    void this.dealerChoose(seat.id, Array.from({ length: this.dealerChoice.need }, (_, i) => i))
  }

  // ── 판 열기 ─────────────────────────────────────────────

  private startHeist(): void {
    this.heist += 1
    // 변형 1·3 은 판마다 딜러가 왼쪽으로 넘어간다.
    if (this.heist > 1 && (this.dealerMode === 1 || this.dealerMode === 3)) {
      this.dealerAt = (this.dealerAt + 1) % this.seats.length
    }
    this.dealerChoice = null
    if (this.vaultCards && this.heist === 1) {
      this.vaultDeck = shuffle([...VAULT_CARD_IDS], this.rng)
      this.vaultFlipped = []
      this.nextDarkRound = null
    }
    this.darkRound = this.nextDarkRound
    this.nextDarkRound = null
    const selection = this.dealer.next(this.lastSuccess)
    this.challenges = selection.challenges
    this.specialist = selection.specialist

    this.phase = 'picking'
    this.community = []
    this.stacked = []
    this.silencedId = null
    this.revealOrder = []
    this.revealedCount = 0
    this.revealAt = null
    this.revealOpened = []
    this.revealJudged = null
    this.pendingScan = []
    this.exits.clear()
    this.exited.clear()
    this.showdown = null
    this.announcements = []
    this.shownCards = []
    // 저절로 발동하는 카드는 「쓸지 말지」를 물을 것이 없으니 이미 쓴 것으로 둔다.
    this.specialistUsed =
      this.specialist === null || AUTOMATIC_SPECIALISTS.includes(this.specialist)
    this.muscleId = null
    this.holders.clear()
    this.lockedUntil.clear()
    this.continued.clear()
    this.firstRoundTokens.clear()
    this.scan = null
    this.sensorFired = null
    this.setup = null
    this.specialistVote = null
    this.discardingId = null
    this.changeVotes = null
    this.changeReplaced = []

    // 한 판 안에서 같은 카드가 두 번 나오지 않도록 매 판 새 덱을 섞는다.
    const extras = [...(this.has(14) ? [WILD_CARD] : []), ...(this.hasJokers() ? JOKER_CARDS : [])]
    this.deck = shuffle([...freshDeck(), ...extras], this.rng)
    // 「잔금」 — 한 장은 2라운드에 받는다.
    this.owed = this.has(13)
    const holeCount = this.holeCount - (this.owed ? 1 : 0)
    for (const seat of this.seats) {
      seat.hole = Array.from({ length: holeCount }, () => this.draw())
      seat.history = []
      seat.takes.clear()
      seat.takeHistory = []
      seat.jokerPick = null
      seat.ready = false
    }
    // 딜러 변형 1 — 딜러는 공용으로 낼 다섯 장을 더 받는다.
    const dealerSeat = this.dealerMode === 1 ? this.dealerSeat() : undefined
    if (dealerSeat) for (let i = 0; i < DEALER_EXTRA; i++) dealerSeat.hole.push(this.draw())

    this.tellWhatTheySee()

    // 「빠른 접근」은 1라운드를 통째로 건너뛴다. 카드만 받고 바로 플롭이다.
    this.round = this.has(1) ? 2 : 1
    this.firstChipRound = this.round
    this.fillCommunity()
    if (this.round >= 2) this.payOwed()
    this.resolveJokers()

    // 다 같이 한 번씩 움직여야 하는 해결사가 있으면 토큰보다 그것이 먼저다.
    const setupKind = this.specialist === null ? undefined : SETUP_SPECIALISTS[this.specialist]
    if (setupKind) {
      this.setup = { kind: setupKind, picks: new Map(), done: new Set() }
      this.phase = 'setup'
    }
  }

  /**
   * 딜 직후 단계에서 내 몫을 마친다.
   *
   * 「조율가」는 넘길 카드를, 「사기꾼」은 「봤다」는 사실만 보낸다.
   * 전원이 마쳐야 한꺼번에 처리된다 — 먼저 낸 사람의 카드가 먼저 움직이면
   * 누가 무엇을 넘겼는지 순서로 새어 나간다.
   */
  submitSetup(playerId: string, cardIndex?: number): Result<{ notes: PrivateNote[] }> {
    if (this.phase !== 'setup' || !this.setup) return err('WRONG_PHASE', '지금 할 일이 아닙니다.')
    const seat = this.seats.find((s) => s.id === playerId)
    if (!seat) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')

    if (this.setup.kind === 'pass') {
      if (cardIndex === undefined || cardIndex < 0 || cardIndex >= seat.hole.length) {
        return err('INVALID_TOKEN', '넘길 카드를 골라 주세요.')
      }
      this.setup.picks.set(playerId, cardIndex)
    }
    this.setup.done.add(playerId)

    const waiting = this.seats.filter((s) => s.connected && !this.setup!.done.has(s.id))
    if (waiting.length > 0) return { ok: true, value: { notes: [] } }

    const notes = this.setup.kind === 'pass' ? this.runPass() : this.runShuffle()
    this.setup = null
    this.phase = 'picking'
    return { ok: true, value: { notes } }
  }

  /** 각자 고른 한 장이 동시에 왼쪽으로 간다. */
  private runPass(): PrivateNote[] {
    const given = this.seats.map((seat) => {
      const index = this.setup!.picks.get(seat.id) ?? 0
      return seat.hole[index]
    })
    // 먼저 빼두고 한꺼번에 넣는다. 하나씩 옮기면 앞사람 자리가 어긋난다.
    this.seats.forEach((seat, index) => {
      seat.hole = seat.hole.filter((card) => card !== given[index])
    })
    return this.seats.map((seat, index) => {
      const from = (index - 1 + this.seats.length) % this.seats.length
      seat.hole.push(given[from])
      this.tell(seat.id, '「조율가」 — 카드 한 장이 오갔습니다')
      return {
        toId: seat.id,
        heist: this.heist,
        specialist: 6,
        title: '조율가',
        text: `${this.nameOf(this.seats[(index + 1) % this.seats.length].id)}에게 넘겼고, ${this.nameOf(this.seats[from].id)}에게서 받았습니다`,
        cards: [given[index], given[from]],
      }
    })
  }

  /** 전원의 카드를 모아 섞어 다시 나눈다. 외워 둔 두 장이 어딘가에 있다. */
  private runShuffle(): PrivateNote[] {
    const before = this.seats.map((seat) => [...seat.hole])
    const pool = shuffle(this.seats.flatMap((seat) => seat.hole), this.rng)

    let cursor = 0
    for (const seat of this.seats) {
      const count = seat.hole.length
      seat.hole = pool.slice(cursor, cursor + count)
      cursor += count
    }

    for (const seat of this.seats) this.tell(seat.id, '「사기꾼」 — 카드가 섞여 다시 왔습니다')

    return this.seats.map((seat, index) => ({
      toId: seat.id,
      heist: this.heist,
      specialist: 9,
      title: '사기꾼 — 섞이기 전 내 카드',
      text: '이 카드들은 지금 누군가의 손에 있습니다.',
      cards: before[index],
    }))
  }

  /** 한 장을 더 받은 사람이 버릴 카드를 고른다. */
  discard(playerId: string, cardIndex: number): Result<{ note: PrivateNote | null }> {
    if (this.discardingId !== playerId) return err('WRONG_PHASE', '버릴 카드를 고를 차례가 아닙니다.')
    const seat = this.seats.find((s) => s.id === playerId)
    if (!seat) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    if (cardIndex < 0 || cardIndex >= seat.hole.length) return err('INVALID_TOKEN', '버릴 카드를 골라 주세요.')

    seat.hole = seat.hole.filter((_, index) => index !== cardIndex)
    this.discardingId = null
    return {
      ok: true,
      value: {
        note: {
          toId: playerId,
          heist: this.heist,
          specialist: this.specialist ?? 0,
          title: '내 카드',
          cards: [...seat.hole],
        },
      },
    }
  }

  /**
   * 「보안 카메라」는 **한 장을 더** 주는 카드다.
   *
   * 텍사스에서는 2 → 3 이라 룰북과 같고, 오마하에서는 4 → 5 가 된다. 오마하의
   * 「정확히 두 장」은 그대로라, 고를 폭만 넓어진다.
   */
  private get holeCount(): number {
    return this.rules.holeCount + (this.has(10) ? 1 : 0)
  }

  private draw(): Card {
    const card = this.deck.pop()
    if (!card) throw new Error('덱이 비었다 — 인원수 계산이 잘못됐다')
    return card
  }

  private fillCommunity(): void {
    if (this.openDealerChoice()) return
    const quota = this.rules.dealt(this.round, this.seats.length)
    while (this.community.length < quota) this.placeCommunity()
  }

  /**
   * 공용 한 자리를 연다. 조커가 나오면 그 자리에 두 장이 겹쳐 놓이고, 그 두 장 중에
   * 또 조커가 있으면 그것도 두 장으로 바뀌어 세 장이 겹친다.
   */
  private placeCommunity(): void {
    const first = this.draw()
    if (!isJoker(first)) {
      this.community.push(first)
      return
    }
    const pile: Card[] = []
    let need = 2
    while (need > 0) {
      const card = this.draw()
      if (isJoker(card)) need += 1
      else pile.push(card)
      need -= 1
    }
    const at = this.community.length
    this.community.push(pile[0])
    this.stacked.push({ at, cards: pile.slice(1) })
    for (const seat of this.seats) this.tell(seat.id, '조커 — 공용에 카드가 겹쳐 놓였습니다')
  }

  /** 「잔금」 — 미뤄 둔 한 장을 모두에게 준다. */
  private payOwed(): void {
    if (!this.owed) return
    this.owed = false
    for (const seat of this.seats) {
      seat.hole.push(this.draw())
      this.tell(seat.id, `「${CHALLENGES[13].name}」 — 남은 카드 한 장을 받았습니다`)
    }
  }

  /**
   * 손에 조커가 들어온 사람은 그것을 버리고 두 장을 뽑아 고른다.
   *
   * 카드가 손에 들어오는 길(딜·잔금·감지기·해결사)이 여럿이라, 상태를 만들 때마다 한 번씩
   * 쓸어 담는다. 조커가 있다는 사실은 모두에게 알린다(원작 규칙).
   */
  private resolveJokers(): void {
    for (const seat of this.seats) {
      if (seat.jokerPick !== null || !seat.hole.some(isJoker)) continue
      seat.hole = seat.hole.filter((card) => !isJoker(card))
      seat.jokerPick = [this.draw(), this.draw()]
      this.announcements.push({ playerId: seat.id, text: `${this.nameOf(seat.id)} — 조커를 받았습니다` })
    }
  }

  /**
   * 조커 대신 뽑은 두 장 중 하나를 고른다.
   *
   * 고른 것이 조커면 「둘 다 버리고 다시 두 장」이다 — 원작의 「새로 뽑은 것에 또 조커가
   * 있으면 다른 한 장을 갖거나, 둘 다 버리고 다시 뽑는다」를 한 번의 누름으로 옮겼다.
   */
  pickJoker(playerId: string, index: number): Result<{ done: boolean }> {
    const seat = this.seats.find((s) => s.id === playerId)
    if (!seat) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    if (!seat.jokerPick) return err('WRONG_PHASE', '바꿀 조커가 없습니다.')
    const chosen = seat.jokerPick[index]
    if (chosen === undefined) return err('INVALID_TOKEN', '카드를 골라 주세요.')
    if (isJoker(chosen)) {
      seat.jokerPick = [this.draw(), this.draw()]
      return { ok: true, value: { done: false } }
    }
    seat.hole.push(chosen)
    seat.jokerPick = null
    return { ok: true, value: { done: true } }
  }

  /** 조커 대신 뽑은 두 장. 그 사람에게만 간다. */
  jokerPickOf(playerId: string): Card[] | null {
    const pick = this.seats.find((s) => s.id === playerId)?.jokerPick
    return pick ? [...pick] : null
  }

  private get jokerPending(): boolean {
    return this.seats.some((seat) => seat.jokerPick !== null)
  }

  /** 카드를 받자마자 저절로 밝혀지는 해결사 효과. */
  private tellWhatTheySee(): void {
    if (this.specialist !== 3 && this.specialist !== 8) return
    const names = displayNames(this.seats.map((seat) => seat.nickname))

    this.announcements = this.seats.map((seat, index) => {
      if (this.specialist === 3) {
        const faces = faceCount(seat.hole)
        return { playerId: seat.id, text: `${names[index]} — 그림카드 ${faces}장`, fact: { kind: 'faces', id: seat.id, count: faces } }
      }
      // 계산가: 2~10 은 그대로, J·Q·K 는 10, A 는 11.
      const sum = cardSum(seat.hole)
      // 와일드카드는 숫자가 없다. 셈에서 빼고 있다는 것만 알린다.
      const wild = seat.hole.some(isWild) ? ' + 만능' : ''
      return { playerId: seat.id, text: `${names[index]} — 합 ${sum}${wild}`, fact: { kind: 'sum', id: seat.id, total: sum } }
    })
  }

  /** 화면에 부를 이름. 여러 곳에서 같은 이름을 써야 한다. */
  /** 그 사람에게만 잠깐 뜨는 한 줄. 쌓아 두었다가 다음 전송에 함께 나간다. */
  private tell(toId: string, text: string, tone: 'info' | 'warn' = 'info'): void {
    this.toasts.push({ toId, text, tone })
  }

  /** 소켓 계층이 상태를 보낼 때 함께 가져간다. 두 번 가지 않도록 비운다. */
  takeToasts(): Toast[] {
    const pending = this.toasts
    this.toasts = []
    return pending
  }

  private nameOf(playerId: string): string {
    const names = displayNames(this.seats.map((seat) => seat.nickname))
    const index = this.seats.findIndex((seat) => seat.id === playerId)
    return index < 0 ? '?' : names[index]
  }

  /**
   * 해결사 카드를 쓴다. 누른 사람이 곧 쓰는 사람이다.
   *
   * 원작은 「누가 언제 쓸지 다 같이 정한다」인데, 말을 주고받을 수 없는 자리에서는
   * 합의 절차를 따로 만들어야 한다. 지금은 먼저 누른 사람이 쓰고 한 판에 한 번만 쓰인다.
   * 결과로 무엇을 밖에 알려야 하는지 돌려준다 — 몰래 보여주는 카드가 있기 때문이다.
   */
  /**
   * 「누가 쓸까」에 한 표.
   *
   * **첫 표가 투표를 연다.** 여는 동작을 따로 두면 열어놓고 아무도 고르지 않는 자리가
   * 생기고, 그 자리는 화면에서 「고장」으로 읽힌다. 누르는 것 자체가 「나는 이 사람」이다.
   *
   * 접속 중인 사람이 **모두 같은 사람**을 골라야 정해진다 — 스캔과 같은 규칙이다.
   * 표는 언제든 바꿀 수 있고, 정해지기 전까지는 몇 번이고 오간다.
   */
  voteSpecialist(playerId: string, pick: string): Result<{ decided: string | null }> {
    if (this.phase !== 'picking') return err('WRONG_PHASE', '지금은 쓸 수 없습니다.')
    if (this.specialist === null) return err('WRONG_PHASE', '이번 판에는 해결사 카드가 없습니다.')
    if (this.specialistUsed) return err('WRONG_PHASE', '이미 쓴 카드입니다.')
    if (!this.seats.some((s) => s.id === playerId)) {
      return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    }
    if (this.specialistVote?.decided) {
      return err('WRONG_PHASE', `이미 ${this.nameOf(this.specialistVote.decided)}님으로 정해졌습니다.`)
    }
    /*
     * 자리를 비운 사람은 고를 수 없다. 뽑혀도 쓸 손이 없어 그 판의 해결사가 그냥
     * 사라진다 — 「정보원」이 대상을 접속 중인 사람으로 제한하는 것과 같은 이유다.
     */
    const chosen = this.seats.find((s) => s.id === pick)
    if (!chosen) return err('INVALID_TOKEN', '이 판에 없는 사람입니다.')
    if (!chosen.connected) return err('INVALID_TOKEN', '자리를 비운 사람은 고를 수 없습니다.')

    if (this.isSilenced(playerId)) return err('WRONG_PHASE', '「통신두절」 — 이번 라운드에는 아무것도 할 수 없습니다.')

    const vote = (this.specialistVote ??= { votes: new Map(), decided: null })
    vote.votes.set(playerId, pick)

    const voters = this.seats.filter((s) => s.connected && !this.isSilenced(s.id))
    const picks = voters.map((s) => vote.votes.get(s.id))
    const agreed = picks.every((one) => one !== undefined) && new Set(picks).size === 1
    if (agreed) vote.decided = picks[0]!
    return { ok: true, value: { decided: vote.decided } }
  }

  useSpecialist(
    playerId: string,
    input: { targetId?: string; value?: number; cardIndex?: number },
  ): Result<{ note: PrivateNote | null }> {
    if (this.phase !== 'picking') return err('WRONG_PHASE', '지금은 쓸 수 없습니다.')
    if (this.specialist === null) return err('WRONG_PHASE', '이번 판에는 해결사 카드가 없습니다.')
    if (this.specialistUsed) return err('WRONG_PHASE', '이미 쓴 카드입니다.')

    const actor = this.seats.find((s) => s.id === playerId)
    if (!actor) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')

    /*
     * 쓰는 사람은 **투표가 정한다**(2026-09-03). 예전에는 먼저 누른 사람이 곧 쓰는
     * 사람이었는데, 누가 쓰느냐가 판을 통째로 바꾸는 카드들이라 그 판단이 한 사람 손에
     * 떨어져 있었다. 여기서 한 번 더 막는 것은 화면을 믿지 않기 위해서다.
     */
    const decided = this.specialistVote?.decided ?? null
    if (decided === null) return err('WRONG_PHASE', '누가 쓸지 아직 정해지지 않았습니다.')
    if (decided !== playerId) return err('WRONG_PHASE', `${this.nameOf(decided)}님이 쓸 차례입니다.`)

    const needs = SPECIALIST_NEEDS[this.specialist]
    const target = needs.target ? this.seats.find((s) => s.id === input.targetId) : undefined
    if (needs.target && !target) return err('INVALID_TOKEN', '대상을 골라 주세요.')
    if (needs.value && (input.value === undefined || input.value < 2 || input.value > 14)) {
      return err('INVALID_TOKEN', '숫자를 골라 주세요.')
    }
    const cardIndex = input.cardIndex ?? -1
    if (needs.ownCard && (cardIndex < 0 || cardIndex >= actor.hole.length)) {
      return err('INVALID_TOKEN', '보여줄 카드를 골라 주세요.')
    }

    let note: PrivateNote | null = null
    const say = (text: string, fact?: HandFact) => this.announcements.push({ playerId, text, ...(fact ? { fact } : {}) })

    switch (this.specialist) {
      case 1: {
        // 무엇을 보여줬는지는 본 사람만 안다. 모두에게는 「보여줬다」는 사실만 남는다.
        this.shownCards.push({ toId: target!.id, fromId: playerId, card: actor.hole[cardIndex] })
        note = {
          toId: target!.id,
          heist: this.heist,
          specialist: 1,
          title: `${this.nameOf(playerId)}의 카드`,
          cards: [actor.hole[cardIndex]],
        }
        say(`${this.nameOf(playerId)} → ${this.nameOf(target!.id)}에게 카드 한 장을 보여줬습니다`)
        break
      }
      case 2: {
        // 족보 이름만. 「원 페어」까지고 무슨 페어인지는 밝히지 않는다.
        const community = [...this.communityOf(playerId)]
        const name = this.rules.holding(actor.hole, community)?.name ?? '알 수 없음'
        say(`${this.nameOf(playerId)} — ${name}`, { kind: 'holding', id: playerId, name, community })
        break
      }
      case 4: {
        const count = rankCount(target!.hole, input.value!)
        say(`${this.nameOf(target!.id)} — ${rankLabel(input.value!)} ${count}장`, {
          kind: 'rankCount',
          id: target!.id,
          rank: input.value!,
          count,
        })
        break
      }
      case 5: {
        // 한 장을 더 받는다. 무엇을 버릴지는 새 카드를 보고 나서 고른다.
        actor.hole.push(this.draw())
        this.discardingId = playerId
        note = {
          toId: playerId,
          heist: this.heist,
          specialist: 5,
          title: '해커 — 한 장을 더 받았습니다',
          text: '이 중 한 장을 버립니다.',
          cards: [...actor.hole],
        }
        say(`${this.nameOf(playerId)}가 카드를 한 장 더 받았습니다`)
        break
      }
      case 7: {
        actor.hole.push(JACK_CARD)
        this.discardingId = playerId
        note = {
          toId: playerId,
          heist: this.heist,
          specialist: 7,
          title: '잭 — 무늬 없는 J 를 받았습니다',
          text: '이 중 한 장을 버립니다. 무늬가 없어 플러시에는 쓸 수 없습니다.',
          cards: [...actor.hole],
        }
        say(`${this.nameOf(playerId)}가 무늬 없는 J 를 받았습니다`)
        break
      }
      case 10: {
        this.muscleId = playerId
        say(`${this.nameOf(playerId)}가 근육을 맡았습니다 — 같은 족보끼리는 이깁니다`)
        break
      }
      default:
        return err('WRONG_PHASE', '아직 쓸 수 없는 카드입니다.')
    }

    this.specialistUsed = true
    return { ok: true, value: { note } }
  }

  // ── 사람의 입력 ──────────────────────────────────────────

  /**
   * 토큰을 집는다. 중앙에서 집든 남에게서 뺏든 같은 동작이다.
   *
   * 순서는 도착 순이 곧 정답이다. Node 가 한 번에 하나씩 처리하므로
   * 먼저 도착한 요청이 이기고, 진 쪽은 잠금에 걸려 거절된다.
   */
  takeToken(playerId: string, token: number): Result<null> {
    if (this.changeVotes) return err('WRONG_PHASE', '먼저 바꿀 공용 카드를 고르세요.')
    if (this.dealerChoice) return err('WRONG_PHASE', '딜러가 공용 카드를 고르는 중입니다.')
    if (this.isSilenced(playerId)) {
      return err('WRONG_PHASE', '「통신두절」 — 이번 라운드 토큰은 다른 사람들이 정해 줍니다.')
    }
    return this.moveToken(playerId, token)
  }

  /**
   * 「통신두절」 — 말도 행동도 못 하는 사람의 토큰을 다른 사람이 대신 집어 준다.
   * 그 사람이 쥔 것을 다시 누르면 가운데로 돌려놓는다. 남의 것을 뺏어다 줄 수도 있다.
   */
  assignToken(actorId: string, token: number): Result<null> {
    if (!this.silencedId || this.round !== 4) return err('WRONG_PHASE', '지금은 대신 정할 사람이 없습니다.')
    if (!this.seats.some((s) => s.id === actorId)) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    if (actorId === this.silencedId) return err('WRONG_PHASE', '「통신두절」 — 스스로는 정할 수 없습니다.')
    return this.moveToken(this.silencedId, token)
  }

  /** 지금 「통신두절」에 걸려 있는가. 대화·감정표현도 이것을 보고 막는다. */
  isSilenced(playerId: string): boolean {
    return this.phase === 'picking' && this.round === 4 && this.silencedId === playerId
  }

  private moveToken(playerId: string, token: number): Result<null> {
    if (this.phase !== 'picking') return err('WRONG_PHASE', '지금은 토큰을 집을 수 없습니다.')

    const seat = this.seats.find((s) => s.id === playerId)
    if (!seat) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    if (!this.tokenNumbers.includes(token)) return err('INVALID_TOKEN', '없는 토큰입니다.')

    const now = this.now()
    if (this.isLocked(token, now)) return err('TOKEN_LOCKED', '방금 움직인 토큰입니다.')

    const holder = this.holders.get(token)
    if (holder === playerId) {
      /*
       * 쥔 것을 다시 누르는 것은 「내려놓겠다」는 뜻이다.
       *
       * 선언을 무르는 자리가 있어야 한다. 남의 것을 뺏어야만 내 것을 놓을 수 있으면,
       * 생각이 바뀐 사람은 남의 자리를 흔들지 않고서는 물러설 수 없다.
       * 붙박이는 한 번 정해지면 되돌릴 수 없으니 그것이 막힌 이유다.
       */
      if (this.stuckTokens().includes(token)) {
        this.tell(playerId, `「${this.stuckCardName(token)}」 — 내려놓을 수 없습니다`, 'warn')
        return err('TOKEN_LOCKED', '이 토큰은 한 번 정해지면 바꿀 수 없습니다.')
      }
      this.holders.delete(token)
      // 중앙으로 돌아가는 동안에도 날아가는 중이라 아무도 만질 수 없다.
      this.lockedUntil.set(token, now + this.lockMs)
      // 한 사람이 선언을 무르면 남의 판단도 달라질 수 있다. 모두의 확정이 풀린다.
      for (const s of this.seats) s.ready = false
      return OK
    }

    // 붙박이 토큰은 한 번 주인이 정해지면 그 판단을 되돌릴 수 없다.
    const stuck = this.stuckTokens()
    if (holder !== undefined && stuck.includes(token)) {
      // 왜 눌러도 오지 않는지는 누른 사람만 궁금하다. 흔들림만으로는 이유가 없다.
      this.tell(playerId, `「${this.stuckCardName(token)}」 — 뺏어갈 수 없습니다`, 'warn')
      return err('TOKEN_LOCKED', '이 토큰은 한 번 정해지면 바꿀 수 없습니다.')
    }

    // 내가 쥐고 있던 토큰은 중앙으로 돌아간다. 그것도 날아가는 중이라 함께 잠근다.
    const mine = this.tokenOf(playerId)
    if (mine !== null) {
      if (stuck.includes(mine)) {
        this.tell(playerId, `「${this.stuckCardName(mine)}」 — 내려놓을 수 없습니다`, 'warn')
        return err('TOKEN_LOCKED', '쥐고 있는 토큰이 붙박이라 다른 토큰을 집을 수 없습니다.')
      }
      if (this.isLocked(mine, now)) return err('TOKEN_LOCKED', '방금 움직인 토큰입니다.')
      this.holders.delete(mine)
      this.lockedUntil.set(mine, now + this.lockMs)
    }

    // 뺏긴 사람에게만 알린다. 공개 상태에는 「없어졌다」만 남아 누가 가져갔는지 모른다.
    if (holder !== undefined) {
      this.tell(holder, `${this.nameOf(playerId)}님에게 ${this.valueOf(token)}번 토큰을 뺏겼습니다`, 'warn')
    }
    // 붙박이를 집는 것은 되돌릴 수 없는 선택이다. 집은 뒤에 알아야 할 일은 아니지만,
    // 규칙을 모르고 집었을 때 무슨 일이 벌어졌는지는 알려 준다.
    if (stuck.includes(token)) {
      this.tell(playerId, `「${this.stuckCardName(token)}」 — 토큰을 되돌려 놓을 수 없습니다`, 'warn')
    }

    this.holders.set(token, playerId)
    this.lockedUntil.set(token, now + this.lockMs)
    seat.takes.set(token, (seat.takes.get(token) ?? 0) + 1)

    // 배치가 바뀌면 모두의 확정이 풀린다. 남의 판단이 달라졌을 수 있기 때문이다.
    for (const s of this.seats) s.ready = false
    return OK
  }

  /**
   * 퇴장 칩을 집는다(4라운드만). 집은 사람은 별 토큰도 그대로 쥐고, 결과 공개에서만 빠진다.
   * 한 사람이 한 장만 쥔다 — 다른 칩을 집으면 쥐던 것은 가운데로. 쥔 것을 다시 누르면 내려놓는다.
   */
  takeExit(playerId: string, id: number): Result<null> {
    if (this.phase !== 'picking' || this.round !== 4) return err('WRONG_PHASE', '퇴장 칩은 4라운드에만 있습니다.')
    if (!this.seats.some((s) => s.id === playerId)) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    if (this.isSilenced(playerId)) return err('WRONG_PHASE', '「통신두절」 — 이번 라운드에는 아무것도 할 수 없습니다.')
    if (!Number.isInteger(id) || id < 1 || id > this.exitCount) return err('INVALID_TOKEN', '없는 칩입니다.')
    const now = this.now()
    if (this.isLocked(EXIT_LOCK + id, now)) return err('TOKEN_LOCKED', '방금 움직인 칩입니다.')

    const holder = this.exits.get(id)
    if (holder === playerId) {
      this.exits.delete(id)
    } else {
      for (const [other, who] of this.exits) if (who === playerId) this.exits.delete(other)
      if (holder !== undefined) this.tell(holder, `${this.nameOf(playerId)}님에게 퇴장 칩을 뺏겼습니다`, 'warn')
      this.exits.set(id, playerId)
    }
    this.lockedUntil.set(EXIT_LOCK + id, now + this.lockMs)
    for (const s of this.seats) s.ready = false
    return OK
  }

  setReady(playerId: string, ready: boolean): Result<null> {
    if (this.phase !== 'picking') return err('WRONG_PHASE', '지금은 확정할 수 없습니다.')

    const seat = this.seats.find((s) => s.id === playerId)
    if (!seat) return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    if (ready && !this.everyoneHasToken()) {
      return err('WRONG_PHASE', '모두가 토큰을 가져가야 확정할 수 있습니다.')
    }
    if (ready && this.discardingId !== null) {
      return err('WRONG_PHASE', '버릴 카드를 고르는 사람이 있습니다.')
    }
    if (ready && this.jokerPending) return err('WRONG_PHASE', '조커를 바꾸는 사람이 있습니다.')
    if (this.isSilenced(playerId)) return err('WRONG_PHASE', '「통신두절」 — 이번 라운드에는 아무것도 할 수 없습니다.')

    seat.ready = ready
    if (this.seats.every((s) => s.ready || this.isSilenced(s.id))) this.advanceRound()
    return OK
  }

  /** 쇼다운을 다 본 뒤 다음 판으로. 접속 중인 사람이 모두 눌러야 넘어간다. */
  continueAfterHeist(playerId: string): Result<null> {
    if (this.phase !== 'showdown') return err('WRONG_PHASE', '아직 판이 끝나지 않았습니다.')
    if (!this.seats.some((s) => s.id === playerId)) {
      return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    }

    this.continued.add(playerId)
    const waiting = this.seats.filter((s) => s.connected && !this.continued.has(s.id))
    if (waiting.length === 0) this.startHeist()
    return OK
  }

  /**
   * 재경기 합의. 처음 동의한 사람이 제안자가 되고, 나머지에게 물음이 뜬다.
   * 한 명이라도 거절하면 방을 닫는다 — 그 판단은 소켓 계층이 실행한다.
   */
  proposeRematch(playerId: string, agree: boolean): Result<'pending' | 'restart' | 'declined'> {
    if (this.phase !== 'gameOver') return err('WRONG_PHASE', '아직 게임이 끝나지 않았습니다.')
    if (!this.seats.some((s) => s.id === playerId)) {
      return err('NOT_IN_ROOM', '이 게임에 참여하고 있지 않습니다.')
    }
    if (!agree) return { ok: true, value: 'declined' }

    this.rematchAgreed.add(playerId)
    const waiting = this.seats.filter((s) => s.connected && !this.rematchAgreed.has(s.id))
    if (waiting.length > 0) return { ok: true, value: 'pending' }

    this.restart()
    return { ok: true, value: 'restart' }
  }

  /** 같은 사람들로 처음부터. 금고와 경보를 지우고 카드 더미도 새로 쌓는다. */
  private restart(): void {
    this.heist = 0
    this.vaults = 0
    this.alarms = 0
    this.lastSuccess = null
    this.rematchAgreed.clear()
    this.startedAt = this.now()
    this.dealer = this.newDealer()
    this.startHeist()
  }

  /**
   * 처음 시작과 재경기가 같은 자리를 지난다. 재경기 쪽이 뽑기 설정을 빠뜨려,
   * 무작위 세 장으로 시작한 방이 다시 할 때는 고른 것만 걸렸다(2026-09-21).
   */
  private newDealer(): ExtraDealer {
    return new ExtraDealer(this.mode, this.rng, this.picked, this.specialistRounds, this.dealing)
  }

  /** 끊긴 사람이 있으면 라운드가 넘어가지 않는다. 그 사실이 화면에 보여야 한다. */
  setConnected(playerId: string, connected: boolean): void {
    const seat = this.seats.find((s) => s.id === playerId)
    if (seat) seat.connected = connected
    // 나간 사람을 기다리느라 투표가 멈추지 않게, 남은 사람으로 다시 센다.
    if (!connected) this.settleChangeVote()
    if (!connected && this.dealerChoice && this.dealerSeat()?.id === playerId) this.autoDealerChoice()
    /*
     * 쓰기로 정해진 사람이 자리를 비우면 투표를 통째로 다시 연다. 그 사람만 쓸 수 있는
     * 상태로 굳어 있으면, 돌아오지 않는 한 그 판의 해결사가 아무도 못 쓰는 카드가 된다.
     */
    if (!connected && this.specialistVote?.decided === playerId) this.specialistVote = null
    // 조커를 고르다 나간 사람 때문에 판이 멈추지 않게, 조커가 아닌 첫 장을 대신 쥐여 준다.
    while (!connected && seat?.jokerPick) {
      const index = seat.jokerPick.findIndex((card) => !isJoker(card))
      this.pickJoker(playerId, Math.max(index, 0))
    }
  }

  // ── 진행 ────────────────────────────────────────────────

  private advanceRound(): void {
    const finished = this.round

    // 「통신두절」 — 3라운드에 가장 큰 토큰을 쥔 사람. 정전이 이력을 치우기 전에 정한다.
    if (finished === 3 && this.has(15)) {
      const top = Math.max(...this.seats.map((seat) => this.valueOf(this.tokenOf(seat.id))))
      this.silencedId = this.seats.find((seat) => this.valueOf(this.tokenOf(seat.id)) === top)?.id ?? null
      if (this.silencedId) {
        this.tell(this.silencedId, `「${CHALLENGES[15].name}」 — 이번 라운드에는 말도 행동도 할 수 없습니다`, 'warn')
      }
    }

    // 이번 라운드에 쥔 토큰을 이력으로 굳힌다. 다음 라운드는 새 색으로 다시 시작한다.
    for (const seat of this.seats) {
      const token = this.tokenOf(seat.id)
      seat.history[finished - 1] = token
      seat.takeHistory[finished - 1] = this.showTakeCounts && token !== null ? (seat.takes.get(token) ?? null) : null
      seat.takes.clear()
      seat.ready = false
    }
    if (finished === this.firstChipRound) {
      this.firstRoundTokens = new Map(this.seats.map((seat) => [seat.id, this.tokenOf(seat.id) ?? 0]))
    }

    if (finished === 4) {
      this.exited = new Set(this.exits.values())
      // 스캔이 걸려 있으면 마지막 사람이 공개하기 전에 답을 정해야 한다.
      // 둘 다 걸려 있으면 둘 다 맞혀야 한다.
      const kinds: ('rank' | 'category')[] = []
      if (this.has(4)) kinds.push('rank')
      if (this.has(9)) kinds.push('category')
      if (this.tableReveal) this.startReveal(kinds)
      else if (kinds.length > 0) this.beginScan(kinds)
      else this.runShowdown()
      return
    }

    // 「급한 도주」는 3라운드의 토큰 배분을 건너뛴다. 카드만 열리고 마지막 라운드로.
    this.round = (finished === 2 && this.has(5) ? 4 : finished + 1) as Round
    this.holders.clear()
    this.lockedUntil.clear()
    this.fillCommunity()
    this.payOwed()
    this.openChangeVote()

    // 「정전」은 지난 라운드 토큰을 치운다. 이력이 남지 않아 기억에 기대야 한다.
    if (this.has(8)) {
      for (const seat of this.seats) {
        for (let round = 1; round < this.round && round <= 3; round++) {
          seat.history[round - 1] = null
          seat.takeHistory[round - 1] = null
        }
        this.tell(seat.id, `「${CHALLENGES[8].name}」 — 지난 라운드 토큰이 사라졌습니다`)
      }
    }

    // 감지기는 「처음 선언」이 끝난 직후에 친다. 보통 1라운드지만
    // 「빠른 접근」이 걸리면 토큰을 처음 나눈 라운드가 2라운드다.
    if (finished === this.firstChipRound) this.checkSensors()
    this.resolveJokers()
  }

  /**
   * 2라운드에 열린 카드를 보고 누군가의 손을 갈아엎는다.
   *
   * 동작 감지기는 그림카드가 있을 때 가장 약하다고 말한 사람을,
   * 레이저 감지선은 그림카드가 없을 때 가장 세다고 말한 사람을 친다.
   * 보는 것은 언제나 플롭(앞의 세 장)이고, 대상은 토큰을 처음 나눈 라운드의 선언이다.
   */
  private checkSensors(): void {
    if (this.firstRoundTokens.size === 0) return

    const flopHasFace = this.community.slice(0, 3).some((card) => FACE_RANKS.has(rankOf(card)))
    /*
     * 어느 카드가 쳤는지를 대상과 함께 정한다.
     *
     * 「3이 걸려 있으면 3」으로 적으면 둘 다 걸린 판에서 레이저가 쳐도 동작 감지기라고
     * 말한다. 둘은 그림카드가 있느냐로 갈려 한 판에 하나만 치는데, 이름만 어긋났다.
     */
    let target: number | null = null
    let fired: ChallengeId | null = null
    if (this.has(3) && flopHasFace) {
      target = this.tokenWithValue(1)
      fired = 3
    }
    if (this.has(7) && !flopHasFace) {
      target = this.tokenNumbers.length
      fired = 7
    }
    if (target === null || fired === null) return

    const victimId = [...this.firstRoundTokens].find(([, token]) => token === target)?.[0]
    const victim = this.seats.find((seat) => seat.id === victimId)
    if (!victim) return

    victim.hole = victim.hole.map(() => this.draw())
    this.sensorFired = { challenge: fired, playerId: victim.id }
    this.tell(victim.id, `「${CHALLENGES[fired].name}」 — 카드를 다시 받습니다`, 'warn')
    this.announcements.push({
      playerId: victim.id,
      text: `${this.nameOf(victim.id)} — 카드를 새로 받았습니다`,
    })
  }

  /**
   * 마지막 사람을 빼고 먼저 공개한다.
   *
   * 대상의 카드는 답이 정해질 때까지 어디로도 나가지 않는다. 미리 보낸 뒤에
   * 화면에서만 가리면, 통신을 들여다보는 것만으로 답을 알 수 있게 된다.
   */
  private beginScan(kinds: ('rank' | 'category')[]): void {
    const ordered = this.showdownSeats()
    const target = ordered[ordered.length - 1]

    this.scan = {
      targetId: target.id,
      questions: kinds.map((kind) => ({ kind, votes: new Map(), decided: null, correct: null })),
    }
    this.phase = 'scanning'
    // 먼저 공개되는 사람들끼리의 순서는 이 시점에 이미 판정할 수 있다.
    this.showdown = judgeShowdown(
      ordered.slice(0, -1).map((seat) => this.showdownEntry(seat)),
      this.community,
      { muscleId: this.muscleId, rules: this.rules, seats: this.seats.length },
    )
  }

  /** 스캔에 답한다. 대상을 뺀 접속자 전원이 같은 답을 고르면 그 물음이 확정된다. */
  voteScan(playerId: string, kind: 'rank' | 'category', value: number): Result<null> {
    if (this.phase !== 'scanning' || !this.scan) return err('WRONG_PHASE', '지금은 답할 수 없습니다.')
    if (playerId === this.scan.targetId) {
      return err('WRONG_PHASE', '지목된 사람은 답할 수 없습니다.')
    }
    if (!this.seats.some((s) => s.id === playerId)) {
      return err('NOT_IN_ROOM', '이 판에 참여하고 있지 않습니다.')
    }
    if (!Number.isInteger(value)) return err('INVALID_TOKEN', '답을 골라 주세요.')

    const question = this.scan.questions.find((q) => q.kind === kind)
    if (!question) return err('INVALID_TOKEN', '없는 물음입니다.')
    if (question.decided !== null) return err('WRONG_PHASE', '이미 정해진 물음입니다.')

    question.votes.set(playerId, value)

    const voters = this.seats.filter((s) => s.connected && s.id !== this.scan!.targetId)
    const answers = voters.map((s) => question.votes.get(s.id))
    const agreed = answers.every((answer) => answer !== undefined) && new Set(answers).size === 1
    if (agreed) this.settleQuestion(question, answers[0]!)
    return OK
  }

  private settleQuestion(
    question: { kind: 'rank' | 'category'; decided: number | null; correct: boolean | null },
    value: number,
  ): void {
    const target = this.seats.find((s) => s.id === this.scan?.targetId)
    if (!target || !this.scan) return

    question.decided = value
    // 와일드카드는 가장 높은 족보를 만들 때 된 카드로 센다.
    const special = evaluateSpecial(this.baseRules, target.hole, this.communityOf(target.id), this.stacked)
    const hole = target.hole.map((card) => (isWild(card) && special.wildAs ? special.wildAs : card))
    question.correct =
      question.kind === 'rank'
        ? hole.some((card) => !isWild(card) && rankValueOf(card) === value)
        : special.value.category === value

    // 물음이 여럿이면 전부 정해져야 공개로 넘어간다.
    if (!this.scan.questions.every((q) => q.decided !== null)) return
    if (!this.tableReveal) return this.runShowdown()
    // 테이블 공개 — 지목된 사람이 이제 자기 카드를 연다.
    this.showdown = null
    this.phase = 'revealing'
    this.armReveal()
  }

  // ── 테이블 공개 ─────────────────────────────────────────

  /** 마지막 확정 직후. 판정은 미리 해 두고, 화면에는 연 사람 것만 내보낸다. */
  private startReveal(kinds: ('rank' | 'category')[]): void {
    const ordered = this.showdownSeats()
    this.revealOrder = ordered.map((seat) => seat.id)
    this.revealedCount = 0
    this.pendingScan = kinds
    this.revealJudged = judgeShowdown(
      ordered.map((seat) => this.showdownEntry(seat)),
      this.community,
      { muscleId: this.muscleId, rules: this.rules, seats: this.seats.length },
    )
    this.phase = 'revealing'
    this.armReveal()
  }

  /** 지금 차례의 시계를 건다. 자리를 비운 사람이면 짧게 기다린다. */
  private armReveal(): void {
    const id = this.revealOrder[this.revealedCount]
    const seat = this.seats.find((s) => s.id === id)
    this.revealAt = seat ? this.now() + (seat.connected ? REVEAL_TIMEOUT_MS : REVEAL_AWAY_MS) : null
  }

  /** 이 자리가 「정보원」으로 본 카드들 — 쪽지로 받은 것과 같다. */
  shownTo(playerId: string): { fromId: string; card: Card }[] {
    return this.shownCards.filter((one) => one.toId === playerId).map(({ fromId, card }) => ({ fromId, card }))
  }

  /**
   * 내 차례에 내 카드를 한 장 연다. 자리를 안 주면 아직 안 연 것 중 첫 장.
   * 손패를 다 열어야 판정이 나고 다음 차례로 넘어간다.
   */
  revealCard(playerId: string, index?: number): Result<null> {
    if (this.phase !== 'revealing') return err('WRONG_PHASE', '지금은 카드를 열 때가 아닙니다.')
    if (this.revealOrder[this.revealedCount] !== playerId) return err('WRONG_PHASE', '아직 내 차례가 아닙니다.')
    const hole = this.seats.find((s) => s.id === playerId)?.hole ?? []
    const at = index ?? hole.findIndex((_, i) => !this.revealOpened.includes(i))
    if (!Number.isInteger(at) || at < 0 || at >= hole.length) return err('INVALID_TOKEN', '없는 카드입니다.')
    if (this.revealOpened.includes(at)) return err('INVALID_TOKEN', '이미 연 카드입니다.')
    this.revealOpened.push(at)
    if (this.revealOpened.length >= hole.length) this.stepReveal()
    else this.armReveal()
    return OK
  }

  /** 시간이 다 됐으면 지금 차례의 남은 카드를 한꺼번에 대신 연다. 실제로 열었으면 true. */
  autoReveal(): boolean {
    if (this.phase !== 'revealing' || this.revealAt === null || this.now() < this.revealAt) return false
    this.stepReveal()
    return true
  }

  private stepReveal(): void {
    this.revealedCount += 1
    this.revealAt = null
    this.revealOpened = []
    const total = this.revealOrder.length
    if (this.revealedCount >= total) {
      this.runShowdown()
      return
    }
    // 마지막 사람만 남았고 스캔이 걸려 있으면, 열기 전에 나머지가 답을 맞힌다.
    if (this.revealedCount === total - 1 && this.pendingScan.length > 0) {
      const kinds = this.pendingScan
      this.pendingScan = []
      this.beginScan(kinds)
      return
    }
    this.armReveal()
  }

  private revealView(now: number): GameView['reveal'] {
    if (!this.tableReveal || this.revealOrder.length === 0) return null
    const done = this.phase === 'showdown' || this.phase === 'gameOver'
    const revealed = done ? this.revealOrder.length : this.revealedCount
    return {
      order: [...this.revealOrder],
      revealed,
      revealIn: this.phase === 'revealing' && this.revealAt !== null ? Math.max(0, this.revealAt - now) : null,
      reveals: (this.revealJudged?.reveals ?? []).slice(0, revealed),
      opening: this.openingView(done),
    }
  }

  /** 지금 차례인 사람의 손패 — 연 자리만 앞면, 나머지는 null. */
  private openingView(done: boolean): (Card | null)[] {
    if (done || this.phase !== 'revealing') return []
    const hole = this.seats.find((s) => s.id === this.revealOrder[this.revealedCount])?.hole ?? []
    return hole.map((card, index) => (this.revealOpened.includes(index) ? card : null))
  }

  /** 테이블 공개 중에 이 사람의 카드가 이미 열렸는가. */
  private isRevealed(playerId: string): boolean {
    const at = this.revealOrder.indexOf(playerId)
    return at >= 0 && at < this.revealedCount
  }

  private runShowdown(): void {
    // 토큰 순으로 줄을 세우므로 자리는 따로 실어 보낸다. 공용이 사람마다 다를 수 있다.
    // 퇴장 칩을 쥔 사람은 빠진다.
    const entries: ShowdownEntry[] = this.showdownSeats().map((seat) => this.showdownEntry(seat))

    const judged = judgeShowdown(entries, this.community, {
      muscleId: this.muscleId,
      rules: this.rules,
      seats: this.seats.length,
    })
    // 스캔을 틀리면 순서가 맞았어도 그 판은 실패다. 물음이 여럿이면 전부 맞혀야 한다.
    const scanOk = this.scan === null || this.scan.questions.every((q) => q.correct === true)
    this.showdown = { ...judged, success: judged.success && scanOk }
    this.lastSuccess = this.showdown.success
    if (this.showdown.success) {
      this.vaults += 1
      this.flipVaultCard()
    } else this.alarms += 1

    this.phase =
      this.vaults >= this.vaultsToWin || this.alarms >= this.alarmsToLose ? 'gameOver' : 'showdown'
  }

  /** 성공한 털기마다 금고 카드 한 장. 토큰 그림이 있으면 다음 판 그 라운드가 어두운 면이다. */
  private flipVaultCard(): void {
    if (!this.vaultCards) return
    const card = this.vaultDeck.pop()
    if (card === undefined) return
    this.vaultFlipped.push(card)
    const dark = VAULT_CARD_DARK[card] ?? null
    this.nextDarkRound = dark
    if (dark === null) return
    const color = dark === 2 ? '노랑' : '주황'
    for (const seat of this.seats) {
      this.tell(seat.id, `금고 카드 — 다음 판 ${color}(${dark}라운드) 토큰은 한 번 집으면 못 옮깁니다`, 'warn')
    }
  }

  // ── 상태 읽기 ───────────────────────────────────────────

  /** 이 토큰을 붙박이로 만든 카드의 이름. 1번은 「소음 감지기」, 마지막 번호는 「환기구」다. */
  private stuckCardName(token: number): string {
    if (this.round === this.darkRound) return '금고 카드'
    return token === this.tokenWithValue(1) ? CHALLENGES[2].name : CHALLENGES[6].name
  }

  /** 한 번 주인이 정해지면 바뀌지 않는 토큰. 1~3라운드에만 있다. */
  private stuckTokens(): number[] {
    if (this.round > 3) return []
    // 금고 카드 — 그 라운드의 토큰 전부.
    if (this.round === this.darkRound) return [...this.tokenNumbers]
    const stuck: number[] = []
    if (this.has(2)) stuck.push(this.tokenWithValue(1))
    if (this.has(6)) stuck.push(this.tokenNumbers.length)
    return stuck
  }

  private isLocked(token: number, now: number): boolean {
    return (this.lockedUntil.get(token) ?? 0) > now
  }

  private tokenOf(playerId: string): number | null {
    for (const [token, holder] of this.holders) {
      if (holder === playerId) return token
    }
    return null
  }

  /**
   * 그 사람이 **쓸 수 있는** 공용 카드.
   *
   * 대개는 깔린 것 전부지만 바나나스플릿은 자기 양옆 두 묶음뿐이다. 자르는 규칙은
   * 변형 표에 있고, 판정하는 자리(쇼다운·스캔·「도주 운전사」)는 전부 여기를 지난다 —
   * 한 군데만 통째 공용을 보면 그 자리만 남의 카드로 답한다.
   */
  private communityOf(playerId: string): readonly Card[] {
    const at = this.seats.findIndex((seat) => seat.id === playerId)
    return this.rules.communityFor(this.community, Math.max(at, 0), this.seats.length)
  }

  private everyoneHasToken(): boolean {
    // 4라운드에는 퇴장 칩도 모두 나가야 끝난다.
    if (this.round === 4 && this.exits.size < this.exitCount) return false
    return this.seats.every((seat) => this.tokenOf(seat.id) !== null)
  }

  // ── 자동 확정 ───────────────────────────────────────────

  /** 지금이 시계를 재고 있어야 할 상황인가. */
  private autoConfirmDue(): boolean {
    if (this.autoConfirmMs <= 0) return false
    if (this.phase !== 'picking') return false
    // 버릴 카드를 고르는 사람이 있으면 확정 자체가 막혀 있다.
    if (this.discardingId !== null) return false
    if (this.jokerPending) return false
    return this.everyoneHasToken()
  }

  /**
   * 조건을 다시 보고 시계를 켜거나 끈다. 이미 돌고 있으면 그대로 둔다.
   *
   * 누가 토큰을 옮기면 그 사람의 손이 잠깐 비므로 시계가 꺼졌다가 처음부터 다시 시작한다.
   * 마음이 바뀐 사람에게 판단할 시간을 도로 주는 것이 맞다.
   */
  private syncAutoConfirm(): void {
    if (!this.autoConfirmDue()) {
      this.autoAt = null
      return
    }
    if (this.autoAt === null) {
      this.autoAt = this.now() + (this.round === 4 ? this.autoConfirmRiverMs : this.autoConfirmMs)
    }
  }

  /**
   * 시간이 다 됐으면 다 같이 확정한다. 실제로 넘어갔으면 true.
   *
   * 「확정 취소」를 눌러 둔 사람도 함께 넘어간다 — 다 같이 확정되는 것이 이 장치의
   * 뜻이고, 한 사람이 버티면 애초에 멈춰 있던 그 자리로 돌아간다.
   * 시각을 다시 재는 것은 예약이 늦게 도착하는 경우 때문이다.
   */
  autoConfirm(): boolean {
    this.syncAutoConfirm()
    if (this.autoAt === null || this.now() < this.autoAt) return false
    for (const seat of this.seats) seat.ready = true
    this.advanceRound()
    return true
  }

  get isOver(): boolean {
    return this.phase === 'gameOver'
  }

  get outcome(): 'win' | 'lose' | null {
    if (this.vaults >= this.vaultsToWin) return 'win'
    if (this.alarms >= this.alarmsToLose) return 'lose'
    return null
  }

  /** 나에게만 가는 내 카드. 이 통로 말고는 홀카드가 밖으로 나가지 않는다. */
  handOf(playerId: string): Card[] | null {
    const seat = this.seats.find((s) => s.id === playerId)
    return seat ? [...seat.hole] : null
  }

  private setupView(): SetupState | null {
    if (!this.setup) return null
    return { kind: this.setup.kind, done: [...this.setup.done] }
  }

  private scanView(): ScanState | null {
    if (!this.scan) return null
    return {
      targetId: this.scan.targetId,
      questions: this.scan.questions.map((question) => ({
        kind: question.kind,
        votes: [...question.votes].map(([playerId, value]) => ({ playerId, value })),
        decided: question.decided,
        correct: question.correct,
      })),
    }
  }

  /** 모두가 보는 상태. 쇼다운 전에는 어떤 홀카드도 담지 않는다. */
  view(): GameView {
    const now = this.now()
    // 상태를 만드는 김에 시계를 맞춘다. 토큰이 오가는 길이 여럿이라 각각에 붙이면
    // 어느 하나를 빠뜨리게 되고, 그 라운드만 시계가 안 도는 모양으로 나타난다.
    // 손에 들어온 조커는 어느 길로 왔든 여기서 바뀐다.
    this.resolveJokers()
    this.syncAutoConfirm()
    /*
     * 홀카드를 실어도 되는 단계인가.
     *
     * **공개할 단계를 적는다.** 예전에는 「picking 이 아니면 공개」였는데, 그 뒤에
     * 딜 직후 단계(setup)가 생기면서 그 자리에 딸려 들어갔다 — 「조율가」·「사기꾼」이
     * 걸린 판은 넘길 카드를 고르는 동안 **전원의 홀카드가 모두에게(관전자에게도) 나갔다**.
     * 기본값이 「공개」면 단계가 하나 늘 때마다 같은 일이 난다.
     */
    const revealed =
      this.phase === 'scanning' || this.phase === 'showdown' || this.phase === 'gameOver'
    // 테이블 공개는 연 사람 것만 나간다 — 스캔 중에도 마찬가지다.
    const opened = (id: string) =>
      this.phase === 'showdown' || this.phase === 'gameOver' || this.isRevealed(id)
    const names = displayNames(this.seats.map((seat) => seat.nickname))
    const stuck = this.stuckTokens()

    return {
      roomCode: this.roomCode,
      startedAt: this.startedAt,
      variant: this.variant,
      mode: this.mode,
      vaultsToWin: this.vaultsToWin,
      alarmsToLose: this.alarmsToLose,
      dealer: this.dealerSeat()
        ? {
            id: this.dealerSeat()!.id,
            mode: this.dealerMode,
            picking: this.dealerChoice !== null,
            need: this.dealerChoice?.need ?? 0,
          }
        : null,
      changeVote: this.baseRules.changeVote
        ? {
            open: this.changeVotes !== null,
            voted: this.changeVotes ? [...this.changeVotes.keys()] : [],
            replaced: [...this.changeReplaced],
          }
        : null,
      vaultCards: this.vaultCards
        ? { flipped: [...this.vaultFlipped], left: this.vaultDeck.length, darkRound: this.darkRound }
        : null,
      challenges: [...this.challenges],
      specialist: this.specialist,
      specialistUsed: this.specialistUsed,
      muscleId: this.muscleId,
      announcements: [...this.announcements],
      holeCount: this.holeCount - (this.owed ? 1 : 0),
      heist: this.heist,
      vaults: this.vaults,
      alarms: this.alarms,
      round: this.round,
      phase: this.phase,
      community: [...this.community],
      stacked: this.stacked.map((stack) => ({ at: stack.at, cards: [...stack.cards] })),
      communityTotal: this.rules.dealt(4, this.seats.length),
      silencedId: this.silencedId,
      jokerPicking: this.seats.filter((seat) => seat.jokerPick !== null).map((seat) => seat.id),
      reveal: this.revealView(now),
      tokenValues: this.tokenValues,
      exitChips:
        this.phase === 'picking' && this.round === 4
          ? Array.from({ length: this.exitCount }, (_, index) => ({
              id: index + 1,
              holder: this.exits.get(index + 1) ?? null,
              locked: this.isLocked(EXIT_LOCK + index + 1, now),
            }))
          : [],
      exited: [...this.exited],
      players: this.seats.map((seat, index) => ({
        id: seat.id,
        nickname: seat.nickname,
        displayName: names[index],
        connected: seat.connected,
        currentToken: this.tokenOf(seat.id),
        history: ROUNDS.map((round) => seat.history[round - 1] ?? null),
        takeCounts: ROUNDS.map((round) => seat.takeHistory[round - 1] ?? null),
        ready: seat.ready,
        // 스캔 중에는 지목된 사람의 카드가 아직 아무 데도 나가지 않는다.
        hole: (
          this.tableReveal && this.revealOrder.length > 0
            ? opened(seat.id)
            : revealed && !(this.phase === 'scanning' && seat.id === this.scan?.targetId)
        )
          ? [...seat.hole]
          : null,
      })),
      centerTokens: this.tokenNumbers.filter((token) => !this.holders.has(token)),
      // 붙박이 토큰은 주인이 정해진 뒤로는 만질 수 없으니 잠긴 것으로 보인다.
      lockedTokens: this.tokenNumbers.filter(
        (token) => this.isLocked(token, now) || (stuck.includes(token) && this.holders.has(token)),
      ),
      lockLeft: this.tokenNumbers
        .filter((token) => this.isLocked(token, now))
        .map((token) => ({ token, ms: (this.lockedUntil.get(token) ?? now) - now })),
      stuckTokens: stuck,
      canConfirm: this.phase === 'picking' && this.everyoneHasToken(),
      autoConfirmIn: this.autoAt === null ? null : Math.max(0, this.autoAt - now),
      sensor: this.sensorFired,
      setup: this.setupView(),
      discardingId: this.discardingId,
      scan: this.scanView(),
      specialistVote: this.specialistVote && {
        votes: [...this.specialistVote.votes].map(([voterId, pick]) => ({ voterId, pick })),
        decided: this.specialistVote.decided,
      },
      showdown: this.showdown,
      continued: [...this.continued],
      outcome: this.outcome,
      rematch: { proposed: this.rematchAgreed.size > 0, agreed: [...this.rematchAgreed] },
    }
  }
}
