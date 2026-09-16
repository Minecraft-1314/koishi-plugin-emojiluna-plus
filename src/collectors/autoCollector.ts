import { Context, h, Session } from 'koishi'
import { Config } from '../config'
import {
    AI_FILTER_FALLBACKS,
    COLLECT_MODES,
    DEFAULT_COLLECT_LIMITS,
    GROUP_SCOPES,
    CollectMode,
} from '../types'
import { DebugLogger } from '../debug'
import type { EmojiLunaService } from '../services/emojiluna'
import {
    extractFrameRgba,
    getImageMetadata,
    resizeFrameToGrayscale,
    sampleFrameIndices,
} from '../image'
import { getImageRefs, hashBuffer, readImageBuffer, withTimeout } from '../utils'

export interface CollectTrace {
    gate: string
    ok: boolean
    detail: string
}

export interface CollectStats {
    enabled: boolean
    configured: boolean
    mode: CollectMode
    seen: number
    collected: number
    rejected: Record<string, number>
    queue: number
    active: number
    signatures: number
    preloaded: boolean
    recent: string[]
}

interface FrameSignature {
    averageHash: string
    differenceHash: string
    mean: number
    stdev: number
}

interface ImageSignature {
    frames: FrameSignature[]
    width: number
    height: number
}

interface Job {
    session: Session
    element: h
    chatKey: string
    isDirect: boolean
    trace?: CollectTrace[]
    dryRun?: boolean
}

interface WindowCounter {
    hourStart: number
    hourCount: number
    dayStart: number
    dayCount: number
}

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const DEFAULT_HOUR_LIMIT = DEFAULT_COLLECT_LIMITS.hour
const DEFAULT_DAY_LIMIT = DEFAULT_COLLECT_LIMITS.day
const PENDING_REF_TTL_MS = 60_000
const REJECTED_HASH_TTL_MS = 6 * HOUR_MS
const AI_VERDICT_TTL_MS = 24 * HOUR_MS
const SIGNATURE_SAMPLE_FRAMES = 3
const AVERAGE_HASH_GRID = { width: 8, height: 8 }
const DIFFERENCE_HASH_GRID = { width: 9, height: 8 }
const MAX_SIGNATURE_CACHE = 2000
const FRAME_WEIGHT = 0.7
const ASPECT_WEIGHT = 0.2
const SIZE_WEIGHT = 0.1
const TONE_PENALTY_SCALE = 0.6
const CONTRAST_PENALTY_SCALE = 0.2
const APPEARANCE_PENALTY_CAP = 0.15
const RECENT_LOG_SIZE = 8
const PROBE_IMAGE_LIMIT = 3
const MAX_NAME_LENGTH = 48
const SIGNATURE_READY_BUDGET_MS = 15_000
const PRELOAD_PAGE_SIZE = 200
const POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]

export class AutoCollector {
    private ctx: Context
    private config: Config
    private debug: DebugLogger
    private signatures = new Map<string, ImageSignature>()
    private frequency = new Map<string, number[]>()
    private counters = new Map<string, WindowCounter>()
    private globalDay = createCounter()
    private pendingRefs = new Map<string, number>()
    private inFlight = new Set<string>()
    private rejectedHashes = new Map<string, number>()
    private aiVerdicts = new Map<string, CollectTrace & { at: number }>()
    private queue: Job[] = []
    private commitTail: Promise<unknown> = Promise.resolve()
    private active = 0
    private nameSeq = 0
    private manualEnabled: boolean | null = null
    private signaturesReady = false
    private stopped = false
    private metrics = {
        seen: 0,
        collected: 0,
        rejected: {} as Record<string, number>,
    }
    private recent: string[] = []

    constructor(ctx: Context, config: Config, debug: DebugLogger) {
        this.ctx = ctx
        this.config = config
        this.debug = debug
        ctx.setInterval(() => this.pruneCaches(), 5 * 60_000)
        void this.preloadSignatures()
    }

