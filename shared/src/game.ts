/**
 * 게임 진행의 계약.
 *
 * 은닉 정보가 이 게임의 전부다. 그래서 공개 상태(GameView)에는 누구의 홀카드도
 * 담기지 않는다 — 본인 것조차 담지 않는다. 내 카드는 나에게만 따로 간다.
 * 쇼다운에 이르러서야 모두의 카드가 공개 상태에 실린다.
 */

import type { Card } from './cards.ts'
import type { ChallengeId, SpecialistId } from './extraCards.ts'
import type { GameMode, PokerVariant } from './protocol.ts'
import type { ShowdownResult } from './showdown.ts'
import type { HandFact } from './handFacts.ts'

/** 금고 3개면 승리, 경보 3개면 패배. 그래서 한 게임은 최대 5판이다. */
export const VAULTS_TO_WIN = 3
export const ALARMS_TO_LOSE = 3
/** 마스터 시프 모드는 경보 카드 하나를 빼고 시작한다. 두 번이면 끝이다. */
export const ALARMS_TO_LOSE_MASTER = 2

/**
 * 「직접 고르기」에서는 몇 개를 열고 몇 번을 울리면 끝인지를 방장이 정한다.
 *
 * 하나 밑으로는 게임이 성립하지 않는다 — 첫 판이 곧 마지막 판이다. 위쪽은 다섯에서
 * 끊는다. 승과 패가 함께 커지면 판수가 둘의 합만큼 늘어, 배치표가 화면 밖으로 나간다.
 * 다른 모드는 원작 그대로 3 · 3 이고 마스터 시프만 경보가 2다.
 */
export const MIN_MARKS = 1
export const MAX_MARKS = 5

/**
 * 「직접 고르기」에서 무작위로 얹을 수 있는 도전자 수.
 *
 * 게임을 시작할 때 한 번 뽑아 끝까지 그대로 걸린다. 셋을 넘기면 고른 것과 합쳐
 * 한 판에 대여섯 장이 겹치는데, 그때부터는 카드끼리 서로 부딪힌다.
 */
export const MAX_RANDOM_CHALLENGES = 3

/**
 * 한 게임의 최대 판수 = 해결사를 앉힐 수 있는 자리의 수.
 *
 * 금고와 경보가 하나씩 모자란 채로 맞서면 그다음 판에서 어느 쪽이든 결판난다.
 * 그래서 자리는 딱 「승 + 패 - 1」이고, 그보다 뒤의 자리는 있어도 쓰이지 않는다.
 */
/** 추가 금고 모듈을 켜면 이겨야 할 금고 수. */
export const VAULTS_TO_WIN_DELUXE = 5

/**
 * 금고 카드 다섯 장. 털기에 성공할 때마다 한 장 뒤집고, 토큰 그림이 있는 둘은 다음 판에
 * 그 라운드 토큰을 「어두운 면」으로 — 처음 집은 뒤로 주인이 바뀌지 않는다.
 * 1 = 노랑(2라운드), 2 = 주황(3라운드), 3~5 = 효과 없음.
 */
export const VAULT_CARD_IDS = [1, 2, 3, 4, 5] as const
export const VAULT_CARD_DARK: Record<number, 2 | 3 | undefined> = { 1: 2, 2: 3 }

export interface VaultCardsView {
  /** 지금까지 뒤집힌 금고 카드, 뒤집힌 차례대로. */
  flipped: number[]
  /** 아직 더미에 남은 장수. */
  left: number
  /** 이번 판에 어두운 면인 라운드. 없으면 null. */
  darkRound: 2 | 3 | null
}

export function maxHeists(vaultsToWin: number, alarmsToLose: number): number {
  return vaultsToWin + alarmsToLose - 1
}

/** 기본 3 · 3 일 때의 자리 수(5). 설정의 기본값이 이 길이로 시작한다. */
export const SPECIALIST_ROUNDS = maxHeists(VAULTS_TO_WIN, ALARMS_TO_LOSE)

