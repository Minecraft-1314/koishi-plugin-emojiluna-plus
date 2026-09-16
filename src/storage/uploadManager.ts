import { Context } from 'koishi'
import { Config } from '../config'
import { DebugLogger } from '../debug'
import { AITaskDetail } from '../types'
import fs from 'fs/promises'
import path from 'path'
import { randomUUID } from 'crypto'
import { getImageType, hashBuffer } from '../utils'
import { detectImageFormat } from '../image'

const TEMP_DIR_NAME = '.temp'
const MAX_CACHE_SIZE = 1000
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const AI_TICK_INTERVAL_MS = 1000

interface AIAnalysisResult {
    name: string
    category: string
    tags: string[]
    description?: string
    newCategory?: string
}

interface CachedAIResult {
    hash: string
    result: AIAnalysisResult
    timestamp: number
}

export interface AITask {
    id: string
    emojiId: string
    imagePath: string
    imageHash: string
    attempts: number
    nextRetryAt?: number
}

export interface AITaskProcessor {
    analyzeEmoji(imageBase64: string): Promise<AIAnalysisResult | null>
    updateEmojiInfo(
        id: string,
        updates: Partial<{
            name: string
            category: string
            tags: string[]
            description: string
        }>
    ): Promise<boolean>
    getEmojiById(id: string): Promise<{
        id: string
        name: string
        category: string
        tags: string[]
        path: string
    } | null>
}

export class UploadManager {
    private ctx: Context
    private config: Config
    private debug: DebugLogger
    private emojiHashes: Set<string> = new Set()
    private emojiHashMap: Map<string, string> = new Map()
    private emojiIdHashMap: Map<string, string> = new Map()
    private aiResultCache: Map<string, CachedAIResult> = new Map()

    private _aiPaused = false
    private _aiTaskQueue: AITask[] = []
    private _processingSet: Set<string> = new Set()
    private _localActiveCount = 0
    private _aiTasksMap: Map<string, AITaskDetail> = new Map()
    private _isDisposed = false
    private _taskProcessor: AITaskProcessor | null = null
    private _aiLoopStarted = false
    private _lastDispatchAt = 0

    constructor(ctx: Context, config: Config, debug: DebugLogger) {
        this.ctx = ctx
        this.config = config
        this.debug = debug

        ctx.on('dispose', () => {
            this._isDisposed = true
        })
    }

    setTaskProcessor(processor: AITaskProcessor): void {
        this._taskProcessor = processor
    }

    async loadExistingHashes(): Promise<void> {
        try {
            const emojis = await this.ctx.database.get(
                'emojiluna_emojis',
                {},
                {
                    limit: 10000,
                    fields: ['id', 'image_hash']
                }
            )
            if (emojis && emojis.length > 0) {
                for (const emoji of emojis) {
                    if (emoji.image_hash) {
                        this.emojiHashes.add(emoji.image_hash)
                        this.emojiHashMap.set(emoji.image_hash, emoji.id)
                    }
                }
            }
            this.ctx.logger.info(
                `UploadManager: Loaded ${this.emojiHashes.size} existing emoji hashes`
            )
        } catch (err) {
            this.ctx.logger.warn(
                `UploadManager: Failed to load existing hashes: ${err?.message || err}`
            )
        }
    }

    async validateNewEmoji(
        imageData: Buffer,
        imageHash: string
    ): Promise<string | null> {
        if (this.emojiHashes.has(imageHash)) {
            const existingId = this.emojiHashMap.get(imageHash)
            return `Emoji with this content already exists (ID: ${existingId})`
        }

        try {
            const existing = await this.ctx.database.get('emojiluna_emojis', {
                image_hash: imageHash
            })
            if (existing && existing.length > 0) {
                this.emojiHashes.add(imageHash)
                this.emojiHashMap.set(imageHash, existing[0].id)
                return `Emoji with this content already exists (ID: ${existing[0].id})`
            }
        } catch (err) {
            this.ctx.logger.warn(
                `UploadManager: Database validation failed: ${err?.message || err}`
            )
        }

        if (detectImageFormat(imageData) === 'unknown') {
            return '无法识别的图片格式（仅支持 png / jpg / gif / webp / bmp）'
        }

        const maxBytes = this.maxFileSizeBytes
        if (imageData.length > maxBytes) {
            return `图片过大 ${(imageData.length / 1024 / 1024).toFixed(2)}MB，上限 ${(maxBytes / 1024 / 1024).toFixed(2)}MB`
        }

        return null
    }