    private get luna(): EmojiLunaService {
        return this.ctx.emojiluna
    }

    public get isEnabled(): boolean {
        return !this.stopped && (this.manualEnabled ?? this.config.autoCollect)
    }

    public start(): void {
        this.ctx.on('message', (session: Session) => this.observe(session))
        this.ctx.logger.info(
            this.config.autoCollect
                ? 'Auto collector started'
                : 'Auto collector idle: 自动获取未启用，可用 emojiluna.auto.toggle on 临时开启',
        )
    }

    public observe(session: Session): number {
        if (!this.isEnabled) return 0

        const images = h.select(session.elements ?? [], 'img')
        if (images.length === 0) return 0

        const isDirect = Boolean(session.isDirect)
        const chatKey = this.chatKey(session, isDirect)
        this.metrics.seen += images.length

        const scope = this.evaluateScope(isDirect, session)
        if (!scope.ok) {
            this.reject('生效范围', scope.detail, chatKey)
            return 0
        }

        let queued = 0
        for (const element of images) {
            if (this.queue.length >= this.config.autoCollectQueueSize) {
                this.reject('队列', `队列已满 ${this.config.autoCollectQueueSize}`, chatKey)
                break
            }
            const limit = this.evaluateLimit(chatKey)
            if (!limit.ok) {
                this.reject('限流', limit.detail, chatKey)
                break
            }
            this.queue.push({ session, element, chatKey, isDirect })
            queued += 1
        }

        if (queued) this.pump()
        return queued
    }

    public async probe(
        session: Session,
        dryRun = true,
        elements?: h[]
    ): Promise<CollectTrace[]> {
        const isDirect = Boolean(session.isDirect)
        const chatKey = this.chatKey(session, isDirect)
        const images = h.select(elements ?? session.elements ?? [], 'img')

        if (images.length === 0) {
            return [{ gate: '取图', ok: false, detail: '消息中没有图片元素' }]
        }

        const trace: CollectTrace[] = [
            this.evaluateScope(isDirect, session),
            this.evaluateLimit(chatKey),
            {
                gate: '服务',
                ok: this.luna.isInitialized,
                detail: this.luna.isInitialized
                    ? 'emojiluna 已就绪'
                    : 'emojiluna 尚未完成初始化，仍将尝试入库',
            },
        ]

        for (const element of images.slice(0, PROBE_IMAGE_LIMIT)) {
            await this.processJob({ session, element, chatKey, isDirect, trace, dryRun }, true)
        }
        return trace
    }

    public stats(): CollectStats {
        return {
            enabled: this.isEnabled,
            configured: this.config.autoCollect,
            mode: this.config.autoCollectMode,
            seen: this.metrics.seen,
            collected: this.metrics.collected,
            rejected: { ...this.metrics.rejected },
            queue: this.queue.length,
            active: this.active,
            signatures: this.signatures.size,
            preloaded: this.signaturesReady,
            recent: [...this.recent],
        }
    }

    public setEnabled(enabled: boolean | null): void {
        this.manualEnabled = enabled
    }

    public resetCounters(): void {
        this.counters.clear()
        this.globalDay = createCounter()
        this.metrics = { seen: 0, collected: 0, rejected: {} }
        this.recent = []
        this.debug.clear()
    }

    public dispose(): void {
        this.stopped = true
        this.queue = []
    }

    private pump(): void {
        while (
            !this.stopped &&
            this.active < this.config.autoCollectQueue &&
            this.queue.length > 0
        ) {
            const job = this.queue.shift()!
            this.active += 1
            this.processJob(job, false)
                .catch((error) =>
                    this.ctx.logger.error(
                        `Auto collect job failed: ${(error as Error).message}`,
                    ),
                )
                .finally(() => {
                    this.active -= 1
                    this.pump()
                })
        }
    }

