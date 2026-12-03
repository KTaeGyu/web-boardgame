/**
 * 소켓 배선. 규칙은 RoomStore 와 Game 이 갖고, 여기서는 누가 무엇을 듣는지만 정한다.
 *
 * 요청/응답은 전부 ack 콜백으로 돌려준다. 실패도 예외가 아니라 값으로 오므로
 * 화면이 사유별로 다르게 안내할 수 있다.
 */

import type { Server, Socket } from 'socket.io'
import {
  EMOTE_COOLDOWN_MS,
  MIN_PLAYERS,
  NUDGE_COOLDOWN_MS,
  TOKEN_LOCK_MS,
  canNudge,
  emoteOf,
  sanitizeEquipped,
  type Equipped,
  type ClientToServerEvents,
  type GameOverReason,
  type GameView,
  type Identity,
  type Result,
  type RoomSettings,
  type RoomView,
  type ServerToClientEvents,
  normalizeNickname,
} from '@the-gang/shared'

import {
  CHAT_BLOCK_MS,
  CHAT_BURST,
  CHAT_WINDOW_MS,
  IDLE_ROOM_MS,
  MAX_CONNECTIONS,
  MAX_ROOMS,
  SWEEP_INTERVAL_MS,
  STAND_IN_MS,
} from './config.ts'
import { Accounts } from './accounts.ts'
import { logLine } from './log.ts'
import type { AccountStore } from './accountStore.ts'
import { Game } from '@the-gang/shared/engine'
import { Tutorial } from '@the-gang/shared/tutorial'
import { BotTable, type BotMove } from '@the-gang/shared/botSeat'
import type { PrivateNote } from '@the-gang/shared/engine'
import { uniqueRoomCode } from './ids.ts'
import { RoomStore } from './rooms.ts'

/** 방 목록 페이지를 보고 있는 소켓들이 모여 있는 곳. 목록이 바뀔 때만 쏜다. */
const LOBBY_WATCHERS = 'lobby-watchers'

export type GameServer = Server<ClientToServerEvents, ServerToClientEvents>
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>

const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** 세 달라고 했지만 판이 그 끝에 서 있지 않다. */
function notNow<T>(): Result<T> {
  return { ok: false, code: 'GAME_NOT_RUNNING', message: '지금은 셀 판이 없습니다.' }
}

function fail<T>(message: string): Result<T> {
  return { ok: false, code: 'INVALID_NICKNAME', message }
}

/**
 * 기다렸다가 답하는 자리. **넘어져도 답한다.**
 *
 * `.then(ack)` 만 두면 거부가 아무 데도 닿지 않아 「미처리 거부」가 된다. Node 는 그것을
 * 예외로 바꿔 던지고, 받는 사람이 없으면 프로세스를 끝낸다 — 이 서버는 방도 판도
 * 메모리에만 있으므로 재시작이 곧 전멸이다. `log.ts` 의 그물이 마지막으로 받아 주지만
 * **그물은 마지막이지 첫째가 아니다.** 여기서 받으면 그 사람만 한 번 실패하고 나머지
 * 판은 그대로 돌고, 무엇보다 물어본 사람이 답을 받는다 — 그물만 있으면 화면은 영영
 * 기다린다(`web/src/lib/socket.ts` 의 `call` 은 거부하지도 시간제한도 없다).
 *
 * @param after 성공했을 때 ack 뒤에 더 할 일. 실패하면 부르지 않는다.
 */
function answer<T>(
  what: string,
  work: Promise<Result<T>>,
  ack: (result: Result<T>) => void,
  after?: (result: Result<T>) => void,
): void {
  void work
    .then(
      (result) => {
        ack(result)
        if (result.ok) after?.(result)
      },
      (trouble) => {
        logLine('error', `${what} 가 넘어졌다`, trouble)
        console.error(`[the-gang] ${what} 가 넘어졌다`, trouble)
        ack({
          ok: false,
          code: 'INVALID_SETTINGS',
          message: '지금은 처리할 수 없습니다. 잠시 뒤에 다시 시도해 주세요.',
        })
      },
    )
    // 답하는 것조차 넘어졌다. 여기서 멈추지 않으면 방금 막은 것이 도로 새어 나간다.
    .catch((worse) => logLine('error', `${what} 의 답조차 보내지 못했다`, worse))
}

/** playerId 는 브라우저가 만들어 보내는 값이므로 형태를 확인한다. */
function readIdentity(payload: Identity): Result<{ playerId: string; nickname: string }> {
  if (typeof payload?.playerId !== 'string' || !PLAYER_ID_PATTERN.test(payload.playerId)) {
    return fail('접속 정보가 올바르지 않습니다. 새로고침 후 다시 시도해 주세요.')
  }
  const nickname = normalizeNickname(String(payload.nickname ?? ''))
  if (!nickname) return fail('닉네임은 1~12자로 입력해 주세요.')
  return { ok: true, value: { playerId: payload.playerId, nickname } }
}

export interface ServerLimits {
  maxConnections?: number
  maxRooms?: number
  idleMs?: number
  /**
   * 계정을 서버 밖에 남겨 두는 자리. 없으면 메모리만으로 돈다.
   *
   * 여기로 받는 것은 테스트 때문이다. 환경변수를 직접 읽으면 자격증명이 있는 기기에서
   * 테스트가 남의 스페이스에 항목을 만든다 — 실물을 넘기는 곳은 index.ts 하나뿐이다.
   */
  accounts?: AccountStore | null
  /** 끊긴 자리를 봇이 맡기까지. 시험이 줄여 쓴다. */
  standInMs?: number
}

