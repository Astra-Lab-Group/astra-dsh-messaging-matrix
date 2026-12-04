/**
 * The Matrix adapter.
 *
 * The Client-Server API is plain HTTP: `GET /sync` returns incremental room
 * events, `PUT /rooms/{id}/send/m.room.message/{txn}` delivers one message.
 * Nothing here keeps a session; the Protocol Host owns that.
 */

import type { InboundMessage, PlatformAdapter } from '@astra-lab-group/astra-dsh-messaging-core'

export interface MatrixOptions {
  /** Homeserver base URL, e.g. https://matrix.org */
  readonly homeserverUrl: string
  /** Access token for the bot account. Never logged. */
  readonly accessToken: string
  /** The bot's own user id, so its echoes are ignored. */
  readonly userId?: string
  /** Matrix has no practical per-message cap; this bounds one send call. */
  readonly messageLimit?: number
  /** Long-poll window for /sync, in milliseconds. */
  readonly syncTimeoutMs?: number
}

interface MatrixEvent {
  event_id?: string
  type?: string
  sender?: string
  origin_server_ts?: number
  content?: { msgtype?: string; body?: string }
}

interface SyncResponse {
  next_batch?: string
  rooms?: { join?: Record<string, { timeline?: { events?: MatrixEvent[] } }> }
}

export class MatrixAdapter implements PlatformAdapter {
  readonly protocol = 'matrix'
  readonly messageLimit: number
  readonly #base: string
  readonly #token: string
  readonly #userId: string | undefined
  readonly #timeout: number

  constructor(options: MatrixOptions) {
    if (options.accessToken.trim().length === 0) throw new Error('matrix: access token is empty')
    if (options.homeserverUrl.trim().length === 0) throw new Error('matrix: homeserver URL is empty')
    this.#base = options.homeserverUrl.replace(/\/$/, '')
    this.#token = options.accessToken
    this.#userId = options.userId
    this.messageLimit = options.messageLimit ?? 60_000
    this.#timeout = options.syncTimeoutMs ?? 0
  }

  async #request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${this.#base}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${this.#token}`,
        'content-type': 'application/json',
        ...(init?.headers ?? {}),
      },
    })
    if (!response.ok) {
      throw new Error(`matrix ${path}: ${response.status} ${await response.text()}`)
    }
    return (await response.json()) as T
  }

  /**
   * One `/sync` round. Matrix has no global update id, so the event's
   * `origin_server_ts` is the monotonic value the core dedupes on; two events
   * in the same millisecond in one room collapse, which is the documented
   * limitation of this adapter.
   */
  async pollAfter(since: string | undefined, signal?: AbortSignal): Promise<InboundMessage[]> {
    if (signal?.aborted === true) return []
    const params = new URLSearchParams({ timeout: String(this.#timeout) })
    if (since !== undefined) params.set('since', since)
    const sync = await this.#request<SyncResponse>(`/_matrix/client/v3/sync?${params.toString()}`)
    this.#since = sync.next_batch
    const messages: InboundMessage[] = []
    for (const [roomId, room] of Object.entries(sync.rooms?.join ?? {})) {
      for (const event of room.timeline?.events ?? []) {
        if (event.type !== 'm.room.message') continue
        if (event.content?.msgtype !== 'm.text') continue
        if (this.#userId !== undefined && event.sender === this.#userId) continue
        const ts = event.origin_server_ts
        if (ts === undefined) continue
        messages.push({
          conversation: roomId,
          updateId: ts,
          sender: event.sender ?? roomId,
          text: event.content.body ?? '',
        })
      }
    }
    return messages
  }

  async poll(signal?: AbortSignal): Promise<InboundMessage[]> {
    return this.pollAfter(this.#since, signal)
  }

  #since: string | undefined

  /** The sync token the caller persists; the core cursor covers message ids. */
  get since(): string | undefined {
    return this.#since
  }

  /** Resume from a persisted sync token after a restart. */
  rememberSince(token: string | undefined): void {
    this.#since = token
  }

  async send(roomId: string, text: string): Promise<void> {
    const txnId = `ah-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    await this.#request(
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${txnId}`,
      { method: 'PUT', body: JSON.stringify({ msgtype: 'm.text', body: text }) },
    )
  }
}