    private async processJob(job: Job, probe: boolean): Promise<void> {
        const { session, element, chatKey, isDirect, dryRun } = job

        const pass = (result: CollectTrace): boolean => {
            job.trace?.push(result)
            this.debug.log('collect', `${result.gate}: ${result.detail}`)
            if (result.ok) return true
            if (!probe) this.reject(result.gate, result.detail, chatKey)
            return probe
        }

        const ref = getImageRefs(element)[0]
        if (!ref) {
            return void pass({
                gate: '取图',
                ok: false,
                detail: '图片元素没有 url / src / file / path 属性',
            })
        }
        if (this.pendingRefs.has(ref)) {
            return void pass({
                gate: '取图',
                ok: false,
                detail: `同一来源正在处理: ${ref}`,
            })
        }
        this.pendingRefs.set(ref, Date.now())

        try {
            const image = await readImageBuffer(this.ctx, element, {
                timeout: this.config.fetchTimeout,
                allowLocalPaths: this.config.allowLocalPaths,
                localPathRoots: this.config.localPathRoots,
            })
            if (image.kind !== 'ok') {
                return void pass({
                    gate: image.failure === 'unsupported-format' ? '格式' : '取图',
                    ok: false,
                    detail: image.detail,
                })
            }

            const size = this.evaluateSize(image.buffer.length)
            if (!pass(size)) return

            const hash = hashBuffer(image.buffer)
            if (!pass(this.evaluateKnownHash(hash))) return

            this.inFlight.add(hash)
            try {
                if (!pass(this.evaluateFrequency(hash, chatKey))) return

                const signature = await this.buildSignature(image.buffer)
                if (signature) {
                    if (!pass(this.evaluateResolution(signature))) return
                    if (!pass(this.evaluateSimilarity(signature))) return
                }

                if (!pass(await this.evaluateAiFilter(hash, image.buffer))) return
                if (!pass(this.evaluateLibrary())) return

                if (dryRun) {
                    return void pass({
                        gate: '入库',
                        ok: true,
                        detail: `试运行：将保存为 "${this.buildName(session, isDirect)}"，未实际写入`,
                    })
                }

                const saved = await this.serialize(() =>
                    this.commit(image.buffer, signature, hash, session, isDirect),
                )
                if (!pass(saved)) return

                this.consumeQuota(chatKey)
                this.metrics.collected += 1
                this.record(`${saved.detail} @ ${chatKey}`)
            } finally {
                this.inFlight.delete(hash)
            }
        } finally {
            this.pendingRefs.delete(ref)
        }
    }

    private async commit(
        buffer: Buffer,
        signature: ImageSignature | null,
        hash: string,
        session: Session,
        isDirect: boolean,
    ): Promise<CollectTrace> {
        if (this.luna.uploadManager.hasHash(hash)) {
            return { gate: '去重', ok: false, detail: '入库前已出现相同内容' }
        }
        if (signature) {
            const similar = this.findSimilar(signature)
            if (similar) {
                return {
                    gate: '相似',
                    ok: false,
                    detail: `入库前与 ${similar.hash.slice(0, 8)} 相似度 ${similar.score.toFixed(3)}`,
                }
            }
        }
        return this.save(buffer, signature, hash, session, isDirect)
    }

    private async save(
        buffer: Buffer,
        signature: ImageSignature | null,
        hash: string,
        session: Session,
        isDirect: boolean,
    ): Promise<CollectTrace> {
        const name = this.buildName(session, isDirect)
        const tags = this.buildTags(session, isDirect)
        try {
            const emoji = await this.luna.addEmoji(
                { name, category: this.config.autoCollectCategory, tags },
                buffer,
            )
            if (signature) this.rememberSignature(hash, signature)
            return {
                gate: '入库',
                ok: true,
                detail: `已收集 "${emoji.name}" (${emoji.id})，${
                    this.config.autoAnalyze ? '已排入 AI 分析队列' : '未启用 AI 分析'
                }`,
            }
        } catch (error) {
            const message = (error as Error).message ?? String(error)
            if (/already exists|已存在/i.test(message)) {
                this.rejectedHashes.set(hash, Date.now())
            }
            return { gate: '入库', ok: false, detail: message }
        }
    }

