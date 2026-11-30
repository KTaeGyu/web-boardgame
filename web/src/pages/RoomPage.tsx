import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  BOT_LEVELS,
  BOT_LEVEL_HINT,
  BOT_LEVEL_LABEL,
  CHALLENGES,
  GAME_MODES,
  POKER_VARIANTS,
  VARIANTS,
  VARIANT_HINT,
  VARIANT_LABEL,
  GAME_MODE_HINT,
  GAME_MODE_LABEL,
  MAX_MARKS,
  MAX_PLAYERS_LIMIT,
  MAX_RANDOM_CHALLENGES,
  MAX_SPECTATORS_LIMIT,
  MIN_MARKS,
  MIN_PLAYERS,
  READY_CHALLENGES,
  READY_SPECIALISTS,
  canPick,
  challengeFits,
  officialExitChips,
  maxHeists,
  nextHost,
  type ChallengeId,
  type GameMode,
  type PokerVariant,
  type PlayerView,
  type RoomView,
} from '@the-gang/shared'

import { session } from '../lib/auth.ts'
import { Avatar } from '../components/Avatar.tsx'
import { EmoteBubble, EmotePicker, useEmotes } from '../components/Emotes.tsx'
import { CardPicker } from '../components/CardPicker.tsx'
import { PickList } from '../components/PickList.tsx'
import { Chat } from '../components/Chat.tsx'
import { Help } from '../components/Help.tsx'
import { SettingGroup } from '../components/SettingGroup.tsx'
import { Toast, TOAST_MS } from '../components/Toast.tsx'
import { SpecialistGrid } from '../components/SpecialistGrid.tsx'
import { ChoiceModal, ConfirmModal } from '../components/Modal.tsx'
import { useBackIntercept } from '../lib/back.ts'
import { getNickname, usePlayerId } from '../lib/identity.ts'
import { call, socket, useServerEvent } from '../lib/socket.ts'
import { tipPosition, useCardTip } from '../lib/tooltip.ts'
import { useEscapeFallback } from '../lib/useEscape.ts'

/** 방이 닫힌 사유를 사람 말로. 아무 설명 없이 튕겨나가면 고장으로 느껴진다. */
const CLOSED_MESSAGE: Record<string, string> = {
  empty: '방에 아무도 남지 않아 닫혔습니다.',
  idle: '30분 동안 아무 움직임이 없어 방이 닫혔습니다.',
  hostClosed: '방장이 방을 닫았습니다.',
}

/**
 * 그 사람이 걸친 배너. 「없음」과 안 꾸민 사람은 똑같이 없는 것으로 친다 —
 * 그림 파일이 없는 이름이라 깔 것이 없다.
 */
function bannerOf(player: { equipped?: { banner: string } }): string | null {
  const banner = player.equipped?.banner
  return !banner || banner === 'none-banner' ? null : banner
}