    private get maxFileSizeBytes(): number {
        const mb = this.config.maxFileSize || this.config.maxEmojiSize
        return mb * 1024 * 1024
    }

    hasHash(hash: string): boolean {
        return this.emojiHashes.has(hash)
    }

    registerEmoji(id: string, imageHash: string): void {
        this.emojiHashes.add(imageHash)
        this.emojiHashMap.set(imageHash, id)
        this.emojiIdHashMap.set(id, imageHash)
    }

    forgetEmoji(id: string, imageHash?: string): void {
        const hash = imageHash ?? this.emojiIdHashMap.get(id)
        this.emojiIdHashMap.delete(id)
        if (!hash) return
        this.emojiHashes.delete(hash)
        this.emojiHashMap.delete(hash)
    }

    getEmojiIdByHash(hash: string): string | undefined {
        return this.emojiHashMap.get(hash)
    }

    async prepareUploadFile(
        imageData: Buffer
    ): Promise<{ path: string; id: string; extension: string }> {
        const id = randomUUID()
        const extension = getImageType(imageData, true)
        const tempDir = path.join(this.ctx.baseDir, TEMP_DIR_NAME)

        try {
            await fs.mkdir(tempDir, { recursive: true })
        } catch (error) {
            this.ctx.logger.debug(
                `prepareUploadFile mkdir: ${(error as Error).message}`,
            )
        }

        const tempPath = path.join(tempDir, `${id}-upload-temp`)
        await fs.writeFile(tempPath, imageData)

        return { path: tempPath, id, extension }
    }

    async finalizeFile(sourcePath: string, destPath: string): Promise<void> {
        try {
            await fs.rename(sourcePath, destPath)
        } catch (error) {
            if (error.code === 'EXDEV') {
                await fs.copyFile(sourcePath, destPath)
                try {
                    await fs.unlink(sourcePath)
                } catch (_) {}
            } else {
                throw error
            }
        }
    }

    async cleanupTempFile(tempPath?: string | null): Promise<void> {
        if (!tempPath) return
        try {
            await fs.unlink(tempPath)
        } catch (error) {
            this.ctx.logger.debug(
                `cleanupTempFile ${tempPath}: ${(error as Error).message}`,
            )
        }
    }

    async validateBatch(
        emojis: { buffer: Buffer; hash: string }[]
    ): Promise<{ valid: boolean; error?: string }[]> {
        const results = []
        for (const emoji of emojis) {
            const error = await this.validateNewEmoji(emoji.buffer, emoji.hash)
            results.push({ valid: !error, error })
        }
        return results
    }

    cacheAIResult(hash: string, result: AIAnalysisResult): void {
        if (this.aiResultCache.size >= MAX_CACHE_SIZE) {
            const oldestKey = Array.from(this.aiResultCache.entries()).sort(
                (a, b) => a[1].timestamp - b[1].timestamp
            )[0][0]
            this.aiResultCache.delete(oldestKey)
        }

        this.aiResultCache.set(hash, {
            hash,
            result,
            timestamp: Date.now()
        })
    }

    getCachedAIResult(hash: string): AIAnalysisResult | null {
        const cached = this.aiResultCache.get(hash)
        if (!cached) return null

        if (Date.now() - cached.timestamp > CACHE_TTL_MS) {
            this.aiResultCache.delete(hash)
            return null
        }

        return cached.result
    }