    private evaluateScope(isDirect: boolean, session: Session): CollectTrace {
        if (isDirect) {
            return {
                gate: '生效范围',
                ok: this.config.collectDirect,
                detail: this.config.collectDirect
                    ? '私聊已启用'
                    : '私聊自动获取未启用',
            }
        }

        if (!this.config.collectGroup) {
            return {
                gate: '生效范围',
                ok: false,
                detail: '群聊自动获取未启用',
            }
        }

        const guildId = String(session.guildId ?? session.channelId ?? '')
        const whitelist = this.config.whitelistGroups.map(String)
        const blacklist = this.config.blacklistGroups.map(String)
        const listed = (list: string[]) =>
            list.includes(guildId) || list.includes(String(session.channelId))

        if (this.config.groupScope === GROUP_SCOPES.whitelist) {
            return {
                gate: '生效范围',
                ok: listed(whitelist),
                detail: listed(whitelist)
                    ? `白名单群 ${guildId}`
                    : `群 ${guildId} 不在白名单内`,
            }
        }
        if (this.config.groupScope === GROUP_SCOPES.blacklist) {
            return {
                gate: '生效范围',
                ok: !listed(blacklist),
                detail: listed(blacklist)
                    ? `群 ${guildId} 在黑名单内`
                    : `群 ${guildId} 未被排除`,
            }
        }
        return { gate: '生效范围', ok: true, detail: `所有群（含 ${guildId}）` }
    }

    private evaluateSize(bytes: number): CollectTrace {
        const sizeKB = bytes / 1024
        const sizeMB = sizeKB / 1024
        if (sizeKB < this.config.minEmojiSize) {
            return {
                gate: '大小',
                ok: false,
                detail: `过小 ${sizeKB.toFixed(1)}KB < ${this.config.minEmojiSize}KB`,
            }
        }
        if (sizeMB > this.config.maxEmojiSize) {
            return {
                gate: '大小',
                ok: false,
                detail: `过大 ${sizeMB.toFixed(2)}MB > ${this.config.maxEmojiSize}MB`,
            }
        }
        return {
            gate: '大小',
            ok: true,
            detail: sizeKB > 1024 ? `${sizeMB.toFixed(2)}MB` : `${sizeKB.toFixed(1)}KB`,
        }
    }

    private evaluateResolution(signature: ImageSignature): CollectTrace {
        const min = this.config.minEdgePixels
        const edge = Math.min(signature.width, signature.height)
        if (min > 0 && edge < min) {
            return {
                gate: '分辨率',
                ok: false,
                detail: `${signature.width}x${signature.height} 短边 ${edge} < ${min}`,
            }
        }
        return {
            gate: '分辨率',
            ok: true,
            detail: `${signature.width}x${signature.height}`,
        }
    }

    private evaluateKnownHash(hash: string): CollectTrace {
        if (this.inFlight.has(hash)) {
            return { gate: '去重', ok: false, detail: '同一张图片正在处理中' }
        }
        if (this.luna.uploadManager.hasHash(hash)) {
            return { gate: '去重', ok: false, detail: '库中已存在相同内容的表情' }
        }
        const rejectedAt = this.rejectedHashes.get(hash)
        if (rejectedAt && Date.now() - rejectedAt < REJECTED_HASH_TTL_MS) {
            return { gate: '去重', ok: false, detail: '此前已判定为重复，暂不再试' }
        }
        return { gate: '去重', ok: true, detail: `内容哈希 ${hash.slice(0, 8)}` }
    }

