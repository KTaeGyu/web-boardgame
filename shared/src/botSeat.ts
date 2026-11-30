/**
 * 봇의 한 수를 판에 옮긴다. 혼자 해보기·봇끼리 시험·사람 방의 봇 자리가 함께 쓴다.
 *
 * 봇에게 넘기는 것은 사람 자리가 받는 것과 같다 — 판 화면, 내 손패, 그리고 그 자리에만
 * 따로 가는 것(딜러가 고를 카드·조커 대신 뽑은 두 장).
 */

import type { BotAction, BotBrain, BotSecrets } from './bot.ts'
import type { Game, PrivateNote } from './engine.ts'

export function botSecrets(game: Game, id: string): BotSecrets {
  return { dealerPick: game.dealerOptionsOf(id), jokerPick: game.jokerPickOf(id) }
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
  if (action.kind === 'discard') {
    const result = game.discard(id, action.cardIndex)
    return result.ok ? { ok: true, notes: result.value.note ? [result.value.note] : [] } : { ok: false, notes: [] }
  }
  return { ok: plain(game, id, action), notes: [] }
}

function plain(game: Game, id: string, action: Exclude<BotAction, { kind: 'setup' | 'discard' }>): boolean {
  switch (action.kind) {
    case 'take':
      return game.takeToken(id, action.token).ok
    case 'ready':
      return game.setReady(id, true).ok
    case 'reveal':
      return game.revealCard(id).ok
    case 'continue':
      return game.continueAfterHeist(id).ok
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
    case 'wait':
      return false
  }
}