    clearCache(): void {
        this.emojiHashes.clear()
        this.emojiHashMap.clear()
        this.aiResultCache.clear()
    }

    getCacheStats(): { hashCount: number; aiResultCacheCount: number } {
        return {
            hashCount: this.emojiHashes.size,
            aiResultCacheCount: this.aiResultCache.size
        }
    }

    queueAIAnalysis(
        emojiId: string,
        imagePath: string,
        imageHash: string
    ): void {
        const id = randomUUID()
        this._aiTaskQueue.push({
            id,
            emojiId,
            imagePath,
            imageHash,
            attempts: 0
        })

        this._aiTasksMap.set(emojiId, {
            id,
            emojiId,
            status: 'pending',
            createdAt: Date.now()
        })
        this.debug.log('ai', `排队分析 ${emojiId} (task ${id.slice(0, 8)})`, {
            hash: imageHash.slice(0, 8),
            queued: this._aiTaskQueue.length,
        })
    }

    getAITaskStats(): {
        pending: number
        processing: number
        succeeded: number
        failed: number
        paused: boolean
    } {
        let pending = 0,
            processing = 0,
            succeeded = 0,
            failed = 0
        for (const task of this._aiTasksMap.values()) {
            if (task.status === 'pending') pending++
            else if (task.status === 'processing') processing++
            else if (task.status === 'succeeded') succeeded++
            else if (task.status === 'failed') failed++
        }
        return {
            pending,
            processing,
            succeeded,
            failed,
            paused: this._aiPaused
        }
    }

    getFailedAIEmojiIds(): string[] {
        return Array.from(this._aiTasksMap.values())
            .filter((t) => t.status === 'failed')
            .map((t) => t.emojiId)
    }

    async getAiTasksAll(): Promise<AITaskDetail[]> {
        const result = Array.from(this._aiTasksMap.values())
        if (this._taskProcessor) {
            for (const item of result) {
                if (!item.name) {
                    const emoji = await this._taskProcessor.getEmojiById(
                        item.emojiId
                    )
                    if (emoji) {
                        item.name = emoji.name
                    }
                }
            }
        }
        return result.sort((a, b) => b.createdAt - a.createdAt)
    }

    deleteAiTask(emojiId: string): void {
        this._aiTaskQueue = this._aiTaskQueue.filter(
            (t) => t.emojiId !== emojiId
        )
        this._aiTasksMap.delete(emojiId)
    }

    async retryAiTask(emojiId: string): Promise<void> {
        await this.reanalyzeBatch([emojiId])
    }

    setAIPaused(paused: boolean): void {
        this._aiPaused = paused
        this.ctx.logger.info(`AI analysis ${paused ? 'paused' : 'resumed'}`)
    }

    async retryFailedTasks(): Promise<number> {
        if (!this._taskProcessor) return 0

        const failedIds = this.getFailedAIEmojiIds()
        if (failedIds.length === 0) return 0

        const count = await this.reanalyzeBatch(failedIds)
        return count
    }

    async reanalyzeBatch(ids: string[]): Promise<number> {
        if (!this._taskProcessor) return 0

        let count = 0
        for (const id of ids) {
            const emoji = await this._taskProcessor.getEmojiById(id)
            if (!emoji) continue

            if (this._processingSet.has(id)) continue
            if (this._aiTaskQueue.some((t) => t.emojiId === id)) continue

            const buffer = await fs.readFile(emoji.path)
            const hash = hashBuffer(buffer)

            const taskId = randomUUID()
            this._aiTaskQueue.push({
                id: taskId,
                emojiId: id,
                imagePath: emoji.path,
                imageHash: hash,
                attempts: 0
            })

            this._aiTasksMap.set(id, {
                id: taskId,
                emojiId: id,
                status: 'pending',
                name: emoji.name,
                createdAt: Date.now()
            })
            count++
        }
        return count
    }