    private findSimilar(
        signature: ImageSignature,
    ): { hash: string; score: number } | null {
        let best: { hash: string; score: number } | null = null
        for (const [hash, cached] of this.signatures) {
            const score = similarityScore(signature, cached)
            if (score >= this.config.similarityThreshold && (!best || score > best.score)) {
                best = { hash, score }
            }
        }
        return best
    }

    private evaluateSimilarity(signature: ImageSignature): CollectTrace {
        const best = this.findSimilar(signature)
        if (!best) {
            return {
                gate: '相似',
                ok: true,
                detail: `与近 ${this.signatures.size} 张特征均不相似`,
            }
        }
        return {
            gate: '相似',
            ok: false,
            detail: `与表情 ${best.hash.slice(0, 8)} 相似度 ${best.score.toFixed(3)}，阈值 ${this.config.similarityThreshold}`,
        }
    }

    private serialize<T>(task: () => Promise<T>): Promise<T> {
        const run = this.commitTail.then(task, task)
        this.commitTail = run.then(
            () => undefined,
            () => undefined,
        )
        return run
    }

    private evaluateFrequency(hash: string, chatKey: string): CollectTrace {
        const windowMs = this.config.frequencyWindow * 60_000
        const key = `${hash}|${chatKey}`
        const now = Date.now()
        const stamps = (this.frequency.get(key) ?? []).filter(
            (stamp) => now - stamp <= windowMs,
        )
        stamps.push(now)
        this.frequency.set(key, stamps)

        const reached = stamps.length >= this.config.emojiFrequencyThreshold
        if (this.config.autoCollectMode !== COLLECT_MODES.frequency) {
            return {
                gate: '频次',
                ok: true,
                detail: `窗口内第 ${stamps.length} 次（即时模式不要求频次）`,
            }
        }
        return {
            gate: '频次',
            ok: reached,
            detail: `窗口内第 ${stamps.length}/${this.config.emojiFrequencyThreshold} 次`,
        }
    }

    private evaluateLimit(chatKey: string): CollectTrace {
        const counter = this.windowCounter(chatKey)
        const quota = this.config.groupAutoCollectLimit?.[chatKey.split(':')[1]]
        const hourLimit = quota?.hourLimit ?? DEFAULT_HOUR_LIMIT
        const dayLimit = quota?.dayLimit ?? DEFAULT_DAY_LIMIT

        if (hourLimit > 0 && counter.hourCount >= hourLimit) {
            return {
                gate: '限流',
                ok: false,
                detail: `本会话本小时已收集 ${counter.hourCount}/${hourLimit}`,
            }
        }
        if (dayLimit > 0 && counter.dayCount >= dayLimit) {
            return {
                gate: '限流',
                ok: false,
                detail: `本会话今日已收集 ${counter.dayCount}/${dayLimit}`,
            }
        }
        if (
            this.config.globalDayLimit > 0 &&
            this.globalDay.dayCount >= this.config.globalDayLimit
        ) {
            return {
                gate: '限流',
                ok: false,
                detail: `全局今日已收集 ${this.globalDay.dayCount}/${this.config.globalDayLimit}`,
            }
        }
        return {
            gate: '限流',
            ok: true,
            detail: `本会话 ${counter.hourCount}/${hourLimit} 每小时、${counter.dayCount}/${dayLimit} 每日`,
        }
    }

    private evaluateLibrary(): CollectTrace {
        const limit = this.config.maxEmojiCount
        const count = this.luna.getEmojiCount()
        if (limit > 0 && count >= limit) {
            return { gate: '库存', ok: false, detail: `库内 ${count}/${limit} 已达上限` }
        }
        return { gate: '库存', ok: true, detail: `库内 ${count} 张` }
    }

