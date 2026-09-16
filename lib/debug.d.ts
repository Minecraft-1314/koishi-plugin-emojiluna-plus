import { Context } from 'koishi';
import { Config } from './config';
import { DEBUG_SCOPES } from './types';
export type DebugScope = keyof typeof DEBUG_SCOPES;
export declare class DebugLogger {
    private ctx;
    private config;
    private records;
    constructor(ctx: Context, config: Config);
    get active(): boolean;
    log(scope: DebugScope, message: string, extra?: unknown): void;
    recent(limit?: number): string[];
    clear(): void;
}
