/**
 * 재촉 — 할 일을 마친 사람이 아직 안 한 사람에게 종을 울린다.
 *
 * 판의 흐름과 따로 돈다(채팅처럼). 누가 «아직»인지는 공개 화면만으로 정한다 —
 * 서버와 화면이 같은 함수를 써야 단추가 보이는 자리와 받아 주는 자리가 어긋나지 않는다.
 */

import type { GameView } from './game.ts'

/**
 * 같은 사람이 다시 누를 수 있기까지. 사람 손 연타(초당 10번 남짓)는 막지 않고 매크로만 묶는다 —
 * 한 번에 작은 메시지 둘(받고 한 사람에게 보냄)이라 이 값에서도 서버 부담은 작다(docs/context.md).
 */
export const NUDGE_COOLDOWN_MS = 50

/** 지금 판이 기다리고 있는 사람들. 빈 배열이면 재촉할 상대가 없다. */
export function waitingOn(view: GameView): string[] {
  const ids = view.players.map((player) => player.id)
  switch (view.phase) {
    case 'setup':
      return view.setup ? ids.filter((id) => !view.setup!.done.includes(id)) : []
    case 'picking': {
      if (view.jokerPicking.length > 0) return [...view.jokerPicking]
      if (view.dealer?.picking) return [view.dealer.id]
      if (view.discardingId) return [view.discardingId]
      if (view.changeVote?.open) return ids.filter((id) => !view.changeVote!.voted.includes(id))
      // 「통신두절」은 스스로 집지 못한다 — 재촉해도 할 수 있는 것이 없다.
      const empty = view.players
        .filter((player) => player.currentToken === null && player.id !== view.silencedId)
        .map((player) => player.id)
      if (empty.length > 0 || !view.canConfirm) return empty
      return view.players.filter((player) => !player.ready).map((player) => player.id)
    }
    case 'revealing': {
      const turn = view.reveal?.order[view.reveal.revealed]
      return turn ? [turn] : []
    }
    case 'scanning': {
      const scan = view.scan
      if (!scan) return []
      const open = scan.questions.filter((question) => question.decided === null)
      return ids.filter(
        (id) => id !== scan.targetId && open.some((question) => !question.votes.some((vote) => vote.playerId === id)),
      )
    }
    case 'showdown':
      return ids.filter((id) => !view.continued.includes(id))
    default:
      return []
  }
}

/** `from` 이 `to` 를 지금 재촉할 수 있나. 나는 마쳤고 상대는 아직이어야 한다. */
export function canNudge(view: GameView, from: string, to: string): boolean {
  if (from === to) return false
  if (!view.players.some((player) => player.id === from)) return false
  const waiting = waitingOn(view)
  return waiting.includes(to) && !waiting.includes(from)
}