    private async evaluateAiFilter(hash: string, buffer: Buffer): Promise<CollectTrace> {
        if (!this.config.enableImageTypeFilter) {
            return { gate: 'AI过滤', ok: true, detail: '未启用图片类型过滤' }
        }

        const cached = this.aiVerdicts.get(hash)
        if (cached && Date.now() - cached.at < AI_VERDICT_TTL_MS) {
            const { gate, ok, detail } = cached
            return { gate, ok, detail: `复用上次判定：${detail}` }
        }

        const fallbackOk = this.config.aiFilterFallback === AI_FILTER_FALLBACKS.accept
        let verdict: CollectTrace = {
            gate: 'AI过滤',
            ok: fallbackOk,
            detail: fallbackOk
                ? 'AI 未返回判定，按兜底策略接受'
                : 'AI 未返回判定，按兜底策略拒绝',
        }

        try {
            const result = await withTimeout(
                this.luna.filterImageByType(buffer.toString('base64')),
                this.config.aiFilterTimeout,
                'AI 图片类型过滤',
            )
            if (result) {
                verdict = {
                    gate: 'AI过滤',
                    ok: result.isAcceptable,
                    detail: `类型 ${result.imageType}，置信度 ${result.confidence ?? 0}，${result.reason ?? ''}`.trim(),
                }
            }
        } catch (error) {
            verdict = {
                gate: 'AI过滤',
                ok: fallbackOk,
                detail: `AI 过滤失败（${(error as Error).message}），按兜底策略${fallbackOk ? '接受' : '拒绝'}`,
            }
        }

        this.aiVerdicts.set(hash, { ...verdict, at: Date.now() })
        return verdict
    }

    private async buildSignature(buffer: Buffer): Promise<ImageSignature | null> {
        try {
            const metadata = await getImageMetadata(buffer)
            const indices = sampleFrameIndices(
                metadata.frameCount,
                SIGNATURE_SAMPLE_FRAMES,
            )
            const frames: FrameSignature[] = []

            for (const index of indices) {
                const frame = await extractFrameRgba(buffer, metadata, index)
                const averagePixels = await resizeFrameToGrayscale(
                    frame,
                    AVERAGE_HASH_GRID.width,
                    AVERAGE_HASH_GRID.height,
                )
                const differencePixels = await resizeFrameToGrayscale(
                    frame,
                    DIFFERENCE_HASH_GRID.width,
                    DIFFERENCE_HASH_GRID.height,
                )
                frames.push({
                    averageHash: averageHash(averagePixels),
                    differenceHash: differenceHash(differencePixels),
                    ...describeTone(averagePixels),
                })
            }

            if (!frames.length || !metadata.width || !metadata.height) return null
            return { frames, width: metadata.width, height: metadata.height }
        } catch (error) {
            this.debug.log(
                'collect',
                `感知特征提取失败，跳过相似判定: ${(error as Error).message}`,
            )
            return null
        }
    }

    private async preloadSignatures(): Promise<void> {
        const startedAt = Date.now()
        try {
            await withTimeout(
                this.luna.ready,
                SIGNATURE_READY_BUDGET_MS,
                'emojiluna 初始化',
            )
        } catch (error) {
            this.ctx.logger.warn(
                `EmojiLuna is not ready for auto collect preload: ${(error as Error).message}`,
            )
        }

        try {
            let offset = 0
            while (!this.stopped) {
                const page = await this.luna.getEmojiPage({
                    limit: PRELOAD_PAGE_SIZE,
                    offset,
                })
                const items = page?.items ?? []
                if (!items.length) break

                for (const emoji of items) {
                    const buffer = await this.luna.readEmojiBuffer(emoji)
                    if (!buffer) continue
                    const signature = await this.buildSignature(buffer)
                    if (signature) this.rememberSignature(hashBuffer(buffer), signature)
                }

                offset += items.length
                if (items.length < PRELOAD_PAGE_SIZE) break
                await new Promise((resolve) => setImmediate(resolve))
            }
        } catch (error) {
            this.ctx.logger.warn(
                `Failed to preload emoji signatures: ${(error as Error).message}`,
            )
        }

        this.signaturesReady = true
        this.debug.log(
            'collect',
            `预热感知特征完成：${this.signatures.size} 条，用时 ${Date.now() - startedAt}ms`,
        )
    }