/** 라운드는 넷. 프리플롭 → 플롭 → 턴 → 리버. */
export const ROUNDS = [1, 2, 3, 4] as const
export type Round = (typeof ROUNDS)[number]

/** 라운드가 끝났을 때 테이블에 깔려 있어야 할 커뮤니티 카드 수. */
/** 조커가 공용으로 나와 한 자리에 겹쳐 놓인 카드들. community[at] 밑에 cards 가 더 있다. */
export interface Stacked {
  at: number
  cards: Card[]
}

export const COMMUNITY_BY_ROUND: Record<Round, number> = { 1: 0, 2: 3, 3: 4, 4: 5 }

export const ROUND_LABEL: Record<Round, string> = {
  1: '프리플롭',
  2: '플롭',
  3: '턴',
  4: '리버',
}

/** 라운드별 토큰 색. 화면에서 이력을 구분하는 유일한 단서다. */
/** 딜러 변형. 0 은 끔. */
export type DealerMode = 0 | 1 | 2 | 3

/** 딜러 변형 1 — 딜러가 더 받는 카드 수(플롭 3 + 턴 1 + 리버 1). */
export const DEALER_EXTRA = 5

export const ROUND_COLOR: Record<Round, string> = {
  1: 'white',
  2: 'yellow',
  3: 'orange',
  4: 'red',
}

/** 모두가 토큰을 쥔 뒤 이만큼 지나면 다 같이 확정된다(1~3라운드). */
export const AUTO_CONFIRM_MS = 3_000

/** 리버는 조금 더 준다 — 그 뒤가 곧 쇼다운이라 마지막으로 바꿀 자리다. */
export const AUTO_CONFIRM_RIVER_MS = 5_000

/**
 * 토큰이 날아가는 동안 그 토큰만 잠긴다.
 *
 * 전역으로 잠그면 여러 명이 활발히 뺏을 때 서로의 입력을 계속 먹는다.
 * 화면 애니메이션과 같은 길이여야 손이 도착하는 순간 실제로 풀린다.
 *
 * 0.5초에서 0.2초로 줄였다(2026-09-21). 한 번 옮기고 다음 손까지 묶이는 시간이 판을
 * 굼뜨게 했다. 비행도 같은 값이라 함께 빨라진다.
 */
export const TOKEN_LOCK_MS = 200

export type GamePhase = 'setup' | 'picking' | 'revealing' | 'scanning' | 'showdown' | 'gameOver'

/**
 * 토큰에 적힌 별 수. 토큰의 정체(번호 1..인원수)와 따로 둔다.
 *
 * 디럭스 다인원 규칙 — 9인은 0·1~8, 10인은 0·0·1~8. 0 은 1 보다 약하고 0 끼리는
 * 순서가 없다. 8인까지는 1..인원수 그대로다. 「번호 순서」를 고르면 늘 1..인원수다.
 */
export type TokenStyle = 'official' | 'sequential'

export function tokenValuesFor(seats: number, style: TokenStyle = 'official'): number[] {
  const plain = Array.from({ length: seats }, (_, index) => index + 1)
  if (style === 'sequential' || seats <= 8) return plain
  return seats === 9 ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [0, 0, 1, 2, 3, 4, 5, 6, 7, 8]
}

/** 다인원 규칙의 퇴장 칩 수 — 7인 1 · 8인 2 · 9인 2 · 10인 3. 6인 이하는 없다. */
export function officialExitChips(seats: number): number {
  return seats >= 10 ? 3 : seats >= 8 ? 2 : seats === 7 ? 1 : 0
}

/** 결과 공개에서 자기 차례에 이만큼 안 열면 저절로 열린다. 판이 멈추지 않게. */
export const REVEAL_TIMEOUT_MS = 10_000
/** 차례가 온 사람이 자리를 비웠으면 이만큼만 기다린다. */
export const REVEAL_AWAY_MS = 1_500

