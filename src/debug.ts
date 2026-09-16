import { Context } from 'koishi'
import { Config } from './config'
import { DEBUG_SCOPES } from './types'

export type DebugScope = keyof typeof DEBUG_SCOPES

const RING_MAX = 200

export class DebugLogger {
    private records: string[] = []

    constructor(
        private ctx: Context,
        private config: Config,
    ) {}

    public get active(): boolean {
        return Boolean(this.config.debug)
    }

    public log(scope: DebugScope, message: string, extra?: unknown): void {
        if (!this.active) return
        if (
            this.config.debugOnly !== DEBUG_SCOPES.all &&
            this.config.debugOnly !== DEBUG_SCOPES[scope]
        ) {
            return
        }

        const suffix =
            extra === undefined
                ? ''
                : ` ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`
        const line = `[调试][${DEBUG_SCOPES[scope]}] ${message}${suffix}`
        this.ctx.logger.info(line)

        this.records.push(line)
        const limit = Math.min(this.config.logLimit, RING_MAX)
        while (this.records.length > limit) this.records.shift()
    }

    public recent(limit = 10): string[] {
        return this.records.slice(-Math.min(limit, this.config.logLimit))
    }

    public clear(): void {
        this.records = []
    }
}