export function attachGameServer(io: GameServer, limits: ServerLimits = {}): { store: RoomStore; stop: () => Promise<void> } {
  const maxConnections = limits.maxConnections ?? MAX_CONNECTIONS
  const standInMs = limits.standInMs ?? STAND_IN_MS
  const store = new RoomStore({
    makeCode: uniqueRoomCode,
    maxRooms: limits.maxRooms ?? MAX_ROOMS,
    idleMs: limits.idleMs ?? IDLE_ROOM_MS,
  })
  /** 방 코드 → 진행 중인 판. 방 하나에 판 하나다. */
  const games = new Map<string, Game>()
  /** 소켓 하나가 사람 하나를 대변한다. 양방향으로 들고 있어야 개인 정보를 골라 보낼 수 있다. */
  const playerOfSocket = new Map<string, string>()
  const socketOfPlayer = new Map<string, string>()
  /** 잠금이 풀리는 시점에 상태를 한 번 더 쏘기 위한 타이머. */
  const unlockTimers = new Map<string, NodeJS.Timeout>()
  /** 시간이 다 됐을 때 다 같이 확정시키기 위한 타이머. */
  const autoTimers = new Map<string, NodeJS.Timeout>()
  const revealTimers = new Map<string, NodeJS.Timeout>()
  /** 혼자 해보는 방의 진행자. 봇을 움직이고 안내를 띄운다. */
  const tutorials = new Map<string, Tutorial>()
  /** 사람 방에 방장이 앉힌 봇들. 판이 열릴 때 붙고 판이 접히면 떨어진다. */
  const botTables = new Map<string, BotTable>()
  /** 사람마다의 최근 말수. 도배를 막는 데만 쓴다. */
  const chatRate = new Map<string, { times: number[]; blockedUntil: number }>()
  /** 감정표현을 마지막으로 낸 시각. 도배만 막는 자리라 대화처럼 창을 세지 않는다. */
  const emoteAt = new Map<string, number>()
  const nudgeAt = new Map<string, number>()
  /** 끊긴 사람 → 봇이 그 자리를 맡을 시각의 타이머. */
  const standInTimers = new Map<string, NodeJS.Timeout>()
  /**
   * 자리의 주인 계정. 로그인하고 앉은 사람만 적힌다.
   *
   * 「나」는 탭마다 만든 무작위 id 라 탭이 닫히면 함께 사라진다 — 폰에서 앱을 오가다
   * 탭이 정리되거나 카톡에서 링크를 다시 열면 다른 사람이 되어, 판이 도는 방에는 다시
   * 앉지 못했다. 로그인한 사람은 계정으로 자기 자리를 되찾게 한다. **끊겨도 지우지
   * 않는다** — 끊긴 뒤에 찾으려고 두는 것이다. 방에서 나갈 때 지운다.
   */
  const accountOfPlayer = new Map<string, string>()
  /**
   * 계정. 이메일로 사람을 가리키고 전적을 이어 준다.
   *
   * 닉네임은 붙들어 두지 않는다 — 계정이 있어도 그 이름은 남도 쓴다. 그래서 방에
   * 들어가는 자리(만들기·들어가기·관전)는 계정을 아예 보지 않는다.
   */
  const accounts = new Accounts(limits.accounts ?? null)
  // 밖에 둔 것을 메모리로 옮긴다. 저장소가 없으면 아무 일도 하지 않는다.
  void accounts.load()

  const sendRoom = (room: RoomView) => io.to(room.code).emit('room:updated', room)
  const sendLobbyStats = () =>
    io.to(LOBBY_WATCHERS).emit('lobby:stats', { online: io.engine.clientsCount, rooms: store.size })

  const sendRoomList = () => {
    io.to(LOBBY_WATCHERS).emit('rooms:changed', store.list())
    sendLobbyStats()
  }

  const announce = (room: RoomView | null) => {
    if (room) sendRoom(room)
    sendRoomList()
  }

  /** 공개 상태는 방 전체에, 손패는 각자에게. 이 구분이 게임의 전부다. */
  function sendGame(code: string, options: { hands?: boolean } = {}): void {
    const game = games.get(code)
    if (!game) return

    const view = game.view()
    io.to(code).emit('game:state', view)
    sendToasts(code)
    if (view.phase === 'gameOver') releaseSeats(code)
    // 혼자 해보는 방이면 여기서 봇이 다음 한 수를 생각한다. 예약은 늘 최신 상태 기준이다.
    tutorials.get(code)?.poke()
    botTables.get(code)?.poke()

    if (options.hands) {
      for (const player of view.players) sendHand(code, player.id)
    } else {
      // 조커는 손패가 바뀌는 어느 길로든 들어온다. 고르는 중인 사람에게는 늘 다시 보낸다.
      for (const id of view.jokerPicking) sendHand(code, id)
    }
    // 딜러에게만 고를 카드를. 고를 때가 아니면 비운다.
    if (view.dealer) {
      const game = games.get(code)
      const socketId = socketOfPlayer.get(view.dealer.id)
      if (game && socketId) io.to(socketId).emit('game:dealerPick', game.dealerOptionsOf(view.dealer.id))
    }
    scheduleUnlock(code, view)
    scheduleAutoConfirm(code, view)
    scheduleReveal(code, view)
  }

  /** 결과 공개에서 차례가 온 사람이 안 열면 서버가 대신 연다. 판정·시각은 판이 쥔다. */
  function scheduleReveal(code: string, view: GameView): void {
    clearTimeout(revealTimers.get(code))
    revealTimers.delete(code)
    const left = view.reveal?.revealIn
    if (left === null || left === undefined) return
    const timer = setTimeout(() => {
      revealTimers.delete(code)
      const game = games.get(code)
      if (!game) return
      if (game.autoReveal()) sendGame(code)
      else scheduleReveal(code, game.view())
    }, left + 20)
    timer.unref()
    revealTimers.set(code, timer)
  }

  /**
   * 「방금 나에게 벌어진 일」을 각자에게. 상태를 보낼 때마다 함께 비운다.
   *
   * 거절된 동작에도 알릴 것이 있다 — 붙박이 토큰은 눌러도 오지 않는데, 그 이유는
   * 공개 상태 어디에도 나타나지 않는다. 그래서 상태 전송과 따로 부를 수 있어야 한다.
   */
  function sendToasts(code: string): void {
    const game = games.get(code)
    if (!game) return
    for (const toast of game.takeToasts()) {
      const socketId = socketOfPlayer.get(toast.toId)
      if (socketId) io.to(socketId).emit('game:toast', { text: toast.text, tone: toast.tone })
    }
  }

  function sendHand(code: string, playerId: string): void {
    const game = games.get(code)
    const socketId = socketOfPlayer.get(playerId)
    const hole = game?.handOf(playerId)
    if (!game || !socketId || !hole) return
    io.to(socketId).emit('game:hand', { heist: game.view().heist, hole })
    io.to(socketId).emit('game:jokerPick', { cards: game.jokerPickOf(playerId) })
  }

  /**
   * 토큰 잠금은 시간이 지나면 저절로 풀리지만, 아무도 그 사실을 알려주지 않으면
   * 화면에는 계속 잠긴 채로 남는다. 풀리는 시점에 상태를 한 번 더 보낸다.
   */
  function scheduleUnlock(code: string, view: GameView): void {
    if (view.lockedTokens.length === 0) return
    if (unlockTimers.has(code)) return

    const timer = setTimeout(() => {
      unlockTimers.delete(code)
      const game = games.get(code)
      if (!game) return
      const next = game.view()
      io.to(code).emit('game:state', next)
      scheduleUnlock(code, next)
      scheduleAutoConfirm(code, next)
    }, TOKEN_LOCK_MS + 20)
    timer.unref()
    unlockTimers.set(code, timer)
  }

  /**
   * 모두가 토큰을 쥐면 시계가 돈다. 다 되면 서버가 대신 확정한다.
   *
   * 판정도 시각도 판(Game)이 쥐고 있고 여기는 깨우는 일만 한다 — 예약이 늦게
   * 도착하면 판이 「아직 아니다」로 돌려보내고, 그때 남은 만큼 다시 잰다.
   * 상태를 내보낼 때마다 다시 거는 것은 사이에 토큰이 오가면 시계가 처음부터이기 때문이다.
   */
  function scheduleAutoConfirm(code: string, view: GameView): void {
    clearTimeout(autoTimers.get(code))
    autoTimers.delete(code)
    if (view.autoConfirmIn === null) return

    const timer = setTimeout(() => {
      autoTimers.delete(code)
      const game = games.get(code)
      if (!game) return
      const before = game.view().round
      // 라운드가 넘어가면 손패도 함께 간다. 감지기가 카드를 갈아엎었을 수 있다.
      if (game.autoConfirm()) sendGame(code, { hands: game.view().round !== before })
      else scheduleAutoConfirm(code, game.view())
    }, view.autoConfirmIn + 20)
    timer.unref()
    autoTimers.set(code, timer)
  }

  /**
   * 표를 들고 온 사람의 차림. 게스트이거나 표가 낡았으면 없다 — 그때는 기본 차림이다.
   *
   * **차림은 화면이 아니라 계정에서 꺼낸다.** 화면이 보내온 것을 그대로 쓰면 사지
   * 않은 것도 걸쳤다고 우길 수 있다. 표만 받고 값은 여기서 정한다.
   */
  function equippedOf(token: unknown): Equipped | undefined {
    if (typeof token !== 'string' || token === '') return undefined
    const account = accounts.accountOf(token)
    return account ? sanitizeEquipped(account.cosmetics) : undefined
  }

  /** 로그인하고 앉았으면 자리에 계정을 적는다. */
  function tagAccount(playerId: string, token: unknown): void {
    if (typeof token !== 'string' || token === '') return
    const account = accounts.accountOf(token)
    if (account) accountOfPlayer.set(playerId, account.email)
  }

  /**
   * 이 표의 계정이 앉아 있는 자리. 방을 주면 그 방에서만 찾는다. 관전 자리는 세지 않는다.
   */
  function seatOfAccount(token: unknown, code?: string): { playerId: string; code: string } | null {
    if (typeof token !== 'string' || token === '') return null
    const email = accounts.accountOf(token)?.email
    if (!email) return null
    for (const [playerId, owner] of accountOfPlayer) {
      if (owner !== email) continue
      const at = store.codeOf(playerId)
      // 유예가 끝나 자리가 치워진 사람이다. 찾는 김에 지운다.
      if (!at) {
        accountOfPlayer.delete(playerId)
        continue
      }
      if (code && at !== code) continue
      if (store.view(at)?.players.some((player) => player.id === playerId)) return { playerId, code: at }
    }
    return null
  }

  /**
   * 이 방에 앉은 계정들의 미뤄 둔 골드·전적을 내보낸다.
   *
   * 골드는 판 도중에 밖에 쓰지 않는다(`accounts.ts` 의 pendingGold). 판이 끝나거나 접힌
   * 순간이 내보낼 때다 — 그 둘을 아는 자리가 여기다.
   */
  function releaseSeats(code: string): void {
    for (const player of store.view(code)?.players ?? []) {
      const email = accountOfPlayer.get(player.id)
      if (email) accounts.release(email)
    }
  }

  /** 자리에 차림을 얹고 방에 알린다. 방에 앉아 있지 않으면 아무 일도 하지 않는다. */
  function dressUp(playerId: string, token: unknown): void {
    const room = store.dressUp(playerId, equippedOf(token))
    if (room) announce(room)
  }

  /** 방이 사라졌다. 딸려 있던 판과 타이머도 함께 정리한다. */
  function forgetRoom(code: string): void {
    tutorials.get(code)?.stop()
    tutorials.delete(code)
    botTables.get(code)?.stop()
    botTables.delete(code)
    games.delete(code)
    clearTimeout(unlockTimers.get(code))
    unlockTimers.delete(code)
    clearTimeout(autoTimers.get(code))
    autoTimers.delete(code)
    clearTimeout(revealTimers.get(code))
    revealTimers.delete(code)
  }

  /** 카드가 한 사람에게만 알려주는 것은 그 사람 소켓으로만 간다. */
  function deliver(notes: PrivateNote[]) {
    for (const note of notes) {
      const socketId = socketOfPlayer.get(note.toId)
      if (!socketId) continue
      io.to(socketId).emit('game:note', {
        heist: note.heist,
        specialist: note.specialist,
        title: note.title,
        text: note.text,
        cards: note.cards,
      })
    }
  }

  /** 봇이 한 수 뒀다. 사람이 둔 것과 같은 뒷일을 한다. */
  function botMoved(code: string, move: BotMove): void {
    const game = games.get(code)
    if (!game) return
    deliver(move.notes)
    if (move.action.kind === 'rematch' && !game.isOver) announce(store.setPhase(code, 'playing'))
    sendGame(code, { hands: move.hands })
  }

  /** 판을 접고 방은 대기실로 되돌린다. 방 자체는 남는다. */
  function abortGame(code: string, message: string, reason: GameOverReason['reason'] = 'playerLeft'): void {
    if (!games.has(code)) return
    releaseSeats(code)
    forgetRoom(code)
    io.to(code).emit('game:aborted', { reason, message })
    announce(store.setPhase(code, 'lobby'))
  }

  io.on('connection', (socket: GameSocket) => {
    // 한도를 넘겼으면 방에 들어가기 전에 돌려보낸다. 이미 놀고 있는 사람을 밀어내지는 않는다.
    if (io.engine.clientsCount > maxConnections) {
      socket.emit('server:full', {
        message: '지금은 접속이 많습니다. 잠시 뒤에 다시 시도해 주세요.',
      })
      socket.disconnect(true)
      return
    }

    // 새로 붙은 사람도 「지금 몇 명」에 든다. 목록을 보고 있는 사람들에게 알린다.
    sendLobbyStats()

    socket.on('room:create', (payload, ack) => {
      const identity = readIdentity(payload)
      if (!identity.ok) return ack(identity)

      const { playerId, nickname } = identity.value
      const previous = store.codeOf(playerId)
      const result = store.createRoom(playerId, nickname)
      if (!result.ok) return ack(result)

      if (previous) leftRoom(previous, playerId)
      bind(socket, playerId, result.value.code)
      tagAccount(playerId, payload.token)
      // 응답 전에 얹는다. 방을 막 만든 자리에는 알릴 남이 없으므로 알림도 필요 없다.
      const dressed = store.dressUp(playerId, equippedOf(payload.token))
      ack(dressed ? { ok: true, value: dressed } : result)
      sendRoomList()
    })

    socket.on('room:join', (payload, ack) => {
      const identity = readIdentity(payload)
      if (!identity.ok) return ack(identity)
      if (typeof payload.code !== 'string' || payload.code.trim() === '') {
        return ack({ ok: false, code: 'ROOM_NOT_FOUND', message: '방 번호를 입력해 주세요.' })
      }

      const { nickname } = identity.value
      let { playerId } = identity.value
      const wanted = payload.code.trim().toUpperCase()
      /*
       * 같은 계정이 이 방에 다른 id 로 앉아 있다 — 새 창에서 돌아온 사람이다. 그 자리의
       * id 를 건네고 그 id 로 재접속시킨다. 답(ack)보다 먼저 보내야 화면이 답을 받을 때
       * 이미 갈아타 있다. 계정 하나가 자리 둘을 차지하는 일도 이것으로 막힌다.
       */
      const mine = seatOfAccount(payload.token, wanted)
      if (mine && mine.playerId !== playerId) {
        socket.emit('identity:adopt', { playerId: mine.playerId })
        playerId = mine.playerId
      }
      const previous = store.codeOf(playerId)
      // 혼자 해보는 방은 남이 들어올 자리가 아니다. 목록에 없지만 번호를 찍어 넣을 수는 있다.
      if (store.isTutorial(wanted) && !store.humanIds(wanted).includes(playerId)) {
        return ack({ ok: false, code: 'ROOM_NOT_FOUND', message: '없는 방입니다. 방 번호를 다시 확인해 주세요.' })
      }
      /*
       * 처음 들어온 것인가.
       *
       * 이 길로 오는 것이 셋이다 — 처음 들어오는 사람, 새로고침·재접속으로 돌아온 사람,
       * 보고 있다가 자리에 앉는 사람. 뒤의 둘은 이미 방에 있던 사람이라 입장이 아니다.
       */
      const before = store.view(wanted)
      const wasHere = Boolean(
        before?.players.some((player) => player.id === playerId) ||
          before?.spectators.some((watcher) => watcher.id === playerId),
      )

      const result = store.joinRoom(playerId, nickname, payload.code.trim())
      if (!result.ok) return ack(result)

      const code = result.value.code
      if (previous && previous !== code) leftRoom(previous, playerId)
      store.touch(code)
      bind(socket, playerId, code)
      tagAccount(playerId, payload.token)
      ack(result)
      // 알리기 전에 얹는다. 뒤에 얹으면 얼굴 없는 줄이 한 번 지나간다.
      store.dressUp(playerId, equippedOf(payload.token))
      announce(store.view(code) ?? result.value)

      /*
       * 들어왔다는 줄을 방에 알린다. 들어온 사람 자신도 받는다 — 그 사람의 대화는 이 줄부터다.
       *
       * 이름은 자리에 붙는 것과 같아야 한다. 동명이인이 있으면 「홍길동」이 아니라
       * 「홍길동 (2)」가 들어온 것이고, 그래야 목록의 누구인지 이어진다.
       */
      if (!wasHere) {
        const seated = (store.view(code) ?? result.value).players.find(
          (player) => player.id === playerId,
        )
        const line = store.addSystemChat(code, `${seated?.displayName ?? nickname} 님이 입장하셨습니다`)
        if (line) io.to(code).emit('chat:message', line)
      }

      // 판이 도는 중에 돌아온 것이라면 자리와 손패를 되돌려준다.
      const game = games.get(code)
      if (game) {
        clearTimeout(standInTimers.get(playerId))
        standInTimers.delete(playerId)
        const stoodIn = !store.botIds(code).includes(playerId) && (botTables.get(code)?.has(playerId) ?? false)
        if (stoodIn) botTables.get(code)?.unseat(playerId)
        game.setConnected(playerId, true)
        sendGame(code)
        sendHand(code, playerId)
        if (stoodIn) socket.emit('game:toast', { text: '자리를 비운 동안 봇이 대신 뒀습니다.', tone: 'info' })
      }
    })

    /**
     * 혼자 해보기. 방을 만들고 봇을 앉히고 시작하는 것이 한 동작이다 —
     * 대기실에서 기다릴 사람이 없으므로 거칠 이유가 없다.
     */
    socket.on('tutorial:start', (payload, ack) => {
      const identity = readIdentity(payload)
      if (!identity.ok) return ack(identity)

      const { playerId, nickname } = identity.value
      const previous = store.codeOf(playerId)

      // 봇 자리 이름은 사람처럼 꾸미지 않는다. 상대가 사람이 아님이 보여야 한다.
      const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`
      const bots = [
        { id: `bot1-${stamp}`, nickname: '봇1' },
        { id: `bot2-${stamp}`, nickname: '봇2' },
      ]

      const made = store.createTutorialRoom(playerId, nickname, bots)
      if (!made.ok) return ack(made)

      const code = made.value.code
      if (previous) leftRoom(previous, playerId)
      bind(socket, playerId, code)
      store.touch(code)

      // 도전자·해결사 없는 기본 진행. 처음 배우는 자리에 예외 규칙을 얹지 않는다.
      const game = new Game(
        code,
        made.value.players.map((player) => ({
          id: player.id,
          nickname: player.nickname,
          connected: true,
        })),
        { mode: 'basic', pickedChallenges: [], specialistRounds: [null, null, null, null, null] },
      )
      games.set(code, game)
      store.setPhase(code, 'playing')

      const tutorial = new Tutorial(
        game,
        playerId,
        bots.map((bot) => bot.id),
        {
          onMoved: () => sendGame(code),
          onTip: (tip) => io.to(code).emit('tutorial:tip', tip),
        },
      )
      tutorials.set(code, tutorial)

      ack({ ok: true, value: { code } })
      sendGame(code, { hands: true })
      sendRoomList()
    })

    /** 안내를 닫았다. 멈춰 있던 판이 다시 흐른다. */
    socket.on('tutorial:next', (ack) => {
      const playerId = playerOfSocket.get(socket.id)
      const code = playerId ? store.codeOf(playerId) : null
      const tutorial = code ? tutorials.get(code) : null
      if (!tutorial) return ack({ ok: false, code: 'GAME_NOT_RUNNING', message: '진행 중인 판이 없습니다.' })
      store.touch(code)
      tutorial.resume()
      ack({ ok: true, value: null })
    })

    socket.on('emote:send', ({ id }, ack) => {
      const playerId = playerOfSocket.get(socket.id)
      const code = playerId ? store.codeOf(playerId) : null
      if (!playerId || !code) {
        return ack({ ok: false, code: 'NOT_IN_ROOM', message: '방에 들어와 있지 않습니다.' })
      }
      /*
       * **목록에 있는 것만 나간다.** 화면이 아무 글자나 보내면 그것이 그대로 남의
       * 화면에 뜬다 — 이름표만 받고 무엇을 띄울지는 표가 정한다.
       */
      const emote = emoteOf(String(id ?? ''))
      if (!emote) return ack({ ok: false, code: 'INVALID_TOKEN', message: '없는 표현입니다.' })
      if (games.get(code)?.isSilenced(playerId)) {
        return ack({ ok: false, code: 'WRONG_PHASE', message: '「통신두절」 — 이번 라운드에는 말할 수 없습니다.' })
      }

      // 도배만 막는다. 사람이 손으로 누르는 속도는 방해하지 않는 값이다.
      const now = Date.now()
      const last = emoteAt.get(playerId) ?? 0
      if (now - last < EMOTE_COOLDOWN_MS) {
        return ack({ ok: false, code: 'TOO_FAST', message: '조금 뒤에 다시 누를 수 있습니다.' })
      }
      emoteAt.set(playerId, now)

      store.touch(code)
      ack({ ok: true, value: null })
      io.to(code).emit('emote', { playerId, id: emote.id })

      /*
       * 대화에도 한 줄로 남긴다.
       *
       * 자리 위에 뜨는 것은 잠깐이라, 판을 보고 있지 않았거나 뒤늦게 들어온 사람에게는
       * 없던 일이 된다. 감정표현도 남에게 보내는 한마디이므로 말과 같은 자리에 쌓인다 —
       * 접혀 있으면 미리보기 한 줄로 붙고, 새로고침해도 흐름에 남는다.
       *
       * 도배는 이미 위의 쿨다운이 막았으므로 대화 쪽 속도 제한은 다시 세지 않는다.
       */
      const line = store.addChat(playerId, emote.emoji)
      if (line) io.to(code).emit('chat:message', line)
    })

    socket.on('game:nudge', (payload, ack) => {
      const playerId = playerOfSocket.get(socket.id)
      const code = playerId ? store.codeOf(playerId) : null
      const game = code ? games.get(code) : undefined
      if (!playerId || !code) return ack({ ok: false, code: 'NOT_IN_ROOM', message: '방에 들어와 있지 않습니다.' })
      if (!game) return ack({ ok: false, code: 'GAME_NOT_RUNNING', message: '진행 중인 판이 없습니다.' })
      const targetId = String(payload?.targetId ?? '')
      if (!canNudge(game.view(), playerId, targetId)) {
        return ack({ ok: false, code: 'WRONG_PHASE', message: '지금은 재촉할 수 없습니다.' })
      }
      const now = Date.now()
      if (now - (nudgeAt.get(playerId) ?? 0) < NUDGE_COOLDOWN_MS) {
        return ack({ ok: false, code: 'TOO_FAST', message: '조금 뒤에 다시 누를 수 있습니다.' })
      }
      nudgeAt.set(playerId, now)
      ack({ ok: true, value: null })
      const targetSocket = socketOfPlayer.get(targetId)
      if (targetSocket) io.to(targetSocket).emit('game:nudged', { fromId: playerId })
    })

    socket.on('chat:send', ({ text }, ack) => {
      const playerId = playerOfSocket.get(socket.id)
      const code = playerId ? store.codeOf(playerId) : null
      if (!playerId || !code) {
        return ack({ ok: false, code: 'NOT_IN_ROOM', message: '방에 들어와 있지 않습니다.' })
      }

      if (games.get(code)?.isSilenced(playerId)) {
        return ack({ ok: false, code: 'WRONG_PHASE', message: '「통신두절」 — 이번 라운드에는 말할 수 없습니다.' })
      }

      const now = Date.now()
      const rate = chatRate.get(playerId) ?? { times: [], blockedUntil: 0 }
      if (rate.blockedUntil > now) {
        const left = Math.ceil((rate.blockedUntil - now) / 1000)
        return ack({
          ok: false,
          code: 'TOO_FAST',
          message: `너무 빠르게 보냈습니다. ${left}초 뒤에 다시 보낼 수 있습니다.`,
        })
      }
      // 창 안에 남은 것만 세고 이번 것을 얹는다. 한도를 넘기면 그 순간부터 잠긴다.
      rate.times = rate.times.filter((at) => now - at < CHAT_WINDOW_MS)
      rate.times.push(now)
      if (rate.times.length > CHAT_BURST) {
        rate.blockedUntil = now + CHAT_BLOCK_MS
        rate.times = []
        chatRate.set(playerId, rate)
        return ack({
          ok: false,
          code: 'TOO_FAST',
          message: `너무 빠르게 보냈습니다. ${Math.round(CHAT_BLOCK_MS / 1000)}초 뒤에 다시 보낼 수 있습니다.`,
        })
      }
      chatRate.set(playerId, rate)

      const message = store.addChat(playerId, String(text ?? ''))
      // 빈 말은 아무 일도 아니다. 오류로 만들면 화면이 붉어질 이유가 없는데 붉어진다.
      if (!message) return ack({ ok: true, value: null })

      store.touch(code)
      io.to(code).emit('chat:message', message)
      ack({ ok: true, value: null })
    })

    /**
     * 자리 없이 보기만 한다.
     *
     * 공개 상태에는 쇼다운 전까지 누구의 홀카드도 없다. 그래서 그대로 흘려도 새는 것이
     * 없고, 관전자에게 따로 가리는 장치를 둘 필요도 없다. 손패(game:hand)만 안 가면 된다.
     */
    socket.on('room:spectate', (payload, ack) => {
      const identity = readIdentity(payload)
      if (!identity.ok) return ack(identity)
      if (typeof payload.code !== 'string' || payload.code.trim() === '') {
        return ack({ ok: false, code: 'ROOM_NOT_FOUND', message: '방 번호를 입력해 주세요.' })
      }

      const { playerId, nickname } = identity.value
      /*
       * 이 계정은 이 방에 자리가 있다 — 새 창으로 목록에서 눌러 들어오면 관전 문으로 온다.
       * 구경꾼으로 앉히지 않고 자리의 id 를 건넨 뒤 거절한다. 화면은 거절되면 자리에
       * 앉는 길(room:join)을 한 번 더 두드리고, 거기서 제 자리로 돌아간다.
       */
      const wanted = payload.code.trim().toUpperCase()
      const mine = seatOfAccount(payload.token, wanted)
      // 대기실에서는 넘기지 않는다. 넘긴 id 로 관전을 다시 두드리면 제 자리가 관전으로 바뀐다.
      if (mine && mine.playerId !== playerId && store.view(wanted)?.phase !== 'lobby') {
        socket.emit('identity:adopt', { playerId: mine.playerId })
        return ack({ ok: false, code: 'ROOM_IN_GAME', message: '이 방에 자리가 있습니다. 자리로 돌아갑니다.' })
      }
      const previous = store.codeOf(playerId)
      const result = store.spectate(playerId, nickname, payload.code.trim())
      if (!result.ok) return ack(result)

      const code = result.value.code
      if (previous && previous !== code) leftRoom(previous, playerId)
      bind(socket, playerId, code)
      ack(result)
      announce(result.value)

      // 들어오자마자 지금 판을 한 번 건넨다. 다음 동작을 기다릴 이유가 없다.
      const game = games.get(code)
      if (game) socket.emit('game:state', game.view())
    })

    socket.on('room:leave', (ack) => {
      const playerId = playerOfSocket.get(socket.id)
      if (!playerId) return ack({ ok: true, value: null })

      const code = store.codeOf(playerId)
      const { room, closedCode } = store.leaveRoom(playerId)
      if (code) socket.leave(code)
      unbind(socket.id, playerId)
      // 끊길 때 치우는 자리지만, 나가기가 먼저 연결 고리를 끊어 그때는 누구인지 모른다.
      chatRate.delete(playerId)
      emoteAt.delete(playerId)
      nudgeAt.delete(playerId)
      // 판 도중에 떠나도 그동안 연 금고는 남는다. 미뤄 둔 골드를 여기서 내보낸다.
      const email = accountOfPlayer.get(playerId)
      if (email) accounts.release(email)
      accountOfPlayer.delete(playerId)

      ack({ ok: true, value: null })
      if (code) leftRoom(code, playerId)
      if (closedCode) io.to(closedCode).emit('room:closed', { reason: 'empty' })
      announce(room)
    })

    /**
     * 방장이 한 사람을 내보낸다.
     *
     * 대기실에서만 연다 — 판이 도는 중에 자리가 비면 라운드가 끝나지 않아 판이 통째로
     * 접힌다. 그건 내보내기가 아니라 판을 엎는 것이라, 다른 단추로 있어야 한다.
     */
    socket.on('room:kick', ({ playerId: targetId, ban }, ack) => {
      const byId = playerOfSocket.get(socket.id)
      const code = byId ? store.codeOf(byId) : null
      const room = code ? store.view(code) : null
      if (!byId || !code || !room) {
        return ack({ ok: false, code: 'NOT_IN_ROOM', message: '방에 들어와 있지 않습니다.' })
      }
      if (room.phase !== 'lobby') {
        return ack({ ok: false, code: 'WRONG_PHASE', message: '판이 도는 중에는 내보낼 수 없습니다.' })
      }

      /*
       * 자리를 비운 방장을 넘겨받는 길인가. 내보내진 사람에게 갈 말이 갈리므로
       * 내보내기 전에 봐 둔다 — 끝난 뒤에는 그 사람이 방에 없어 다시 볼 수 없다.
       * 실제로 허용할지는 방이 정한다(rooms.ts 의 kick). 여기서는 말만 고른다.
       */
      const takeover = room.hostId === String(targetId ?? '') && room.hostId !== byId

      const result = store.kick(byId, String(targetId ?? ''), Boolean(ban))
      if (!result.ok) return ack(result)

      // 내보내진 사람에게만 이유를 보낸다. 방이 닫힌 것과 구별되어야 안내가 맞는다.
      const targetSocket = socketOfPlayer.get(String(targetId))
      if (targetSocket) {
        io.to(targetSocket).emit('room:kicked', {
          message: takeover
            ? '자리를 비운 사이에 다른 분이 방장을 넘겨받았습니다. 방 번호로 다시 들어올 수 있습니다.'
            : ban
              ? '방장이 내보냈습니다. 이 방에는 다시 들어갈 수 없습니다.'
              : '방장이 내보냈습니다.',
        })
        io.sockets.sockets.get(targetSocket)?.leave(code)
      }

      store.touch(code)
      ack({ ok: true, value: null })
      announce(result.value)
    })

    socket.on('room:addBot', (ack) => {
      const byId = playerOfSocket.get(socket.id)
      if (!byId) return ack({ ok: false, code: 'NOT_IN_ROOM', message: '방에 들어와 있지 않습니다.' })
      const result = store.addBot(byId)
      if (!result.ok) return ack(result)
      const { room, botId } = result.value
      ack({ ok: true, value: null })
      announce(room)
      const name = room.players.find((player) => player.id === botId)?.displayName ?? '봇'
      const line = store.addSystemChat(room.code, `방장이 봇을 앉혔습니다 — ${name}`)
      if (line) io.to(room.code).emit('chat:message', line)
    })

    socket.on('room:list', (ack) => ack({ ok: true, value: store.list() }))

    /*
     * 내 자리가 어느 방에 남아 있는가.
     *
     * 소켓이 아니라 playerId 로 묻는다. 새로고침한 창은 소켓이 새로 붙어 어느 사람인지
     * 매여 있지 않은데, 정작 그때가 이 물음이 필요한 자리다 — 자리는 유예 시간 동안
     * 남아 있고, 목록은 그 방을 정원 참으로 잠그고 있다.
     */
    /*
     * 계정. 이메일로 사람을 가리키고 전적을 이어 준다.
     *
     * 게스트는 이 길로 오지 않는다 — 지금처럼 닉네임만 치고 방으로 간다. 계정이 있어도
     * 그 닉네임을 남이 쓰는 것은 막지 않으므로, 방에 들어가는 자리는 이 표를 보지 않는다.
     */
    /*
     * 가입만 기다린다. 밖(Contentful)에 먼저 쓰고 성공을 확인한 뒤에야 메모리에 넣기
     * 때문이다 — 순서를 뒤집으면 「가입됐다」고 말해 놓고 서버가 다시 뜨는 순간 없어진다.
     */
    socket.on('auth:signup', ({ email, password, nickname }, ack) => {
      answer(
        'auth:signup',
        accounts.signup(String(email ?? ''), String(password ?? ''), String(nickname ?? '')),
        ack,
      )
    })

    socket.on('auth:login', ({ email, password }, ack) => {
      answer('auth:login', accounts.login(String(email ?? ''), String(password ?? '')), ack)
    })

    socket.on('auth:resume', ({ token }, ack) => {
      ack(accounts.resume(String(token ?? '')))
    })

    socket.on('auth:logout', ({ token }, ack) => {
      accounts.logout(String(token ?? ''))
      ack({ ok: true, value: null })
    })

    /*
     * 전적과 골드는 **화면의 말이 아니라 판을 보고** 센다.
     *
     * 예전에는 화면이 보낸 열쇠(`once`)를 그대로 믿어, 로그인한 사람이 열쇠만 바꿔 보내면
     * 골드와 승수를 얼마든지 올릴 수 있었다. 이제 화면이 보내는 것은 「지금 세 달라」는
     * 신호뿐이다 — 이 소켓의 사람이 판에 앉아 있고, 그 판이 지금 그 끝에 서 있을 때만
     * 서버가 열쇠를 만들어 센다. 결과(`outcome`)와 열쇠는 화면이 보내도 쓰지 않는다.
     */
    socket.on('auth:record', ({ token }, ack) => {
      const seat = seatedView()
      const outcome = seat?.view.phase === 'gameOver' ? seat.view.outcome : null
      if (!seat || !outcome) return ack(notNow())
      ack(accounts.record(String(token ?? ''), outcome, `${seat.code}:${seat.view.startedAt}:${outcome}`))
    })

    socket.on('auth:vault', ({ token }, ack) => {
      const seat = seatedView()
      if (!seat?.view.showdown?.success) return ack(notNow())
      ack(accounts.earn(String(token ?? ''), `${seat.code}:${seat.view.startedAt}:${seat.view.heist}`))
    })

    socket.on('cosmetics:buy', ({ token, id }, ack) => {
      answer('cosmetics:buy', accounts.buy(String(token ?? ''), String(id ?? '')), ack)
    })

    socket.on('cosmetics:equip', ({ token, equipped }, ack) => {
      const key = String(token ?? '')
      answer('cosmetics:equip', accounts.equip(key, equipped ?? {}), ack, () => {
        /*
         * 대기실에 앉은 채로 바꿀 수 있다. 그때는 그 줄이 그 자리에서 갈려야 한다 —
         * 방을 나갔다 들어와야 반영되면 「안 바뀌었다」로 읽힌다.
         */
        const playerId = playerOfSocket.get(socket.id)
        if (playerId) dressUp(playerId, key)
      })
    })

    socket.on('room:where', ({ playerId, token }, ack) => {
      const id = String(playerId ?? '')
      if (!PLAYER_ID_PATTERN.test(id)) return ack({ ok: true, value: null })
      const here = store.codeOf(id)
      if (here) return ack({ ok: true, value: here })
      // 이 창으로는 자리가 없지만 계정으로는 있다. 그 id 로 갈아타게 하고 방을 알려 준다.
      const mine = seatOfAccount(token)
      if (!mine) return ack({ ok: true, value: null })
      socket.emit('identity:adopt', { playerId: mine.playerId })
      ack({ ok: true, value: mine.code })
    })

    socket.on('rooms:watch', ({ watching }) => {
      if (watching) {
        socket.join(LOBBY_WATCHERS)
        socket.emit('rooms:changed', store.list())
        socket.emit('lobby:stats', { online: io.engine.clientsCount, rooms: store.size })
      } else {
        socket.leave(LOBBY_WATCHERS)
      }
    })

    socket.on('room:settings', (patch: Partial<RoomSettings>, ack) => {
      const playerId = playerOfSocket.get(socket.id)
      if (!playerId) return ack({ ok: false, code: 'NOT_IN_ROOM', message: '방에 들어와 있지 않습니다.' })

      store.touch(store.codeOf(playerId))
      const result = store.updateSettings(playerId, patch ?? {})
      ack(result)
      if (result.ok) announce(result.value)
    })

    // ── 게임 ────────────────────────────────────────────

    socket.on('game:start', (ack) => {
      const playerId = playerOfSocket.get(socket.id)
      const code = playerId ? store.codeOf(playerId) : null
      const room = code ? store.view(code) : null
      if (!playerId || !code || !room) {
        return ack({ ok: false, code: 'NOT_IN_ROOM', message: '방에 들어와 있지 않습니다.' })
      }
      if (room.hostId !== playerId) {
        return ack({ ok: false, code: 'NOT_HOST', message: '방장만 시작할 수 있습니다.' })
      }
      if (games.has(code) || room.phase !== 'lobby') {
        return ack({ ok: false, code: 'ALREADY_STARTED', message: '이미 진행 중입니다.' })
      }
      if (room.players.length < MIN_PLAYERS) {
        return ack({
          ok: false,
          code: 'NOT_ENOUGH_PLAYERS',
          message: `${MIN_PLAYERS}명부터 시작할 수 있습니다.`,
        })
      }
      // 고르는 중에는 설정을 저장할 수 있게 두고, 시작하는 순간에 막는다.
      // 무작위로 얹기만 해도 걸릴 카드가 있는 것이라 「고른 것이 없다」에 들지 않는다.
      const pickedNothing =
        room.settings.pickedChallenges.length === 0 &&
        room.settings.randomChallenges === 0 &&
        room.settings.specialistRounds.every((id) => id === null) &&
        room.settings.specialistRandomRounds.every((on) => !on)
      if (room.settings.mode === 'custom' && pickedNothing) {
        return ack({
          ok: false,
          code: 'INVALID_SETTINGS',
          message: '직접 고르기에서는 카드를 하나 이상 골라 주세요.',
        })
      }
      if (room.players.some((player) => !player.connected)) {
        return ack({
          ok: false,
          code: 'PLAYER_AWAY',
          message: '자리를 비운 사람이 있습니다. 돌아오기를 기다려 주세요.',
        })
      }

      store.touch(code)
      const game = new Game(
        code,
        room.players.map((p) => ({ ...p })),
        {
          variant: room.settings.variant,
          mode: room.settings.mode,
          pickedChallenges: room.settings.pickedChallenges,
          specialistRounds: room.settings.specialistRounds,
          showTakeCounts: room.settings.showTakeCounts,
          jokers: room.settings.jokers ?? false,
          dealerMode: room.settings.dealer ?? 0,
          vaultCards: room.settings.vaultCards ?? false,
          tableReveal: true,
          /*
           * 승·패 수와 무작위 도전자는 「직접 고르기」의 것이다.
           *
           * 다른 모드는 원작 그대로 간다 — 설정은 모드를 바꿔도 남아 있으므로,
           * 직접 고르기에서 만져둔 값이 고급 모드로 따라 나가면 안 된다.
           */
          ...(room.settings.mode === 'custom'
            ? {
                randomChallenges: room.settings.randomChallenges,
                randomChallengesOnWin: room.settings.randomChallengesOnWin,
                randomChallengesStay: room.settings.randomChallengesStay,
                specialistRandomRounds: room.settings.specialistRandomRounds,
                specialistOnLoss: room.settings.specialistOnLoss,
                excludedChallenges: room.settings.excludedChallenges,
                excludedSpecialists: room.settings.excludedSpecialists,
                vaultsToWin: room.settings.vaultsToWin,
                alarmsToLose: room.settings.alarmsToLose,
                tokenStyle: room.settings.tokenStyle ?? 'official',
                exitChips: room.settings.exitChips ?? undefined,
              }
            : {}),
        },
      )
      games.set(code, game)
      const bots = store.botIds(code)
      if (bots.length > 0) {
        botTables.set(code, new BotTable(game, bots, (move) => botMoved(code, move), { level: room.settings.botLevel }))
      }
      announce(store.setPhase(code, 'playing'))
      ack({ ok: true, value: game.view() })
      sendGame(code, { hands: true })
    })

    socket.on('game:toLobby', (ack) => {
      const playerId = playerOfSocket.get(socket.id)
      const code = playerId ? store.codeOf(playerId) : null
      const room = code ? store.view(code) : null
      if (!playerId || !code || !room) {
        return ack({ ok: false, code: 'NOT_IN_ROOM', message: '방에 들어와 있지 않습니다.' })
      }
      if (room.hostId !== playerId) {
        return ack({ ok: false, code: 'NOT_HOST', message: '방장만 할 수 있습니다.' })
      }
      if (!games.has(code)) {
        return ack({ ok: false, code: 'GAME_NOT_RUNNING', message: '진행 중인 판이 없습니다.' })
      }

      ack({ ok: true, value: null })
      // 끝난 판에서 누르면 접는 것이 아니다 — 결과 창의 「대기실로」가 이 길로 온다.
      const message = games.get(code)?.isOver
        ? '방장이 모두를 대기실로 불렀습니다.'
        : '방장이 판을 접었습니다. 모두 대기실로 돌아갑니다.'
      abortGame(code, message, 'hostClosed')
    })

    socket.on('game:take', ({ token }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.takeToken(playerId, Number(token))
        ack(result)
        // 붙박이에 막힌 것은 거절이지만 알려줄 것이 있다. 흔들림만으로는 이유가 없다.
        if (result.ok) sendGame(code)
        else sendToasts(code)
      })
    })

    socket.on('game:assignToken', ({ token }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.assignToken(playerId, Number(token))
        ack(result)
        if (result.ok) sendGame(code)
        else sendToasts(code)
      })
    })

    socket.on('game:dealerChoose', ({ indices }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.dealerChoose(playerId, Array.isArray(indices) ? indices.map(Number) : [])
        ack(result)
        // 변형 1 은 딜러 손패가 줄었다.
        if (result.ok) sendGame(code, { hands: true })
      })
    })

    socket.on('game:voteChange', ({ index }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.voteChange(playerId, Number(index))
        ack(result)
        if (result.ok) sendGame(code)
      })
    })

    socket.on('game:takeExit', ({ id }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.takeExit(playerId, Number(id))
        ack(result)
        if (result.ok) sendGame(code)
        else sendToasts(code)
      })
    })

    // 옛 화면은 인자 없이 ack 만 보낸다 — 그때는 남은 카드를 차례로 하나씩 연다.
    socket.on('game:reveal', (payload, maybeAck?: (result: Result<null>) => void) => {
      const ack = typeof payload === 'function' ? (payload as unknown as typeof maybeAck)! : maybeAck!
      const index = typeof payload === 'object' && payload !== null && payload.index !== undefined ? Number(payload.index) : undefined
      withGame(ack, (game, code, playerId) => {
        const result = game.revealCard(playerId, index)
        ack(result)
        if (result.ok) sendGame(code)
      })
    })

    socket.on('game:pickJoker', ({ index }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.pickJoker(playerId, Number(index))
        if (!result.ok) return ack(result)
        ack({ ok: true, value: null })
        sendGame(code)
        sendHand(code, playerId)
      })
    })

    socket.on('game:ready', ({ ready }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const before = game.view().round
        const result = game.setReady(playerId, Boolean(ready))
        ack(result)
        if (!result.ok) return
        // 라운드가 넘어갈 때는 손패도 함께 보낸다. 감지기가 누군가의 카드를
        // 갈아엎었을 수 있는데, 그 사람 화면에는 옛 카드가 남는다.
        sendGame(code, { hands: game.view().round !== before })
      })
    })

    socket.on('game:continue', (ack) => {
      withGame(ack, (game, code, playerId) => {
        const before = game.view().heist
        const result = game.continueAfterHeist(playerId)
        ack(result)
        if (!result.ok) return
        // 새 판이 시작됐다면 모두에게 새 손패를 돌린다.
        sendGame(code, { hands: game.view().heist !== before })
      })
    })

    socket.on('game:setupCard', ({ cardIndex }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.submitSetup(playerId, cardIndex)
        if (!result.ok) return ack(result)
        ack({ ok: true, value: null })
        deliver(result.value.notes)
        // 카드가 오갔으면 손패도 새로 보내야 한다.
        sendGame(code, { hands: result.value.notes.length > 0 })
      })
    })

    socket.on('game:discard', ({ cardIndex }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.discard(playerId, Number(cardIndex))
        if (!result.ok) return ack(result)
        ack({ ok: true, value: null })
        if (result.value.note) deliver([result.value.note])
        sendGame(code)
        sendHand(code, playerId)
      })
    })

    socket.on('game:scanVote', ({ kind, value }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.voteScan(playerId, kind, Number(value))
        ack(result)
        if (result.ok) sendGame(code)
      })
    })

    socket.on('game:useSpecialist', (payload, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.useSpecialist(playerId, payload ?? {})
        if (!result.ok) return ack(result)
        ack({ ok: true, value: null })

        if (result.value.note) deliver([result.value.note])
        sendGame(code)
        // 「해커」·「잭」은 손패가 늘어난다. 쓴 사람에게 새 손패를 보낸다.
        sendHand(code, playerId)
      })
    })

    socket.on('game:voteSpecialist', ({ pick }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.voteSpecialist(playerId, String(pick))
        if (!result.ok) return ack(result)
        ack({ ok: true, value: null })
        // 표는 서로 보여야 뜻이 있다. 한 표마다 모두에게 나간다.
        sendGame(code)
      })
    })

    socket.on('game:rematch', ({ agree }, ack) => {
      withGame(ack, (game, code, playerId) => {
        const result = game.proposeRematch(playerId, Boolean(agree))
        if (!result.ok) return ack(result)
        ack({ ok: true, value: null })

        if (result.value === 'declined') {
          /*
           * 한 명이라도 거절하면 **모두 대기실로 돌아간다**(2026-09-21). 예전에는 방을
           * 닫았는데, 설정을 바꿔 한 판 더 하려던 사람들까지 방을 새로 파고 다시 모여야 했다.
           *
           * **판만 지우고 방을 `playing` 으로 남기면 안 된다**(2026-09-03). 다시 들어오는
           * 사람이 방은 있고 판만 없는 자리에 떨어져 「테이블을 차리는 중」에서 멈춘다.
           * `abortGame` 이 단계까지 대기실로 돌린다.
           */
          abortGame(code, '재경기를 원하지 않는 사람이 있어 대기실로 돌아갑니다.', 'rematchDeclined')
          return
        }
        if (result.value === 'restart') announce(store.setPhase(code, 'playing'))
        sendGame(code, { hands: result.value === 'restart' })
      })
    })

    socket.on('disconnect', () => {
      const playerId = playerOfSocket.get(socket.id)
      if (playerId) {
        chatRate.delete(playerId)
        emoteAt.delete(playerId)
        nudgeAt.delete(playerId)
      }
      unbind(socket.id, playerId)
      // 방에 들지 않은 사람이 나가도 「지금 몇 명」은 달라진다.
      setImmediate(sendLobbyStats)
      if (!playerId) return

      const code = store.codeOf(playerId)
      // 보고만 있던 사람은 지켜줄 자리가 없다. 그 자리에서 목록에서 뺀다.
      if (store.isSpectator(playerId)) {
        const left = store.leaveRoom(playerId)
        announce(left.room)
        return
      }
      // 나간 것이 아니라 끊긴 것이다. 자리는 유예 시간 동안 지켜준다.
      announce(store.markDisconnected(playerId))
      if (code) {
        games.get(code)?.setConnected(playerId, false)
        sendGame(code)
        waitThenStandIn(code, playerId)
      }
    })

    /** 게임 이벤트가 공통으로 밟는 확인 절차. */
    /**
     * 이 소켓의 사람이 **자리에 앉아** 있는 판. 관전자와 혼자 해보는 방은 세지 않는다.
     */
    function seatedView(): { code: string; view: GameView } | null {
      const playerId = playerOfSocket.get(socket.id)
      const code = playerId ? store.codeOf(playerId) : null
      const game = code ? games.get(code) : null
      // 봇과 함께 한 판은 세지 않는다 — 혼자 해보기와 같다. 봇을 앉혀 골드를 모을 수 있다.
      if (!playerId || !code || !game || tutorials.has(code) || store.botIds(code).length > 0) return null
      const view = game.view()
      return view.players.some((player) => player.id === playerId) ? { code, view } : null
    }

    function withGame(
      ack: (result: Result<null>) => void,
      run: (game: Game, code: string, playerId: string) => void,
    ): void {
      const playerId = playerOfSocket.get(socket.id)
      const code = playerId ? store.codeOf(playerId) : null
      const game = code ? games.get(code) : null
      if (!playerId || !code || !game) {
        return ack({ ok: false, code: 'GAME_NOT_RUNNING', message: '진행 중인 판이 없습니다.' })
      }
      store.touch(code)
      run(game, code, playerId)
    }
  })

  /**
   * 판 도중 끊긴 사람. 잠깐 기다렸다가 그 자리를 봇이 맡는다 — 남은 사람이 기다리기만 하지 않게.
   * 맡은 동안은 유예가 지나도 자리를 치우지 않고, 돌아오면 바로 돌려준다(`room:join`).
   */
  function waitThenStandIn(code: string, playerId: string): void {
    const game = games.get(code)
    if (!game || game.isOver || tutorials.has(code)) return
    clearTimeout(standInTimers.get(playerId))
    const timer = setTimeout(() => {
      standInTimers.delete(playerId)
      const room = store.view(code)
      const seat = room?.players.find((player) => player.id === playerId)
      if (!room || !seat || seat.connected || seat.bot || games.get(code) !== game || game.isOver) return
      let table = botTables.get(code)
      if (!table) {
        table = new BotTable(game, [], (move) => botMoved(code, move), { level: room.settings.botLevel })
        botTables.set(code, table)
      }
      // 판에게는 «돌아온 자리»다 — 끊긴 자리는 투표·확정에서 빠지는데, 봇이 두는 동안은 함께 센다.
      game.setConnected(playerId, true)
      table.seat(playerId)
      announce(store.setStandIn(playerId, true))
      sendGame(code)
    }, standInMs)
    timer.unref?.()
    standInTimers.set(playerId, timer)
  }

  /** 누군가 방에서 빠졌다. 판이 돌고 있었다면 이어갈 수 없다. */
  function leftRoom(code: string, playerId: string): void {
    const game = games.get(code)
    if (!game) return
    const seat = game.view().players.find((player) => player.id === playerId)
    if (!seat) return
    abortGame(code, `${seat.displayName}님이 나가서 판을 이어갈 수 없습니다.`)
  }

  function bind(socket: GameSocket, playerId: string, code: string) {
    // 같은 사람이 다른 탭에서 붙었다면 이전 소켓의 연결 고리를 끊는다.
    const stale = socketOfPlayer.get(playerId)
    if (stale && stale !== socket.id) playerOfSocket.delete(stale)

    playerOfSocket.set(socket.id, playerId)
    socketOfPlayer.set(playerId, socket.id)
    /*
     * 앞서 있던 방에서는 빠진다. 다른 방으로 옮겨 가도 옛 방의 상태·대화가 계속 따라와
     * 새 방 화면에 섞였다. 소켓 자신의 방(socket.id)은 개인 전송 통로라 남긴다.
     */
    for (const joined of socket.rooms) {
      if (joined !== socket.id && joined !== code) socket.leave(joined)
    }
    socket.join(code)
  }

  function unbind(socketId: string, playerId: string | undefined) {
    playerOfSocket.delete(socketId)
    if (playerId && socketOfPlayer.get(playerId) === socketId) socketOfPlayer.delete(playerId)
  }

  const sweeper = setInterval(() => {
    const { changed, closedCodes, idleCodes } = store.sweep()
    for (const room of changed) {
      sendRoom(room)
      // 유예를 넘겨 자리가 비었다. 판이 돌고 있었다면 여기서 접는다.
      const game = games.get(room.code)
      if (game) {
        const missing = game.view().players.find((seat) => !room.players.some((p) => p.id === seat.id))
        if (missing) abortGame(room.code, `${missing.displayName}님이 돌아오지 않아 판을 접습니다.`)
      }
    }
    for (const code of closedCodes) {
      forgetRoom(code)
      io.to(code).emit('room:closed', { reason: 'empty' })
    }
    for (const code of idleCodes) {
      forgetRoom(code)
      io.to(code).emit('room:closed', { reason: 'idle' })
    }
    if (changed.length > 0 || closedCodes.length > 0 || idleCodes.length > 0) sendRoomList()
  }, SWEEP_INTERVAL_MS)
  sweeper.unref()

  return {
    store,
    stop: () => {
      clearInterval(sweeper)
      for (const timer of unlockTimers.values()) clearTimeout(timer)
      unlockTimers.clear()
      for (const timer of autoTimers.values()) clearTimeout(timer)
      autoTimers.clear()
      return accounts.stop()
    },
  }
}