/**
 * 테이블에서 한 사람씩 여는 결과 공개.
 *
 * 1번 토큰부터 차례로 각자 자기 카드를 한 장씩 눌러 연다. 다 연 사람의 카드만 상태에 실린다.
 */
export interface RevealState {
  /** 여는 차례 — 마지막 라운드 토큰 오름차순. */
  order: string[]
  /** 지금까지 연 사람 수. order[revealed] 가 지금 차례다. */
  revealed: number
  /** 지금 차례가 저절로 열리기까지 남은 시간(ms). 스캔 중이거나 다 열었으면 null. */
  revealIn: number | null
  /** 연 사람들의 판정. 차례대로. */
  reveals: ShowdownResult['reveals']
  /** 지금 차례인 사람의 손패 — 연 장만 앞면, 아직 안 연 자리는 null. 차례가 없으면 빈 배열. */
  opening: (Card | null)[]
}

/**
 * 카드를 받자마자 다 같이 한 번씩 움직여야 하는 단계.
 *
 * 「조율가」는 넘길 카드를 각자 고르고, 「사기꾼」은 각자 자기 카드를 외운 뒤 확인한다.
 * 전원이 마쳐야 다음으로 넘어가므로, 누가 아직인지 보여야 한다.
 */
export interface SetupState {
  kind: 'pass' | 'memorize'
  /** 이미 마친 사람들. */
  done: string[]
}

/**
 * 스캔. 마지막 사람이 공개하기 전에 나머지가 답을 맞혀야 하는 상황.
 *
 * 「망막 스캔」은 숫자를, 「지문 스캔」은 족보를 묻는다. 둘 다 걸려 있으면 둘 다 맞혀야 한다 —
 * 그래서 물음이 하나가 아니라 여럿일 수 있다.
 * 지목당한 사람은 끼지 못하고, 나머지가 모두 같은 답을 고르면 그 물음이 확정된다.
 */
export interface ScanQuestion {
  kind: 'rank' | 'category'
  /** 지금까지의 표. 서로 보이므로 말 없이도 답을 맞춰갈 수 있다. */
  votes: { playerId: string; value: number }[]
  /** 만장일치로 정해진 답. 아직이면 null. */
  decided: number | null
  correct: boolean | null
}

export interface ScanState {
  /** 답을 맞혀야 하는 대상. 이 사람은 투표하지 못한다. */
  targetId: string
  questions: ScanQuestion[]
}

/**
 * 해결사를 **누가 쓸까**를 정하는 투표.
 *
 * 해결사는 한 사람이 쓰는 카드이고, 누가 쓰느냐로 판이 갈린다 — 「정보원」을 누가
 * 누구에게 쓰는지, 「근육」을 누가 맡는지가 그 판의 순서를 통째로 바꾼다. 그런데
 * 카드 이야기는 금지이므로 **먼저 누른 사람이 곧 쓰는 사람**이면 그 판단이 한 사람
 * 손에 떨어진다. 표를 서로 보이게 두면, 말 없이도 「나에게 오는 게 낫다」를 주고받을 수 있다.
 *
 * 스캔과 같은 규칙이다 — **접속 중인 사람이 모두 같은 사람을 고르면** 정해진다.
 * 「쓸까 말까」는 묻지 않는다. 쓰고 싶지 않으면 표가 모이지 않을 뿐이다.
 */
export interface SpecialistVoteState {
  /** 지금까지의 표. 서로 보이므로 말 없이도 한 사람으로 모아갈 수 있다. */
  votes: { voterId: string; pick: string }[]
  /** 만장일치로 정해진 사람. 정해지면 그 사람만 카드를 쓴다. */
  decided: string | null
}