    private rememberSignature(hash: string, signature: ImageSignature): void {
        if (this.signatures.has(hash)) this.signatures.delete(hash)
        this.signatures.set(hash, signature)
        while (this.signatures.size > MAX_SIGNATURE_CACHE) {
            const oldest = this.signatures.keys().next().value as string
            this.signatures.delete(oldest)
        }
    }

    private windowCounter(chatKey: string): WindowCounter {
        const now = Date.now()
        const counter = this.counters.get(chatKey) ?? createCounter(now)
        this.counters.set(chatKey, counter)

        if (now - counter.hourStart >= HOUR_MS) {
            counter.hourStart = now
            counter.hourCount = 0
        }
        if (now - counter.dayStart >= DAY_MS) {
            counter.dayStart = now
            counter.dayCount = 0
        }
        return counter
    }

    private consumeQuota(chatKey: string): void {
        const counter = this.windowCounter(chatKey)
        counter.hourCount += 1
        counter.dayCount += 1

        const now = Date.now()
        if (now - this.globalDay.dayStart >= DAY_MS) {
            this.globalDay = createCounter(now)
        }
        this.globalDay.dayCount += 1
    }

    private pruneCaches(): void {
        const now = Date.now()
        const windowMs = this.config.frequencyWindow * 60_000
        pruneExpired(this.pendingRefs, now, PENDING_REF_TTL_MS)
        pruneExpired(this.rejectedHashes, now, REJECTED_HASH_TTL_MS)
        pruneByTimestamp(this.aiVerdicts, now, AI_VERDICT_TTL_MS)

        for (const [key, stamps] of this.frequency) {
            const kept = stamps.filter((stamp) => now - stamp <= windowMs)
            if (kept.length) this.frequency.set(key, kept)
            else this.frequency.delete(key)
        }
        for (const [key, counter] of this.counters) {
            if (
                !counter.hourCount &&
                !counter.dayCount &&
                now - counter.dayStart >= DAY_MS
            ) {
                this.counters.delete(key)
            }
        }
    }

    private chatKey(session: Session, isDirect: boolean): string {
        return isDirect
            ? `direct:${session.userId ?? session.channelId}`
            : `group:${session.guildId ?? session.channelId}`
    }

    private buildName(session: Session, isDirect: boolean): string {
        const now = new Date()
        const pad = (value: number) => String(value).padStart(2, '0')
        const tokens: Record<string, string> = {
            date: `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`,
            time: `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`,
            sender: String(session.username || session.userId || 'unknown'),
            chat: isDirect
                ? 'direct'
                : String(session.guildId ?? session.channelId ?? ''),
            index: String(++this.nameSeq % 100_000),
        }
        return this.config.autoCollectNameTemplate
            .replace(/\{(\w+)\}/g, (_, key: string) => tokens[key] ?? `{${key}}`)
            .slice(0, MAX_NAME_LENGTH)
    }

    private buildTags(session: Session, isDirect: boolean): string[] {
        const scope = isDirect
            ? '私聊'
            : `群:${session.guildId ?? session.channelId ?? 'unknown'}`
        return [...new Set(['自动获取', scope])]
            .map((tag) => tag.trim())
            .filter(Boolean)
    }

    private reject(gate: string, detail: string, chatKey: string): void {
        this.metrics.rejected[gate] = (this.metrics.rejected[gate] ?? 0) + 1
        this.record(`拦截 ${gate} @ ${chatKey}: ${detail}`)
    }

    private record(text: string): void {
        this.recent.push(text)
        while (this.recent.length > RECENT_LOG_SIZE) this.recent.shift()
    }
}

function createCounter(now = Date.now()): WindowCounter {
    return { hourStart: now, hourCount: 0, dayStart: now, dayCount: 0 }
}

