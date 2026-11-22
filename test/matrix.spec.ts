import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { MatrixAdapter } from '../src/matrix.js'

const ACCESS = 'test-token'

const syncPayload = {
  next_batch: 's42',
  rooms: {
    join: {
      '!room1:homeserver': {
        timeline: {
          events: [
            { type: 'm.room.message', sender: '@other:homeserver', origin_server_ts: 1700, content: { msgtype: 'm.text', body: 'hello' } },
            { type: 'm.room.message', sender: '@bot:homeserver', origin_server_ts: 1701, content: { msgtype: 'm.text', body: 'echo' } },
            { type: 'm.room.message', sender: '@other:homeserver', origin_server_ts: 1702, content: { msgtype: 'm.image', body: 'pic' } },
            { type: 'm.room.member', sender: '@other:homeserver', origin_server_ts: 1703, content: { msgtype: 'm.text', body: 'membership noise' } },
          ],
        },
      },
    },
  },
}

const syncOnce = (): Server => createServer((req, res) => {
  if ((req.url ?? '').startsWith('/_matrix/client/v3/sync')) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(syncPayload))
    return
  }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ errcode: 'M_UNRECOGNIZED' }))
})

let running: Server | undefined

afterEach(() => {
  running?.close()
  running = undefined
})

describe('the Matrix adapter against a mock homeserver', () => {
  it('maps text events, skips its own echoes and non-text types, and records the sync token', async () => {
    running = syncOnce()
    await new Promise<void>((resolve) => {
      running?.listen(0, '127.0.0.1', () => resolve())
    })
    const { port } = running.address() as AddressInfo
    const adapter = new MatrixAdapter({
      homeserverUrl: `http://127.0.0.1:${port}`,
      accessToken: ACCESS,
      userId: '@bot:homeserver',
    })
    const messages = await adapter.pollAfter(undefined)
    expect(adapter.since).toBe('s42')
    expect(messages).toEqual([
      { conversation: '!room1:homeserver', updateId: 1700, sender: '@other:homeserver', text: 'hello' },
    ])
  })

  it('delivers a message through the transactional send endpoint', async () => {
    const bodies: unknown[] = []
    const server = createServer((req, res) => {
      if ((req.url ?? '').includes('/send/m.room.message/')) {
        let body = ''
        req.on('data', (c) => {
          body += c
        })
        req.on('end', () => {
          bodies.push(JSON.parse(body))
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ event_id: '$1' }))
        })
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ errcode: 'M_UNRECOGNIZED' }))
    })
    running = server
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const { port } = server.address() as AddressInfo
    const adapter = new MatrixAdapter({ homeserverUrl: `http://127.0.0.1:${port}`, accessToken: ACCESS })
    await adapter.send('!room1:homeserver', 'deliver this')
    expect(bodies).toEqual([{ msgtype: 'm.text', body: 'deliver this' }])
  })

  it('refuses to construct without a token or homeserver', () => {
    expect(() => new MatrixAdapter({ homeserverUrl: 'http://x', accessToken: ' ' })).toThrow(/token/)
    expect(() => new MatrixAdapter({ homeserverUrl: ' ', accessToken: 'x' })).toThrow(/homeserver/)
  })
})