export interface GamePlayerView {
  id: string
  nickname: string
  /** 화면에 부를 이름. 같은 닉네임이 여럿이면 꼬리표가 붙는다. */
  displayName: string
  connected: boolean
  /** 이번 라운드에 쥐고 있는 토큰. 아직 안 집었으면 null. */
  currentToken: number | null
  /** 지난 라운드에 확정한 토큰들. 인덱스 0 이 1라운드다. */
  history: (number | null)[]
  /** history 의 짝 — 그 토큰을 그 라운드에 몇 번 가져갔나. 「가져간 횟수」가 꺼져 있으면 모두 null. */
  takeCounts: (number | null)[]
  ready: boolean
  /** 쇼다운 전에는 언제나 null. 은닉 정보가 새는 유일한 통로라 여기만 지키면 된다. */
  hole: Card[] | null
}

/** 해결사 카드가 카드를 나눠주자마자 알려주는 정보. */
export interface Announcement {
  playerId: string
  text: string
  /** 문구가 밝힌 사실을 값으로. 화면은 `text` 만 쓰고, 봇이 이것을 읽는다. */
  fact?: HandFact
}

export interface GameView {
  roomCode: string
  /**
   * 이 게임이 시작된 시각. 재경기면 새 값이다.
   *
   * 같은 방에서 여러 게임이 돌아 「몇 번째 판」만으로는 어느 게임의 판인지 가릴 수 없다.
   * 전적과 골드를 한 번만 세는 열쇠에 이것이 들어간다.
   */
  startedAt: number
  /** 어떤 포커인가. 화면이 손을 어떻게 읽을지가 여기서 갈린다. */
  variant: PokerVariant
  mode: GameMode
  /** 몇 개를 열면 이기는가. 「직접 고르기」에서는 방장이 정하고, 나머지 모드는 3이다. */
  vaultsToWin: number
  /** 모드에 따라 다르다. 마스터 시프는 2다. */
  alarmsToLose: number
  /** 추가 금고 모듈. 꺼져 있으면 null. */
  vaultCards: VaultCardsView | null
  /**
   * 변화 투표. 이 변형이 아니면 null. 표는 모두 낼 때까지 누가 어디에 냈는지 감춘다.
   * `replaced` 는 이번 라운드에 새로 바뀐 자리(화면이 반짝인다).
   */
  changeVote: { open: boolean; voted: string[]; replaced: number[] } | null
  /**
   * 딜러 변형(1·2·3). 꺼져 있으면 null. `picking` 이면 딜러가 공용으로 낼 카드 `need` 장을
   * 고르는 중이다(고를 카드는 딜러에게만 따로 간다).
   */
  dealer: { id: string; mode: DealerMode; picking: boolean; need: number } | null
  /** 이번 판에 걸려 있는 도전자 카드. 프로 모드는 판 내내 유지되는 것이 하나 더 있다. */
  challenges: ChallengeId[]
  /** 이번 판에 쓸 수 있는 해결사 카드. */
  specialist: SpecialistId | null
  /** 이미 썼는가. 한 판에 한 번뿐이다. */
  specialistUsed: boolean
  /** 「근육」을 맡은 사람. 같은 족보끼리는 이 사람이 이긴다. */
  muscleId: string | null
  /** 해결사가 공개한 정보. 판이 바뀌면 사라진다. */
  announcements: Announcement[]
  /** 한 사람이 받은 카드 수. 포커 방식이 정하고, 「보안 카메라」가 걸리면 한 장 더다. */
  holeCount: number
  /** 몇 번째 판인가. 1부터 센다. */
  heist: number
  vaults: number
  alarms: number
  round: Round
  phase: GamePhase
  community: Card[]
  /** 조커로 겹친 공용 자리. 각자 그 자리에서 유리한 한 장을 쓴다. */
  stacked: Stacked[]
  /** 이 판 공용이 다 열렸을 때의 장수. 빈 자리를 몇 칸 그릴지 화면이 여기서 안다. */
  communityTotal: number
  /** 「통신두절」로 4라운드에 아무것도 못 하는 사람. 그 사람의 토큰은 나머지가 정한다. */
  silencedId: string | null
  /** 손에 들어온 조커를 바꾸는 중인 사람들. 모두가 끝내야 확정할 수 있다. */
  jokerPicking: string[]
  /** 테이블에서 한 사람씩 여는 결과 공개. 그 방식이 아닌 판(연습)이면 null. */
  reveal: RevealState | null
  /** 토큰 번호(1..인원수)마다 적힌 별 수. 인덱스 0 이 1번 토큰이다. */
  tokenValues: number[]
  /** 4라운드의 퇴장 칩. 가져간 사람은 결과 공개에서 빠진다. 그 밖의 라운드엔 비어 있다. */
  exitChips: { id: number; holder: string | null; locked: boolean }[]
  /** 이번 판 결과 공개에서 빠진 사람(퇴장 칩을 쥐었던 사람). */
  exited: string[]
  players: GamePlayerView[]
  /** 아직 아무도 가져가지 않은 이번 라운드 토큰. */
  centerTokens: number[]
  /** 지금 날아가는 중이라 만질 수 없는 토큰. */
  lockedTokens: number[]
  /**
   * 날아가는 중인 토큰이 **몇 ms 뒤에 풀리는가**. 붙박이처럼 시간으로 풀리지 않는 잠금은 없다.
   *
   * 화면이 이 값으로 스스로 잠금을 푼다. 서버의 「풀렸다」 재전송을 기다리면 한 번 더
   * 오가는 만큼 늦게 풀려, 토큰을 옮긴 뒤 다음 손이 굼떴다. 시각이 아니라 남은 길이로
   * 보내는 것은 서버와 화면의 시계가 어긋나 있어서다 — 받은 순간부터 세면 늦게 풀릴 뿐
   * 일찍 풀리지는 않는다(일찍 풀리면 눌러도 서버가 거절한다).
   */
  lockLeft: { token: number; ms: number }[]
  /**
   * 한 번 주인이 정해지면 바뀌지 않는 토큰. 「소음 감지기」와 「환기구」가 만든다.
   * 집기 전부터 알아야 판단이 달라지므로, 아직 중앙에 있어도 표시된다.
   */
  stuckTokens: number[]
  /** 모두가 토큰을 쥐어서 확정 버튼이 열렸는지. */
  canConfirm: boolean
  /**
   * 자동 확정까지 남은 시간(ms). 재고 있지 않으면 null 이다.
   *
   * 시각이 아니라 **남은 길이**로 보낸다. 절대 시각을 보내면 화면의 시계가 서버와
   * 몇 초씩 어긋나 있을 때 그 차이가 그대로 카운트다운에 실린다.
   */
  autoConfirmIn: number | null
  /**
   * 감지기가 누군가의 손을 갈아엎었다는 사실. 판이 바뀌면 사라진다.
   * 조용히 바뀌면 아무도 눈치채지 못하므로 화면에 크게 알린다.
   */
  sensor: { challenge: ChallengeId; playerId: string } | null
  /** 딜 직후 다 같이 하는 단계. 끝나면 null 이 된다. */
  setup: SetupState | null
  /** 한 장을 더 받아 지금 버릴 카드를 고르고 있는 사람. */
  discardingId: string | null
  /** 스캔이 걸린 판이면 마지막 사람 차례에 이것이 열린다. */
  scan: ScanState | null
  /** 해결사를 누가 쓸지 정하는 투표. 아직 아무도 표를 내지 않았으면 null 이다. */
  specialistVote: SpecialistVoteState | null
  showdown: ShowdownResult | null
  /** 쇼다운을 확인하고 다음 판으로 넘어가겠다고 누른 사람들. */
  continued: string[]
  outcome: 'win' | 'lose' | null
  /** 게임이 끝난 뒤의 재경기 합의. 아무도 제안하지 않았으면 proposed 가 false 다. */
  rematch: { proposed: boolean; agreed: string[] }
}

/** 판이 끝나고 다음 판으로 넘어가기 전에 다들 결과를 볼 시간이 필요하다. */
export interface GameOverReason {
  reason: 'playerLeft' | 'hostClosed' | 'rematchDeclined'
  message: string
}
