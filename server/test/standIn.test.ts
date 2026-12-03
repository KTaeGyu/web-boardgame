/**
 * 판 도중 끊긴 자리를 봇이 맡는다 — 남은 사람이 기다리기만 하지 않게. 돌아오면 돌려준다.
 */

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'

import { io as connect, type Socket } from 'socket.io-client'
import { TOKEN_LOCK_MS, type GameView, type Result, type RoomView } from '@the-gang/shared'

import { createApp, type GameApp } from '../src/app.ts'

let app: GameApp
let url = ''
const open: Socket[] = []

before(async () => {
  app = createApp({ maxConnections: 1000, maxRooms: 1000, standInMs: 150 })
  await new Promise<void>((resolve) => app.http.listen(0, resolve))
  url = `http://localhost:${(app.http.address() as AddressInfo).port}`
})

after(async () => {
  for (const socket of open) socket.disconnect()
  await app.close()
})

function call<T>(socket: Socket, event: string, ...args: unknown[]): Promise<Result<T>> {
  return new Promise((resolve) => socket.emit(event, ...args, resolve))
}

function unwrap<T>(result: Result<T>): T {
  assert.equal(result.ok, true, result.ok ? '' : `${result.code}: ${result.message}`)
  if (!result.ok) throw new Error('unreachable')
  return result.value
}

async function socketUp(): Promise<{ socket: Socket; states: GameView[] }> {
  const socket = connect(url, { transports: ['websocket'], forceNew: true })
  open.push(socket)
  await new Promise<void>((resolve) => socket.once('connect', () => resolve()))
  const states: GameView[] = []
  socket.on('game:state', (view: GameView) => states.push(view))
  return { socket, states }
}

async function until(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const end = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > end) throw new Error('대기 시간 초과')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('끊긴 자리를 봇이 맡는다', () => {
  it('기다린 뒤 봇이 토큰을 집고, 돌아오면 자리를 돌려준다', async () => {
    const ids = ['standinxx-0', 'standinxx-1', 'standinxx-2']
    const people = await Promise.all(ids.map(() => socketUp()))
    const room = unwrap(await call<RoomView>(people[0].socket, 'room:create', { playerId: ids[0], nickname: '가' }))
    for (const [index, person] of people.entries()) {
      if (index === 0) continue
      unwrap(await call<RoomView>(person.socket, 'room:join', { playerId: ids[index], nickname: `사람${index}`, code: room.code }))
    }
    unwrap(await call<GameView>(people[0].socket, 'game:start'))
    const seatOf = (view: GameView | undefined) => view?.players.find((p) => p.id === ids[2])
    await until(() => people[0].states.some((v) => v.phase === 'picking'))

    people[2].socket.disconnect()
    await until(() => app.store.view(room.code)?.players.find((p) => p.id === ids[2])?.standIn === true)
    await until(() => seatOf(people[0].states.at(-1))?.currentToken != null)
    assert.equal(seatOf(people[0].states.at(-1))?.connected, true, '봇이 두는 동안은 판이 그 자리를 함께 센다')

    const back = await socketUp()
    const toasts: string[] = []
    back.socket.on('game:toast', (toast: { text: string }) => toasts.push(toast.text))
    unwrap(await call<RoomView>(back.socket, 'room:join', { playerId: ids[2], nickname: '사람2', code: room.code }))
    assert.equal(app.store.view(room.code)?.players.find((p) => p.id === ids[2])?.standIn, undefined)
    await until(() => toasts.some((text) => text.includes('봇이 대신')))

    // 돌려받은 뒤에는 봇이 그 자리를 두지 않는다 — 남은 둘이 확정해도 그 자리는 확정되지 않는다.
    const held = seatOf(people[0].states.at(-1))!.currentToken!
    const round = people[0].states.at(-1)!.round
    const free = [1, 2, 3].filter((token) => token !== held)
    for (const [index, token] of free.entries()) {
      unwrap(await call<null>(people[index].socket, 'game:take', { token }))
      await new Promise((resolve) => setTimeout(resolve, TOKEN_LOCK_MS + 30))
    }
    for (const person of people.slice(0, 2)) unwrap(await call<null>(person.socket, 'game:ready', { ready: true }))
    await new Promise((resolve) => setTimeout(resolve, 2500))
    const last = people[0].states.at(-1)!
    assert.equal(last.round, round, '봇이 확정했다면 라운드가 넘어갔다')
    assert.equal(seatOf(last)?.ready, false)
    assert.equal(last.players.filter((p) => p.ready).length, 2)
  })
})