    private async processAITask(task: AITask): Promise<void> {
        if (!task || !task.id || !this._taskProcessor) return
        if (this._processingSet.has(task.emojiId)) {
            this.ctx.logger.warn(
                `Task ${task.id} already processing locally, skip`
            )
            return
        }

        this._processingSet.add(task.emojiId)

        const detail = this._aiTasksMap.get(task.emojiId)
        if (detail) detail.status = 'processing'

        try {
            const buffer = await fs.readFile(task.imagePath)
            const base64 = buffer.toString('base64')

            const result = await this._taskProcessor.analyzeEmoji(base64)
            if (!result) throw new Error('AI Analysis returned null')

            if (task.emojiId) {
                const emoji = await this._taskProcessor.getEmojiById(
                    task.emojiId
                )
                if (emoji) {
                    const newTags = [
                        ...new Set([
                            ...(emoji.tags || []),
                            ...(result.tags || [])
                        ])
                    ]
                    await this._taskProcessor.updateEmojiInfo(task.emojiId, {
                        name: result.name || emoji.name,
                        category: result.category || emoji.category,
                        tags: newTags,
                        description: result.description,
                    })
                }
            }

            if (task.imageHash) {
                this.cacheAIResult(task.imageHash, result)
            }

            if (detail) {
                detail.status = 'succeeded'
                detail.error = undefined
            }
            this.debug.log('ai', `分析完成 ${task.emojiId}`, {
                name: result.name,
                category: result.category,
                tags: result.tags,
            })
        } catch (err) {
            const attempts = (task.attempts || 0) + 1
            if (attempts >= this.config.AIMaxAttempts) {
                if (detail) {
                    detail.status = 'failed'
                    detail.error = err?.message || String(err)
                }
                this.ctx.logger.warn(
                    `AI Task ${task.id} permanently failed after ${attempts} attempts: ${err?.message || err}`
                )
            } else {
                const backoff =
                    this.config.AIBackoffBase * Math.pow(2, attempts - 1)
                task.attempts = attempts
                task.nextRetryAt = Date.now() + backoff
                this._aiTaskQueue.push(task)
                if (detail) detail.status = 'pending'
            }
            this.ctx.logger.warn(
                `AI Task ${task.id} failed: ${err?.message || err}`
            )
        } finally {
            this._processingSet.delete(task.emojiId)
            this._localActiveCount = Math.max(0, this._localActiveCount - 1)
        }
    }

    startAITaskProcessor(): void {
        if (this._aiLoopStarted) return
        this._aiLoopStarted = true
        this.ctx.setInterval(() => this.aiTaskTick(), AI_TICK_INTERVAL_MS)
        this.ctx.logger.info('AI Task Processor loop started')
    }

    private aiTaskTick(): void {
        if (this._isDisposed || this._aiPaused) return

        const concurrency = this.config.aiConcurrency
        if (this._localActiveCount >= concurrency) return
        if (Date.now() - this._lastDispatchAt < this.config.AIBatchDelay) return

        const now = Date.now()
        const readyTasks: AITask[] = []
        const waitingTasks: AITask[] = []

        for (const task of this._aiTaskQueue) {
            if (task.nextRetryAt && task.nextRetryAt > now) {
                waitingTasks.push(task)
            } else {
                readyTasks.push(task)
            }
        }
        this._aiTaskQueue = waitingTasks
        if (!readyTasks.length) return

        this.debug.log('ai', `调度 ${readyTasks.length} 个分析任务`, {
            active: this._localActiveCount,
            concurrency,
        })

        for (const task of readyTasks) {
            if (this._localActiveCount >= concurrency) {
                this._aiTaskQueue.push(task)
                continue
            }
            this._localActiveCount += 1
            this._lastDispatchAt = Date.now()
            this.processAITask(task).catch((error) => {
                this.ctx.logger.error(
                    `Task ${task.id} unexpected error: ${(error as Error).message}`,
                )
            })
        }
    }
}
