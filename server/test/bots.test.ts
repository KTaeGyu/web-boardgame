/**
 * 사람 방의 봇 — 방장이 앉히고, 판이 열리면 스스로 움직인다.
 *
 * 봇의 머리는 shared 의 시험이 본다. 여기서는 배선만 — 앉히기·빼기가 방에 알려지는가,
 * 판이 열리면 봇이 서버에서 토큰을 집는가.
 */

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'

import { io as connect, type Socket } from 'socket.io-client'

import type { GameView, Result, RoomView } from '@the-gang/shared'

import { createApp, type GameApp } from '../src/app.ts'

let app: GameApp
let url = ''
const open: Socket[] = []

before(async () => {
  app = createApp({ maxConnections: 100, maxRooms: 100 })
  await new Promise<void>((resolve) => app.http.listen(0, resolve))
  url = `http://localhost:${(app.http.address() as AddressInfo).port}`
})

after(async () => {
  for (const socket of open) socket.disconnect()
  await app.close()
})

async function client(): Promise<Socket> {
  const socket = connect(url, { transports: ['websocket'], forceNew: true })
  open.push(socket)
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('connect_error', reject)
  })
  return socket
}

function call<T>(socket: Socket, event: string, ...args: unknown[]): Promise<Result<T>> {
  return new Promise((resolve) => socket.emit(event, ...args, resolve))
}

function until<T>(socket: Socket, event: string, match: (payload: T) => boolean, timeoutMs = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const listener = (payload: T) => {
      if (!match(payload)) return
      clearTimeout(timer)
      socket.off(event, listener)
      resolve(payload)
    }
    const timer = setTimeout(() => {
      socket.off(event, listener)
      reject(new Error(`${event} 를 기다리다 시간이 지났다`))
    }, timeoutMs)
    socket.on(event, listener)
  })
}

describe('사람 방의 봇', () => {
  it('방장이 봇을 앉히고 빼면 방에 알려지고, 남은 사람은 못 앉힌다', async () => {
    const host = await client()
    const guest = await client()
    const made = await call<RoomView>(host, 'room:create', { playerId: 'host-aaaa1', nickname: '방장' })
    assert.equal(made.ok, true)
    if (!made.ok) return
    await call(guest, 'room:join', { playerId: 'guest-aaaa1', nickname: '손님', code: made.value.code })

    const seen = until<RoomView>(guest, 'room:updated', (room) => room.players.some((player) => player.bot))
    assert.equal((await call(host, 'room:addBot')).ok, true)
    const room = await seen
    const bot = room.players.find((player) => player.bot)!
    assert.equal(bot.displayName, '봇1')

    assert.equal((await call(guest, 'room:addBot')).ok, false, '방장만 앉힌다')

    const gone = until<RoomView>(guest, 'room:updated', (next) => !next.players.some((player) => player.bot))
    assert.equal((await call(host, 'room:kick', { playerId: bot.id })).ok, true)
    await gone
  })

  it('판이 열리면 봇이 서버에서 스스로 토큰을 집는다', { timeout: 15_000 }, async () => {
    const host = await client()
    const made = await call<RoomView>(host, 'room:create', { playerId: 'host-bbbb1', nickname: '방장' })
    if (!made.ok) return assert.fail(made.message)
    await call(host, 'room:settings', { botLevel: 'hard' })
    await call(host, 'room:addBot')
    await call(host, 'room:addBot')

    const started = await call<GameView>(host, 'game:start')
    assert.equal(started.ok, true, started.ok ? '' : started.message)
    const botsHold = until<GameView>(
      host,
      'game:state',
      (view) => view.players.filter((player) => player.id !== 'host-bbbb1').every((player) => player.currentToken !== null),
      12_000,
    )
    await botsHold
  })
})
