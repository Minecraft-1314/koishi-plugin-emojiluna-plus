"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DebugLogger = void 0;
const types_1 = require("./types");
const RING_MAX = 200;
class DebugLogger {
    ctx;
    config;
    records = [];
    constructor(ctx, config) {
        this.ctx = ctx;
        this.config = config;
    }
    get active() {
        return Boolean(this.config.debug);
    }
    log(scope, message, extra) {
        if (!this.active)
            return;
        if (this.config.debugOnly !== types_1.DEBUG_SCOPES.all &&
            this.config.debugOnly !== types_1.DEBUG_SCOPES[scope]) {
            return;
        }
        const suffix = extra === undefined
            ? ''
            : ` ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`;
        const line = `[调试][${types_1.DEBUG_SCOPES[scope]}] ${message}${suffix}`;
        this.ctx.logger.info(line);
        this.records.push(line);
        const limit = Math.min(this.config.logLimit, RING_MAX);
        while (this.records.length > limit)
            this.records.shift();
    }
    recent(limit = 10) {
        return this.records.slice(-Math.min(limit, this.config.logLimit));
    }
    clear() {
        this.records = [];
    }
}
exports.DebugLogger = DebugLogger;