function pruneExpired(map: Map<string, number>, now: number, ttl: number): void {
    for (const [key, at] of map) {
        if (now - at > ttl) map.delete(key)
    }
}

function pruneByTimestamp(
    map: Map<string, { at: number }>,
    now: number,
    ttl: number,
): void {
    for (const [key, value] of map) {
        if (now - value.at > ttl) map.delete(key)
    }
}

function toHex(bits: string): string {
    let hex = ''
    for (let i = 0; i < bits.length; i += 4) {
        hex += parseInt(bits.slice(i, i + 4), 2).toString(16)
    }
    return hex
}

function averageHash(pixels: Uint8Array): string {
    const total = pixels.reduce((sum, value) => sum + value, 0)
    const mean = total / (pixels.length || 1)
    let bits = ''
    for (const value of pixels) bits += value > mean ? '1' : '0'
    return toHex(bits)
}

function differenceHash(pixels: Uint8Array): string {
    const { width, height } = DIFFERENCE_HASH_GRID
    let bits = ''
    for (let y = 0; y < height; y++) {
        const row = y * width
        for (let x = 0; x < width - 1; x++) {
            bits += pixels[row + x] > pixels[row + x + 1] ? '1' : '0'
        }
    }
    return toHex(bits)
}

function describeTone(pixels: Uint8Array): { mean: number; stdev: number } {
    const total = pixels.length || 1
    const mean = pixels.reduce((sum, value) => sum + value, 0) / total
    const variance =
        pixels.reduce((sum, value) => sum + (value - mean) ** 2, 0) / total
    return { mean, stdev: Math.sqrt(variance) }
}

function hexHamming(left: string, right: string): number {
    const length = Math.min(left.length, right.length)
    let distance = 0
    for (let i = 0; i < length; i++) {
        const a = parseInt(left[i], 16)
        const b = parseInt(right[i], 16)
        if (Number.isNaN(a) || Number.isNaN(b)) {
            distance += 4
            continue
        }
        distance += POPCOUNT[(a ^ b) & 0xf]
    }
    return distance + Math.abs(left.length - right.length) * 4
}

function hashSimilarity(left: string, right: string): number {
    const bits = Math.max(left.length, right.length) * 4
    if (!bits) return 0
    return 1 - hexHamming(left, right) / bits
}

function frameSimilarity(left: FrameSignature, right: FrameSignature): number {
    const structure =
        0.5 * hashSimilarity(left.averageHash, right.averageHash) +
        0.5 * hashSimilarity(left.differenceHash, right.differenceHash)
    const penalty = Math.min(
        APPEARANCE_PENALTY_CAP,
        (Math.abs(left.mean - right.mean) / 255) * TONE_PENALTY_SCALE +
            (Math.abs(left.stdev - right.stdev) / 128) * CONTRAST_PENALTY_SCALE,
    )
    return Math.max(0, structure - penalty)
}

function framesSimilarity(
    frames: FrameSignature[],
    others: FrameSignature[],
): number {
    if (!frames.length || !others.length) return 0
    const best = frames.map((frame) =>
        Math.max(...others.map((other) => frameSimilarity(frame, other))),
    )
    return best.reduce((sum, score) => sum + score, 0) / best.length
}

function similarityScore(left: ImageSignature, right: ImageSignature): number {
    const aspectOf = (item: ImageSignature) =>
        item.height === 0 ? 0 : item.width / item.height
    const aspect = Math.max(0, 1 - Math.abs(aspectOf(left) - aspectOf(right)))
    const areaLeft = left.width * left.height
    const areaRight = right.width * right.height
    const size =
        areaLeft > 0 && areaRight > 0
            ? Math.min(areaLeft, areaRight) / Math.max(areaLeft, areaRight)
            : 0

    return (
        framesSimilarity(left.frames, right.frames) * FRAME_WEIGHT +
        aspect * ASPECT_WEIGHT +
        size * SIZE_WEIGHT
    )
}