export function RoomPage() {
  const { code = '' } = useParams()
  const navigate = useNavigate()
  const emotes = useEmotes()
  /*
   * 자리 없이 보고만 있는가. 주소에 남겨 둔다 — 새로고침해도 자리에 앉혀지지 않아야 한다.
   * 상태로만 들고 있으면 F5 한 번에 구경꾼이 선수가 된다.
   */
  const [params, setParams] = useSearchParams()
  const watching = params.get('watch') === '1'
  const playerId = usePlayerId()
  const nickname = getNickname()

  /*
   * 판이 접혀 밀려온 경우, 그 까닭이 잠깐 뜨는 알림으로 스친다.
   *
   * **첫 렌더에서 한 번만 집는다.** 판이 접히면 같은 주소로 두 번 옮겨 올 수 있는데
   * (game:aborted 와 뒤따르는 room:updated), 뒤엣것은 들고 오는 말이 없어 덮으면
   * 정작 까닭이 사라진다.
   */
  const arrived = (useLocation().state as { notice?: string } | null)?.notice ?? ''
  const [toast, setToast] = useState(arrived)
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  const [room, setRoom] = useState<RoomView | null>(null)
  /**
   * 거절당한 말. 이 자리에 한 줄로 뜬다 — 설정·시작·관전이 모두 여기로 온다.
   *
   * **들어오기 실패와 갈라 둔다.** 예전에는 한 상태였고, 그것이 뜨면 화면을 통째로
   * 대체했다. 들어오지 못했을 때는 보여줄 방이 없으니 맞는 처리지만, 설정 한 칸이
   * 거절당한 것은 방이 멀쩡히 있는데도 참여자와 설정이 함께 사라진다는 뜻이었다.
   */
  const [error, setError] = useState('')
  /** 방에 들어오지 못했다. 그릴 방이 없으므로 이쪽만 화면을 대체한다. */
  const [fatal, setFatal] = useState('')
  const [starting, setStarting] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  /** 방장이 자리에서 물러나려 한다. 방장이 넘어가는 일이라 한 번 묻는다. */
  const [confirmWatch, setConfirmWatch] = useState(false)
  /**
   * 내보내려는 사람. 확인창이 떠 있는 동안만 담아 둔다.
   *
   * `takeover` 는 「자리를 비운 방장을 넘겨받는 길」이라는 표시다. 방장이 내보내는 것과
   * 물어보는 말도, 고를 것도 다르다 — 저쪽은 차단을 고를 수 있고 이쪽은 없다.
   */
  const [kicking, setKicking] = useState<{ id: string; name: string; takeover: boolean } | null>(null)
  /*
   * 설정의 설명은 짚을 때만 뜬다.
   *
   * 예전에는 칸마다 밑에 두 줄씩 깔려 있어서, 휴대폰에서는 설정 하나를 보려고 화면을
   * 몇 번씩 밀어야 했다. 손짓의 규칙은 카드 고르기와 같다 — 마우스는 올리면, 손가락은
   * 누르면 뜬다(useCardTip).
   */
  const { tip: settingTip, handlers: tipOn } = useCardTip()

  /** 설정 바꾸기는 방장만 할 수 있다. 거절 사유는 그대로 보여준다. */
  async function change(patch: Partial<RoomView['settings']>) {
    /*
     * 답을 기다리지 않고 화면에 먼저 얹는다. 카드 고르기는 배열을 통째로 보내므로, 답이
     * 오기 전에 두 장을 연달아 누르면 둘째가 첫째를 모르는 채로 계산돼 첫째가 사라졌다.
     */
    const before = room
    setRoom((current) => (current ? { ...current, settings: { ...current.settings, ...patch } } : current))
    const result = await call<RoomView>('room:settings', patch)
    if (!result.ok) {
      setError(result.message)
      if (before) setRoom(before)
    } else setError('')
  }

  async function addBot() {
    const result = await call('room:addBot')
    setError(result.ok ? '' : result.message)
  }

  /** 자리에서 물러나 보기만 한다. 성공해야 주소를 바꾼다 — 거절당하면 자리는 그대로다. */
  async function becomeWatcher() {
    const result = await call<RoomView>('room:spectate', {
      playerId,
      nickname,
      code,
      token: session()?.token,
    })
    if (!result.ok) {
      setError(result.message)
      return
    }
    setError('')
    setConfirmWatch(false)
    setRoom(result.value)
    setParams({ watch: '1' }, { replace: true })
  }

  function toggleChallenge(id: ChallengeId, picked: ChallengeId[]) {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]
    void change({ pickedChallenges: next })
  }

  /** 뽑기에서 뺄 도전자. 고정으로 고른 카드는 애초에 후보가 아니라 여기 담지 않는다. */
  function toggleExcludedChallenge(id: ChallengeId, excluded: ChallengeId[]) {
    const next = excluded.includes(id) ? excluded.filter((x) => x !== id) : [...excluded, id]
    void change({ excludedChallenges: next })
  }

  /*
   * 어느 묶음이 펴져 있나.
   *
   * 아무것도 적히지 않은 묶음은 **방장에게만 펴져 있다** — 설정을 만지는 사람은
   * 방장뿐이고, 나머지에게는 읽을거리라 접힌 편이 짧다. 한 번 여닫으면 그 사람의
   * 선택이 이긴다.
   */
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({})
  const flip = (key: string, fallback: boolean) =>
    setGroupOpen((current) => ({ ...current, [key]: !(current[key] ?? fallback) }))

  /*
   * 숫자 칸은 지우는 도중에 빈 값이 되고, 그때 0 을 보내면 서버가 거절해 붉은 줄이 뜬다.
   * 고치는 중일 뿐이므로 범위를 벗어난 값은 보내지 않고 흘린다 — 칸은 방의 값으로 돌아온다.
   *
   * **네 칸이 모두 여기를 지나야 한다.** 최대 인원만 날것으로 보내다가, 3 아래를 치는
   * 순간 「최대 인원은 3~10명입니다」가 떴다.
   */
  const NUMBER_RANGE = {
    vaultsToWin: [MIN_MARKS, MAX_MARKS],
    alarmsToLose: [MIN_MARKS, MAX_MARKS],
    randomChallenges: [0, MAX_RANDOM_CHALLENGES],
    maxPlayers: [MIN_PLAYERS, MAX_PLAYERS_LIMIT],
    maxSpectators: [0, MAX_SPECTATORS_LIMIT],
  } as const

  function changeNumber(key: keyof typeof NUMBER_RANGE, raw: string) {
    const value = Number(raw)
    const [min, max] = NUMBER_RANGE[key]
    if (!Number.isInteger(value) || value < min || value > max) return
    void change({ [key]: value })
  }



  // 판이 열리면 방에 있는 모두가 함께 테이블로 옮겨간다. 보고 있던 사람은 보는 자리로.
  useEffect(() => {
    if (room?.phase !== 'playing') return
    navigate(watching ? `/rooms/${code}/watch` : `/rooms/${code}/game`, { replace: true })
  }, [room?.phase, code, navigate, watching])

  /**
   * 들어오기. 처음 입장이든, 새로고침이든, 잠깐 끊겼다 돌아온 것이든 같은 요청이다.
   * 서버는 이미 그 방에 자리가 있으면 입장이 아니라 재접속으로 처리한다.
   */
  useEffect(() => {
    if (!nickname) {
      navigate('/', { replace: true })
      return
    }

    let alive = true
    const enter = async () => {
      const result = await call<RoomView>(watching ? 'room:spectate' : 'room:join', {
        playerId,
        nickname,
        code,
        // 표는 꾸민 차림을 자리에 붙이려고 함께 간다. 게스트에게는 없다.
        token: session()?.token,
      })
      if (!alive) return
      if (result.ok) {
        setRoom(result.value)
        setFatal('')
      } else {
        setFatal(result.message)
      }
    }

    // 끊겨 있으면 지금 보내지 않는다. 붙는 순간 아래 connect 가 부르므로 두 번이 된다.
    if (socket.connected) void enter()
    socket.on('connect', enter) // 재연결 때마다 자리를 다시 잡는다
    return () => {
      alive = false
      socket.off('connect', enter)
    }
  }, [code, nickname, playerId, navigate, watching])

  useServerEvent(
    'room:updated',
    useCallback(
      (next: RoomView) => {
        if (next.code === code) setRoom(next)
      },
      [code],
    ),
  )

  /* 덮개가 하나도 없을 때만 받는다. 무엇이 떠 있는지 여기서 셀 필요가 없다. */
  useEscapeFallback(
    true,
    useCallback(() => setConfirmLeave(true), []),
  )

  useServerEvent(
    'room:closed',
    useCallback(
      (payload: { reason: string }) =>
        navigate('/rooms', { replace: true, state: { notice: CLOSED_MESSAGE[payload.reason] } }),
      [navigate],
    ),
  )

  // 내보내진 것은 방이 닫힌 것과 다르다. 왜 튕겼는지 그 사람만 알아야 할 말이 있다.
  useServerEvent(
    'room:kicked',
    useCallback(
      (payload: { message: string }) =>
        navigate('/rooms', { replace: true, state: { notice: payload.message } }),
      [navigate],
    ),
  )

  async function leave() {
    await call<null>('room:leave')
    navigate('/rooms')
  }

  /*
   * 대기실에서의 뒤로가기는 방에서 나가는 것이다.
   *
   * 화면만 목록으로 보내면 자리는 남는다 — 정원을 먹고, 남들에게는 아직 있는 사람으로
   * 보인다. 대기실은 언제든 다시 들어올 수 있으니 묻지 않고 나간다. 관전 중이었으면
   * 관전 목록에서 빠진다.
   *
   * 돌아가는 자리는 목록으로 바꿔 둔다(replace). 그러지 않으면 뒤로가기 한 번에
   * 방금 나온 방 주소로 되돌아와 다시 들어가진다.
   */
  useBackIntercept(true, () => {
    void call<null>('room:leave')
    navigate('/rooms', { replace: true })
  })

  if (fatal) {
    return (
      <main className="page page--narrow">
        <Link className="link-back" to="/rooms">
          ← 방 목록
        </Link>
        <p className="error">{fatal}</p>
      </main>
    )
  }

  if (!room) {
    return (
      <main className="page page--narrow">
        <p className="empty">방에 들어가는 중…</p>
      </main>
    )
  }

  const host = room.players.find((player) => player.id === room.hostId)
  const iAmHost = room.hostId === playerId
  /** 이 포커 방식이 덱 52장으로 감당하는 정원. 자세한 산수는 shared/src/variants.ts. */
  const seatLimit = VARIANTS[room.settings.variant].maxSeats
  /** 서클잭인가. 와일드를 켠 것도 같은 줄로 친다 — 목록에는 한 줄만 선다. */
  const circling = room.settings.variant === 'circle' || room.settings.variant === 'circleWild'
  const enoughPlayers = room.players.length >= MIN_PLAYERS
  const everyoneHere = room.players.every((player) => player.connected)
  /** 무작위로 뽑을 수 있는 도전자가 몇 장 남았나. 고른 것과 뺀 것을 덜어낸 나머지다. */
  // 이 포커 방식에서 뜻이 서는 도전자만 목록에 세운다(역주행·조커 등은 한 줄 공용 전용).
  const fittingChallenges = READY_CHALLENGES.filter((id) => challengeFits(id, room.settings.variant))
  const challengePool = fittingChallenges.filter(
    (id) =>
      !room.settings.pickedChallenges.includes(id) && !room.settings.excludedChallenges.includes(id),
  ).length
  /** 해결사가 서 있는 판 수. 접힌 묶음 머리에 적는다 — 표를 펴지 않아도 읽히게. */
  const specialistHeists = room.settings.specialistRounds.filter(
    (id, at) => id !== null || room.settings.specialistRandomRounds[at],
  ).length
  // 직접 고르기인데 아무것도 고르지 않았다. 설정은 그대로 두고 시작만 막는다.
  const needsCards =
    room.settings.mode === 'custom' &&
    room.settings.pickedChallenges.length === 0 &&
    room.settings.randomChallenges === 0 &&
    room.settings.specialistRounds.every((id) => id === null) &&
    room.settings.specialistRandomRounds.every((on) => !on)
  // 내가 빠진 뒤의 인원으로 다음 방장을 미리 구한다. 서버가 실제로 쓰는 규칙과 같은 함수다.
  // 봇은 방장이 될 수 없다 — 서버도 사람 중에서만 고른다.
  const successor = iAmHost ? nextHost(room.players.filter((player) => player.id !== playerId && !player.bot)) : null
  /*
   * 자리를 비운 방장을 내가 넘겨받을 수 있는가.
   *
   * 자리에 앉아 있어야 한다 — 구경하는 사람은 방장이 될 수 없다(관전으로 물러날 때
   * 방장을 내려놓는 것과 같은 규칙). 먼저 부른 사람이 가지므로 여럿에게 동시에 뜬다.
   */
  const canTakeOver =
    !iAmHost && !watching && room.players.some((player) => player.id === playerId) && !host?.connected

  async function startGame() {
    setStarting(true)
    const result = await call<unknown>('game:start')
    setStarting(false)
    // 성공하면 지운다. 남겨두면 지난번에 거절당한 줄이 판으로 넘어가는 순간까지 붙어 있다.
    setError(result.ok ? '' : result.message)
  }

  return (
    <main className="page room-page">
      {toast && (
        <div className="toasts" role="status" aria-live="polite">
          <Toast text={toast} tone="info" onAway={() => setToast('')} />
        </div>
      )}

      <div className="room-header">
        {/* 나가는 길이 화면 아래에만 있으면 설정을 다 지나쳐 내려가야 한다. 제목 옆에도 둔다. */}
        <button
          type="button"
          className="room-header__back"
          onClick={() => setConfirmLeave(true)}
          aria-label="방 나가기"
          title="방 나가기"
        >
          ←
        </button>
        <h1 className="room-header__host">{host?.displayName ?? '?'}님의 방</h1>
        <span className="room-header__code">{room.code}</span>
      </div>

      <div className="room-body">
        <section className="panel">
          <h2 className="section-title">
            참여자 {room.players.length} / {room.settings.maxPlayers}
          </h2>
          <ul className="player-list">
            {room.players.map((player, index) => (
              <li
                key={player.id}
                className={[
                  'player',
                  player.connected ? '' : 'player--offline',
                  player.id === playerId ? 'player--me' : '',
                  bannerOf(player) ? 'player--banner' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {/* 제일 바깥 겹. 줄 전체에 깔리고 오른쪽에서 왼쪽으로 옅어진다. */}
                {bannerOf(player) && (
                  <span
                    className="player__banner"
                    style={{ backgroundImage: `url(/banners/${bannerOf(player)}.svg)` }}
                    aria-hidden="true"
                  />
                )}
                <span className="player__seat">{index + 1}</span>
                {/* 이름 바로 앞에 선다. 게스트도 기본 네모라 자리가 늘 차 있다. */}
                <Avatar equipped={player.equipped} label={player.displayName} />
                {/*
                  이름은 자리에 맞춰 잘린다. 짚으면 전체 이름과 지금 상태가 뜬다 —
                  예전에는 방장이 아니면 아무것도 뜨지 않고 금지 표시만 났다.
                */}
                <span className="player__name" {...tipOn(describePlayer(player, playerId))}>
                  {player.displayName}
                  {player.id === playerId && ' (나)'}
                </span>
                {/*
                  말풍선 자리. **늘 비워 둔다** — 감정이 올 때마다 칸이 생겼다 사라지면
                  줄 안의 것들이 좌우로 흔들린다. 폭은 고정이고 안에서만 튀어오른다.
                */}
                <span className="player__emote">
                  <EmoteBubble emote={emotes.live[player.id]} />
                </span>
                {player.isHost && <span className="player__tag">방장</span>}
                {player.bot && <span className="player__tag player__tag--bot">봇</span>}
                {!player.connected && <span className="player__tag--waiting">자리 비움</span>}
                {/*
                  방장만, 자기 자신은 빼고. 판이 도는 중에는 서버가 막는다.

                  하나 더 있다 — 자리를 비운 방장은 앉아 있는 누구나 내보낼 수 있다.
                  방장이 없으면 시작도 설정도 막혀 방이 통째로 멈추기 때문이다.
                  구경하는 사람에게는 뜨지 않는다. 서버가 같은 판단을 한 번 더 한다.
                */}
                {(iAmHost ? player.id !== playerId : canTakeOver && player.isHost) && (
                  <button
                    type="button"
                    className="player__kick"
                    onClick={() =>
                      // 봇은 차단할 것도 물어볼 것도 없다. 바로 뺀다.
                      player.bot
                        ? void call('room:kick', { playerId: player.id })
                        : setKicking({ id: player.id, name: player.displayName, takeover: !iAmHost })
                    }
                    aria-label={
                      iAmHost
                        ? `${player.displayName}님 내보내기`
                        : `${player.displayName}님을 내보내고 방장 넘겨받기`
                    }
                    title={iAmHost ? '내보내기' : '내보내고 방장 넘겨받기'}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>

          {/* 봇 자리. 방장만 앉히고 빼며, 난이도는 방의 봇 모두에게 같다. */}
          {(iAmHost || room.players.some((player) => player.bot)) && (
            <div className="room-bots">
              {iAmHost && (
                <button
                  type="button"
                  className="btn room-bots__add"
                  disabled={room.players.length >= room.settings.maxPlayers}
                  title={room.players.length >= room.settings.maxPlayers ? '정원이 찼습니다' : undefined}
                  onClick={() => void addBot()}
                >
                  + 봇 앉히기
                </button>
              )}
              <div className="bot-level" role="radiogroup" aria-label="봇 난이도">
                <span className="bot-level__label">
                  봇 난이도
                  <Help title="봇" label="봇 설명" text={BOT_HELP} />
                </span>
                {BOT_LEVELS.map((level) => (
                  <button
                    key={level}
                    type="button"
                    role="radio"
                    aria-checked={room.settings.botLevel === level}
                    disabled={!iAmHost}
                    className={`bot-level__pick ${room.settings.botLevel === level ? 'bot-level__pick--on' : ''}`}
                    onClick={() => void change({ botLevel: level })}
                  >
                    {BOT_LEVEL_LABEL[level]}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/*
            보고만 있는 사람들. 자리에 앉은 사람과 같은 목록에 두면 인원수가 헷갈린다 —
            게임을 시작할 수 있는지는 앉은 사람 수로만 정해진다.
          */}
          {room.spectators.length > 0 && (
            <>
              <h3 className="watchers__title">
                관전 {room.spectators.length} / {room.settings.maxSpectators}
              </h3>
              <ul className="watchers">
                {room.spectators.map((watcher) => (
                  <li key={watcher.id} className={watcher.id === playerId ? 'watchers--me' : ''}>
                    {watcher.nickname}
                    {watcher.id === playerId && ' (나)'}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="panel">
          <h2 className="section-title">게임 설정</h2>

          {/*
            * 포커 방식이 모드보다 앞에 선다. 「어떤 포커인가」가 정해져야 「어떤 카드가
            * 걸리는가」가 뜻을 갖는다. 둘은 곱해진다 — 오마하 + 프로 모드가 성립한다.
            */}
          {/*
            와일드카드를 켠 서클잭은 계약에서 따로 선 변형(circleWild)이지만, 고르는 자리에는
            **한 줄과 체크칸**으로 보인다. 목록에 「서클잭」이 둘 서면 무엇이 다른지
            이름만으로 가려야 한다.
          */}
          <PickList
            label="포커 방식"
            hint="어떤 포커로 할지 정합니다. 카드를 몇 장 받는지, 공용 카드가 어떻게 깔리는지, 그중 무엇으로 손을 만드는지가 방식마다 다릅니다. 방식에 따라 앉을 수 있는 인원도 달라집니다."
            options={POKER_VARIANTS.filter((variant) => variant !== 'circleWild').map((variant) => ({
              id: variant,
              name: VARIANT_LABEL[variant],
              text: VARIANT_HINT[variant],
            }))}
            picked={circling ? 'circle' : room.settings.variant}
            disabled={!iAmHost}
            onPick={(id) => void change({ variant: id as PokerVariant })}
          />

          {circling && (
            <label className="check">
              <input
                type="checkbox"
                checked={room.settings.variant === 'circleWild'}
                disabled={!iAmHost}
                onChange={(event) => void change({ variant: event.target.checked ? 'circleWild' : 'circle' })}
              />
              <span
                {...tipOn(
                  '마지막에 원 한가운데 한 장이 더 열립니다. 자리가 자유로운 카드라, 붙어 있는 3장 중 아무 자리에나 끼워 쓸 수 있습니다. 숫자와 무늬는 보이는 그대로이고 모두에게 같은 한 장입니다. 내 카드 두 장은 그대로 씁니다.',
                )}
              >
                가운데 와일드카드
                <i className="setting__more" aria-hidden="true">
                  ?
                </i>
              </span>
            </label>
          )}

          <PickList
            label="진행 방식"
            hint="도전자·해결사 카드가 어떻게 걸리는지 정합니다. 포커 방식과는 따로 정하며 둘이 함께 걸립니다 — 오마하로 프로 모드를 할 수 있습니다."
            options={GAME_MODES.map((mode) => ({
              id: mode,
              name: GAME_MODE_LABEL[mode],
              text: GAME_MODE_HINT[mode],
            }))}
            picked={room.settings.mode}
            disabled={!iAmHost}
            onPick={(id) => void change({ mode: id as GameMode })}
          />

          {room.settings.mode === 'custom' && (
            <>
              <div className="setting">
                <span
                  className="setting__label"
                  {...tipOn(
                    `금고를 다 열면 이기고, 경보가 다 울리면 집니다. 한 게임은 최대 ${maxHeists(
                      room.settings.vaultsToWin,
                      room.settings.alarmsToLose,
                    )}판입니다. 수를 줄이면 없어지는 판에 둔 해결사도 함께 지워집니다.`,
                  )}
                >
                  금고와 경보
                  <i className="setting__more" aria-hidden="true">
                    ?
                  </i>
                </span>
                <div className="number-row">
                  <label className="number-field">
                    <span>금고</span>
                    <input
                      className="number-input"
                      type="number"
                      min={MIN_MARKS}
                      max={MAX_MARKS}
                      value={room.settings.vaultsToWin}
                      disabled={!iAmHost}
                      onChange={(event) => changeNumber('vaultsToWin', event.target.value)}
                    />
                  </label>
                  <label className="number-field">
                    <span>경보</span>
                    <input
                      className="number-input"
                      type="number"
                      min={MIN_MARKS}
                      max={MAX_MARKS}
                      value={room.settings.alarmsToLose}
                      disabled={!iAmHost}
                      onChange={(event) => changeNumber('alarmsToLose', event.target.value)}
                    />
                  </label>
                </div>
              </div>

              {/* 다인원 규칙. 공식은 9·10인에 0 칩이 끼고, 7인부터 퇴장 칩이 나온다. */}
              <div className="setting">
                <span
                  className="setting__label"
                  {...tipOn(
                    '공식: 9인은 0·1~8, 10인은 0·0·1~8 (0 둘끼리는 순서가 없습니다). 번호 순서: 늘 1부터 인원수까지.',
                  )}
                >
                  토큰 번호
                  <i className="setting__more" aria-hidden="true">
                    ?
                  </i>
                </span>
                <div className="settings__choices">
                  {(
                    [
                      ['official', '공식'],
                      ['sequential', '1~인원수'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`sound__track ${(room.settings.tokenStyle ?? 'official') === id ? 'sound__track--on' : ''}`}
                      disabled={!iAmHost}
                      aria-pressed={(room.settings.tokenStyle ?? 'official') === id}
                      onClick={() => void change({ tokenStyle: id })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting">
                <span
                  className="setting__label"
                  {...tipOn(
                    '4라운드에 함께 집는 칩입니다. 쥔 사람은 결과 공개에서 빠집니다. 공식은 7인 1 · 8~9인 2 · 10인 3장, 5~6인에 1장을 두면 쉬워집니다.',
                  )}
                >
                  퇴장 칩
                  <i className="setting__more" aria-hidden="true">
                    ?
                  </i>
                </span>
                <div className="number-row">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={room.settings.exitChips === null || room.settings.exitChips === undefined}
                      disabled={!iAmHost}
                      onChange={(event) =>
                        void change({ exitChips: event.target.checked ? null : officialExitChips(room.players.length) })
                      }
                    />
                    <span>공식대로</span>
                  </label>
                  {room.settings.exitChips !== null && room.settings.exitChips !== undefined && (
                    <label className="number-field">
                      <span>장수</span>
                      <input
                        className="number-input"
                        type="number"
                        min={0}
                        max={3}
                        value={room.settings.exitChips}
                        disabled={!iAmHost}
                        onChange={(event) => {
                          const value = Number(event.target.value)
                          if (Number.isInteger(value) && value >= 0 && value <= 3) void change({ exitChips: value })
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>

              {/*
                함께 걸면 어긋나는 짝은 서로 잠근다. 「빠른 접근」이 1라운드를 건너뛰면
                감지기가 보는 「처음 선언」이 2라운드가 되어, 규칙대로 돌아도
                「두 번 집은 뒤에 감지가 왔다」로 읽힌다.
              */}
              <SettingGroup
                title="도전자 카드"
                summary={
                  room.settings.pickedChallenges.length === 0
                    ? '고른 것 없음'
                    : `${room.settings.pickedChallenges.length}장 고름`
                }
                open={groupOpen.challenges ?? iAmHost}
                onToggle={() => flip('challenges', iAmHost)}
              >
                <CardPicker
                  label={`모든 판에 걸 카드 (${room.settings.pickedChallenges.length}장)`}
                  hint={
                    fittingChallenges.some((id) => !canPick(id, room.settings.pickedChallenges))
                      ? '고른 것이 모든 판에 함께 걸립니다. 함께 걸 수 없는 카드(빠른 접근·역주행과 감지기, 급한 도주와 통신두절)는 서로 잠깁니다.'
                      : '고른 것이 모든 판에 함께 걸립니다.'
                  }
                  options={fittingChallenges.map((id) => ({
                    id,
                    name: CHALLENGES[id].name,
                    text: CHALLENGES[id].text,
                    locked: !canPick(id, room.settings.pickedChallenges),
                  }))}
                  picked={room.settings.pickedChallenges}
                  disabled={!iAmHost}
                  onToggle={(id) => toggleChallenge(id as ChallengeId, room.settings.pickedChallenges)}
                />
              </SettingGroup>

              <SettingGroup
                title="무작위 도전자"
                summary={
                  room.settings.randomChallenges === 0
                    ? '뽑지 않음'
                    : `판마다 ${room.settings.randomChallenges}장` +
                      (room.settings.excludedChallenges.length > 0
                        ? ` · ${room.settings.excludedChallenges.length}장 뺌`
                        : '')
                }
                open={groupOpen.random ?? iAmHost}
                onToggle={() => flip('random', iAmHost)}
              >
              <div className="setting">
                <span
                  className="setting__label"
                  {...tipOn(
                    '판마다 이만큼을 무작위로 새로 뽑아 얹습니다. 위에서 고른 카드와는 겹치지 않고, 지난 판에 나왔던 카드는 다시 나올 수 있습니다.',
                  )}
                >
                  판마다 새로 뽑기
                  <i className="setting__more" aria-hidden="true">
                    ?
                  </i>
                </span>
                <div className="number-row">
                  <label className="number-field">
                    <span>장수</span>
                    <input
                      className="number-input"
                      type="number"
                      min={0}
                      max={MAX_RANDOM_CHALLENGES}
                      value={room.settings.randomChallenges}
                      disabled={!iAmHost}
                      onChange={(event) => changeNumber('randomChallenges', event.target.value)}
                    />
                  </label>
                </div>

                <label className="check">
                  <input
                    type="checkbox"
                    checked={room.settings.randomChallengesOnWin}
                    disabled={!iAmHost}
                    onChange={(event) => void change({ randomChallengesOnWin: event.target.checked })}
                  />
                  <span {...tipOn('켜면 첫 판에는 나오지 않습니다. 위에서 고른 카드는 이것과 상관없이 늘 걸립니다.')}>
                    이긴 다음 판에만 얹기
                    <i className="setting__more" aria-hidden="true">
                      ?
                    </i>
                  </span>
                </label>

                <label className="check">
                  <input
                    type="checkbox"
                    checked={room.settings.randomChallengesStay}
                    disabled={!iAmHost}
                    onChange={(event) => void change({ randomChallengesStay: event.target.checked })}
                  />
                  <span {...tipOn('판이 갈수록 쌓입니다. 이미 걸린 카드는 다시 뽑지 않습니다.')}>
                    한 번 나온 카드는 계속 걸어두기
                    <i className="setting__more" aria-hidden="true">
                      ?
                    </i>
                  </span>
                </label>
              </div>

              {/*
                뺄 카드는 **뽑을 때만** 뜻이 있다. 장수가 0이면 뽑지 않으므로 이 목록도
                서지 않는다 — 늘 세워 두면 쓸 일 없는 설정이 자리를 먹고, 처음 보는
                사람은 위의 목록과 무엇이 다른지부터 묻게 된다.
              */}
              {room.settings.randomChallenges > 0 && (
                <CardPicker
                  label={`뽑기에서 뺄 카드 (${room.settings.excludedChallenges.length}장)`}
                  hint="표시한 카드는 무작위로 뽑히지 않습니다. 위에서 고른 카드는 이미 걸려 있어 뽑기 후보가 아니므로 잠깁니다."
                  tone="exclude"
                  options={fittingChallenges.map((id) => ({
                    id,
                    name: CHALLENGES[id].name,
                    text: CHALLENGES[id].text,
                    locked: room.settings.pickedChallenges.includes(id),
                  }))}
                  picked={room.settings.excludedChallenges}
                  disabled={!iAmHost}
                  onToggle={(id) =>
                    toggleExcludedChallenge(id as ChallengeId, room.settings.excludedChallenges)
                  }
                />
              )}

              {/* 다 빼 두면 뽑을 것이 없다. 설정은 그대로 두고 사실만 알린다. */}
              {room.settings.randomChallenges > 0 && challengePool === 0 && (
                <p className="notice notice--warn">
                  뽑을 도전자가 남지 않았습니다. 이대로면 무작위로는 아무것도 걸리지 않습니다.
                </p>
              )}
              </SettingGroup>

              <SettingGroup
                title="해결사 배치"
                summary={
                  specialistHeists === 0
                    ? '배치 없음'
                    : `${specialistHeists}판` +
                      (room.settings.excludedSpecialists.length > 0
                        ? ` · ${room.settings.excludedSpecialists.length}장 뺌`
                        : '')
                }
                open={groupOpen.specialists ?? iAmHost}
                onToggle={() => flip('specialists', iAmHost)}
              >
                <SpecialistGrid
                  rounds={room.settings.specialistRounds}
                  randomRounds={room.settings.specialistRandomRounds}
                  onLoss={room.settings.specialistOnLoss}
                  excluded={room.settings.excludedSpecialists}
                  disabled={!iAmHost}
                  onChange={(specialistRounds) => void change({ specialistRounds })}
                  onRandomChange={(specialistRandomRounds) => void change({ specialistRandomRounds })}
                  onLossChange={(specialistOnLoss) => void change({ specialistOnLoss })}
                  onExcludedChange={(excludedSpecialists) => void change({ excludedSpecialists })}
                />

                {/* 다 빼 두면 뽑을 것이 없다. 그 판은 해결사 없이 지나간다. */}
                {room.settings.specialistRandomRounds.some(Boolean) &&
                  room.settings.excludedSpecialists.length === READY_SPECIALISTS.length && (
                    <p className="notice notice--warn">
                      뽑을 해결사가 남지 않았습니다. 무작위로 둔 판은 해결사 없이 지나갑니다.
                    </p>
                  )}
              </SettingGroup>
            </>
          )}

          <label className="check">
            <input
              type="checkbox"
              checked={room.settings.showTakeCounts ?? false}
              disabled={!iAmHost}
              onChange={(event) => void change({ showTakeCounts: event.target.checked })}
            />
            <span
              {...tipOn(
                '라운드가 확정되면, 각자 쥔 토큰을 그 라운드에 몇 번 가져갔는지 토큰 옆에 숫자로 붙습니다(2번 이상일 때만). 누가 그 자리를 고집했는지가 보여 조금 쉬워집니다.',
              )}
            >
              가져간 횟수 보이기
              <i className="setting__more" aria-hidden="true">
                ?
              </i>
            </span>
          </label>

          <label className="check">
            <input
              type="checkbox"
              checked={room.settings.jokers ?? false}
              disabled={!iAmHost || VARIANTS[room.settings.variant].layout !== 'row'}
              onChange={(event) => void change({ jokers: event.target.checked })}
            />
            <span
              {...tipOn(
                '덱에 조커 두 장을 섞습니다. 내 손에 오면 새로 두 장을 받아 하나를 고르고, 공용에 나오면 그 자리에 두 장이 겹쳐 놓여 둘 중 좋은 쪽을 씁니다. 공용 카드가 한 줄인 방식에서만 켤 수 있습니다.',
              )}
            >
              조커 섞기
              <i className="setting__more" aria-hidden="true">
                ?
              </i>
            </span>
          </label>

          <label className="check">
            <input
              type="checkbox"
              checked={room.settings.vaultCards ?? false}
              disabled={!iAmHost}
              onChange={(event) => void change({ vaultCards: event.target.checked })}
            />
            <span
              {...tipOn(
                '금고를 3개가 아니라 5개 열어야 이깁니다. 금고를 열 때마다 금고 카드를 한 장 뒤집는데, 다섯 장 중 두 장은 다음 판의 노랑(2라운드) 또는 주황(3라운드) 토큰을 한 번 집으면 다시 못 옮기게 만듭니다.',
              )}
            >
              추가 금고(5개 + 금고 카드)
              <i className="setting__more" aria-hidden="true">
                ?
              </i>
            </span>
          </label>

          <div className="setting">
            <span
              className="setting__label"
              {...tipOn(
                '변형 1: 딜러가 카드를 5장 더 받아, 플롭·턴·리버의 공용 카드를 자기 손에서 골라 냅니다. 변형 2: 라운드마다 딜러가 카드를 뽑아(플롭 4장 중 3장, 턴·리버 2장 중 1장) 고르고, 딜러는 라운드마다 왼쪽으로 넘어갑니다. 변형 3: 변형 2와 같되 딜러가 판마다 넘어갑니다. 텍사스 홀덤·오마하에서만 켤 수 있습니다.',
              )}
            >
              딜러
              <i className="setting__more" aria-hidden="true">
                ?
              </i>
            </span>
            <div className="settings__choices">
              {(
                [
                  [0, '없음'],
                  [1, '변형 1'],
                  [2, '변형 2'],
                  [3, '변형 3'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`sound__track ${(room.settings.dealer ?? 0) === id ? 'sound__track--on' : ''}`}
                  disabled={!iAmHost || (id !== 0 && !['texas', 'omaha'].includes(room.settings.variant))}
                  aria-pressed={(room.settings.dealer ?? 0) === id}
                  onClick={() => void change({ dealer: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/*
            정원과 관전 자리는 나란히 선다. 관전은 정원 밖이라 정원이 찬 방에도
            이 자리가 남아 있으면 들어와 볼 수 있다 — 두 수가 함께 보여야 그것이 읽힌다.
          */}
          <div className="setting">
            <span
              className="setting__label"
              {...tipOn(
                '관전은 시작 인원에 들지 않습니다. 정원이 차도 관전 자리가 남아 있으면 들어와 볼 수 있습니다. 0 으로 두면 관전을 받지 않습니다.' +
                  (seatLimit < MAX_PLAYERS_LIMIT
                    ? ` ${VARIANT_LABEL[room.settings.variant]}는 카드를 많이 쓰기 때문에 ${seatLimit}명까지 앉을 수 있습니다.`
                    : ''),
              )}
            >
              자리
              <i className="setting__more" aria-hidden="true">
                ?
              </i>
            </span>
            <div className="number-row">
              <label className="number-field">
                <span>최대 인원</span>
                <input
                  className="number-input"
                  type="number"
                  min={MIN_PLAYERS}
                  max={seatLimit}
                  value={room.settings.maxPlayers}
                  disabled={!iAmHost}
                  onChange={(event) => changeNumber('maxPlayers', event.target.value)}
                />
              </label>
              <label className="number-field">
                <span>관전</span>
                <input
                  className="number-input"
                  type="number"
                  min={0}
                  max={MAX_SPECTATORS_LIMIT}
                  value={room.settings.maxSpectators}
                  disabled={!iAmHost}
                  onChange={(event) => changeNumber('maxSpectators', event.target.value)}
                />
              </label>
            </div>
          </div>

          {!iAmHost && <p className="notice">설정은 방장만 바꿀 수 있습니다.</p>}
        </section>
      </div>

      {/* 거절당한 말은 안내들과 같은 자리에 선다. 방은 그대로 두고 이 줄만 붙는다. */}
      {error && <p className="error">{error}</p>}
      {needsCards && (
        <p className="notice notice--warn">
          직접 고르기를 골랐습니다. 도전자든 해결사든 카드를 하나 이상 골라야 시작할 수 있습니다.
        </p>
      )}
      {iAmHost && !enoughPlayers && (
        <p className="notice">최소 {MIN_PLAYERS}명이 모여야 시작할 수 있습니다.</p>
      )}
      {iAmHost && enoughPlayers && !everyoneHere && (
        <p className="notice">자리를 비운 사람이 있습니다. 돌아오기를 기다려 주세요.</p>
      )}

      {/* 안내문구를 밖으로 뺐다. 아래에 고정되는 것은 버튼뿐이어야 자리가 흔들리지 않는다. */}
      <div className="room-footer">
        {iAmHost && (
          <button
            type="button"
            className="btn btn--primary"
            disabled={!enoughPlayers || !everyoneHere || needsCards || starting}
            onClick={() => void startGame()}
          >
            {starting ? '차리는 중…' : '게임 시작'}
          </button>
        )}
        {/*
          자리와 관전 사이를 오간다. 자리가 하나뿐인 방에서는 물러날 수 없다 —
          앉은 사람이 없어지면 방이 죽는다. 서버가 같은 판단을 한 번 더 한다.
        */}
        {watching ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setParams({}, { replace: true })
            }}
          >
            자리에 앉기
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={room.players.length <= 1}
            title={room.players.length <= 1 ? '혼자 있는 방에서는 바꿀 수 없습니다' : undefined}
            onClick={() => (iAmHost ? setConfirmWatch(true) : void becomeWatcher())}
          >
            관전하기
          </button>
        )}

        <button type="button" className="btn btn--danger" onClick={() => setConfirmLeave(true)}>
          방 나가기
        </button>

        {/*
          대화는 방에 속한다. 대기실에서 하던 말이 판으로, 판에서 하던 말이 다시 대기실로
          이어진다 — 화면을 옮길 때마다 방에 다시 들어가고, 서버가 지난 말을 건네주기 때문이다.

          단추를 버튼 줄 안에 두는 것은 넓은 화면 때문이다. 화면 모서리에 띄우면 가운데
          구역에서 멀리 떨어져 혼자 노는데, 줄 안에 있으면 오른쪽 끝이 본문과 같은 선에 선다.
          좁은 화면에서는 제자리에 떠 있는다(position: fixed).
        */}
        {/* 대화 단추 옆에 나란히. 둘 다 남에게 무언가 보내는 자리다. */}
        <EmotePicker onPick={emotes.send} />
        <Chat code={code} />
      </div>

      {/*
        넘겨받는 길에는 고를 것이 없다 — 차단은 이쪽에 없다. 방을 넘겨받는 것과 영영 못
        들어오게 하는 것은 다른 이야기이고, 자리를 비운 사람은 그 자리에서 반박할 수 없다.
      */}
      {kicking?.takeover && (
        <ConfirmModal
          title="방장을 넘겨받으시겠습니까?"
          confirmLabel="넘겨받기"
          cancelLabel="그만두기"
          onConfirm={() => {
            void call('room:kick', { playerId: kicking.id })
            setKicking(null)
          }}
          onCancel={() => setKicking(null)}
        >
          <strong>{kicking.name}</strong>님이 자리를 비워 방이 멈춰 있습니다. 내보내고 방장을
          가져옵니다.
          <br />
          그분은 방 번호로 다시 들어올 수 있습니다.
        </ConfirmModal>
      )}

      {settingTip && (
        <div className="card-tip" style={tipPosition(settingTip)}>
          {settingTip.text}
        </div>
      )}

      {kicking && !kicking.takeover && (
        <ChoiceModal
          title={`${kicking.name}님을 내보냅니다`}
          onClose={() => setKicking(null)}
          actions={[
            {
              label: '내보내기',
              onClick: () => {
                void call('room:kick', { playerId: kicking.id })
                setKicking(null)
              },
            },
            {
              label: '차단하기',
              tone: 'danger',
              onClick: () => {
                void call('room:kick', { playerId: kicking.id, ban: true })
                setKicking(null)
              },
            },
          ]}
        >
          <strong>내보내기</strong> — 방 번호를 알면 다시 들어올 수 있습니다.
          <br />
          <strong>차단하기</strong> — 내보내고, 이 방이 닫힐 때까지 다시 못 들어옵니다.
        </ChoiceModal>
      )}

      {confirmWatch && (
        <ConfirmModal
          title="관전으로 바꾸시겠습니까?"
          confirmLabel="관전하기"
          cancelLabel="취소"
          onConfirm={() => void becomeWatcher()}
          onCancel={() => setConfirmWatch(false)}
        >
          자리에서 물러나 보기만 합니다. 구경하는 사람은 방장이 될 수 없어서,{' '}
          {successor ? (
            <>
              방장이 <strong>{successor.displayName}</strong>님에게 넘어갑니다.
            </>
          ) : (
            <>방장이 남아 있는 사람에게 넘어갑니다.</>
          )}
          <br />
          시작 인원에도 들어가지 않습니다.
        </ConfirmModal>
      )}

      {confirmLeave && (
        <ConfirmModal
          title="방을 나가시겠습니까?"
          confirmLabel="나가기"
          cancelLabel="취소"
          onConfirm={() => void leave()}
          onCancel={() => setConfirmLeave(false)}
        >
          <LeaveMessage isHost={iAmHost} successorName={successor?.displayName} />
        </ConfirmModal>
      )}

    </main>
  )
}

/** 나갈 때 무엇이 달라지는지. 방장인가에 따라 결과가 다르다. */
function LeaveMessage({ isHost, successorName }: { isHost: boolean; successorName?: string }) {
  if (!isHost) return <>대기실에서 나갑니다. 방 목록에서 다시 들어올 수 있습니다.</>
  if (!successorName) return <>마지막 사람이라, 나가면 이 방은 사라집니다.</>
  return (
    <>
      방장이 <strong>{successorName}</strong>님에게 넘어갑니다.
    </>
  )
}

/**
 * 참여자 한 줄을 짚었을 때 뜨는 말.
 *
 * 이름은 자리에 맞춰 잘리므로 전체 이름이 먼저다. 그 뒤에 지금 상태를 붙인다 —
 * 「자리 비움」이 무슨 뜻인지가 목록에서 제일 자주 나오는 물음이다.
 */
const BOT_HELP =
  '빈자리에 봇을 앉혀 사람이 모자란 판을 채웁니다. 뺄 때는 봇 이름 옆 × 를 누릅니다.\n\n' +
  BOT_LEVELS.map((level) => `${BOT_LEVEL_LABEL[level]} — ${BOT_LEVEL_HINT[level]}`).join('\n') +
  '\n\n봇도 사람처럼 남의 카드를 모르고 토큰만 보고 맞춥니다. 해결사 카드는 누가 쓸지 표를 내면 봇이 그쪽으로 따라옵니다. 봇이 함께한 게임은 전적과 골드에 들어가지 않습니다.'

function describePlayer(player: PlayerView, me: string): string {
  const parts = [player.displayName]
  if (player.bot) parts.push('봇 — 방장이 앉혔습니다')
  if (player.id === me) parts.push('나')
  if (player.isHost) parts.push('방장 — 설정과 시작을 맡습니다')
  if (!player.connected) parts.push('자리 비움 — 접속이 끊겼지만 자리는 잠시 지켜집니다')
  return parts.join(' · ')
}
