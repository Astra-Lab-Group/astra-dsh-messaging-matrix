import {
  Allowlist,
  ConversationQueue,
  FileCursorStore,
  dispatchOnce,
  hostPort,
  type HostLike,
} from '@astra-lab-group/astra-dsh-messaging-core'
import { MatrixAdapter } from './matrix.js'

export interface ContextLike {
  readonly protocolHost: HostLike
  effect(register: () => () => void): void
  logger?: { error(...args: unknown[]): void }
}

export interface MatrixPluginConfig {
  readonly homeserverUrl: string
  readonly accessToken: string
  /** The bot's own user id, so its echoes are ignored. */
  readonly userId?: string
  readonly allowlist?: readonly string[]
  readonly cursorFile?: string
  readonly idleMs?: number
  readonly syncTimeoutMs?: number
}

export const inject = ['protocolHost']

/** Incremental sync with a per-conversation dedupe cursor. */
export async function runMatrixLoop(
  adapter: MatrixAdapter,
  options: {
    allowlist: Allowlist
    cursor: FileCursorStore
    queue: ConversationQueue
    host: Parameters<typeof hostPort>[0]
    idleMs?: number
    signal?: AbortSignal
    onError?: (error: unknown) => void
  },
): Promise<void> {
  const idleMs = options.idleMs ?? 0
  let since: string | undefined
  const stored = await options.cursor.get('__matrix_since__')
  if (stored !== undefined) adapter.rememberSince(String(stored))
  while (options.signal?.aborted !== true) {
    try {
      const report = await dispatchOnce({
        adapter,
        allowlist: options.allowlist,
        cursor: options.cursor,
        queue: options.queue,
        host: hostPort(options.host),
      })
      if (adapter.since !== undefined && adapter.since !== since) {
        since = adapter.since
        await options.cursor.set('__matrix_since__', since)
      }
      if (report.seen === 0 && idleMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, idleMs))
      }
    } catch (error) {
      options.onError?.(error)
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
}

export function apply(ctx: ContextLike, config: MatrixPluginConfig): void {
  const adapter = new MatrixAdapter({
    homeserverUrl: config.homeserverUrl,
    accessToken: config.accessToken,
    ...(config.userId === undefined ? {} : { userId: config.userId }),
    ...(config.syncTimeoutMs === undefined ? {} : { syncTimeoutMs: config.syncTimeoutMs }),
  })
  const cursor = new FileCursorStore(config.cursorFile ?? '.astra/matrix-cursor.json')
  const queue = new ConversationQueue()
  const controller = new AbortController()
  ctx.effect(() => () => controller.abort())
  void runMatrixLoop(adapter, {
    allowlist: new Allowlist(config.allowlist ?? []),
    cursor,
    queue,
    host: ctx.protocolHost,
    ...(config.idleMs === undefined ? {} : { idleMs: config.idleMs }),
    signal: controller.signal,
    onError: (error) => {
      const logger = ctx.logger
      if (logger !== undefined) logger.error('[matrix]', error)
      else console.error('[matrix]', error)
    },
  })
}

export default apply
