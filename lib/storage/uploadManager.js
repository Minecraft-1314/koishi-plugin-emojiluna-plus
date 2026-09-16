"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UploadManager = void 0;
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const crypto_1 = require("crypto");
const utils_1 = require("../utils");
const image_1 = require("../image");
const TEMP_DIR_NAME = '.temp';
const MAX_CACHE_SIZE = 1000;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AI_TICK_INTERVAL_MS = 1000;
class UploadManager {
    ctx;
    config;
    debug;
    emojiHashes = new Set();
    emojiHashMap = new Map();
    emojiIdHashMap = new Map();
    aiResultCache = new Map();
    _aiPaused = false;
    _aiTaskQueue = [];
    _processingSet = new Set();
    _localActiveCount = 0;
    _aiTasksMap = new Map();
    _isDisposed = false;
    _taskProcessor = null;
    _aiLoopStarted = false;
    _lastDispatchAt = 0;
    constructor(ctx, config, debug) {
        this.ctx = ctx;
        this.config = config;
        this.debug = debug;
        ctx.on('dispose', () => {
            this._isDisposed = true;
        });
    }
    setTaskProcessor(processor) {
        this._taskProcessor = processor;
    }
    async loadExistingHashes() {
        try {
            const emojis = await this.ctx.database.get('emojiluna_emojis', {}, {
                limit: 10000,
                fields: ['id', 'image_hash']
            });
            if (emojis && emojis.length > 0) {
                for (const emoji of emojis) {
                    if (emoji.image_hash) {
                        this.emojiHashes.add(emoji.image_hash);
                        this.emojiHashMap.set(emoji.image_hash, emoji.id);
                    }
                }
            }
            this.ctx.logger.info(`UploadManager: Loaded ${this.emojiHashes.size} existing emoji hashes`);
        }
        catch (err) {
            this.ctx.logger.warn(`UploadManager: Failed to load existing hashes: ${err?.message || err}`);
        }
    }
    async validateNewEmoji(imageData, imageHash) {
        if (this.emojiHashes.has(imageHash)) {
            const existingId = this.emojiHashMap.get(imageHash);
            return `Emoji with this content already exists (ID: ${existingId})`;
        }
        try {
            const existing = await this.ctx.database.get('emojiluna_emojis', {
                image_hash: imageHash
            });
            if (existing && existing.length > 0) {
                this.emojiHashes.add(imageHash);
                this.emojiHashMap.set(imageHash, existing[0].id);
                return `Emoji with this content already exists (ID: ${existing[0].id})`;
            }
        }
        catch (err) {
            this.ctx.logger.warn(`UploadManager: Database validation failed: ${err?.message || err}`);
        }
        if ((0, image_1.detectImageFormat)(imageData) === 'unknown') {
            return '无法识别的图片格式（仅支持 png / jpg / gif / webp / bmp）';
        }
        const maxBytes = this.maxFileSizeBytes;
        if (imageData.length > maxBytes) {
            return `图片过大 ${(imageData.length / 1024 / 1024).toFixed(2)}MB，上限 ${(maxBytes / 1024 / 1024).toFixed(2)}MB`;
        }
        return null;
    }
    get maxFileSizeBytes() {
        const mb = this.config.maxFileSize || this.config.maxEmojiSize;
        return mb * 1024 * 1024;
    }
    hasHash(hash) {
        return this.emojiHashes.has(hash);
    }
    registerEmoji(id, imageHash) {
        this.emojiHashes.add(imageHash);
        this.emojiHashMap.set(imageHash, id);
        this.emojiIdHashMap.set(id, imageHash);
    }
    forgetEmoji(id, imageHash) {
        const hash = imageHash ?? this.emojiIdHashMap.get(id);
        this.emojiIdHashMap.delete(id);
        if (!hash)
            return;
        this.emojiHashes.delete(hash);
        this.emojiHashMap.delete(hash);
    }
    getEmojiIdByHash(hash) {
        return this.emojiHashMap.get(hash);
    }
    async prepareUploadFile(imageData) {
        const id = (0, crypto_1.randomUUID)();
        const extension = (0, utils_1.getImageType)(imageData, true);
        const tempDir = path_1.default.join(this.ctx.baseDir, TEMP_DIR_NAME);
        try {
            await promises_1.default.mkdir(tempDir, { recursive: true });
        }
        catch (error) {
            this.ctx.logger.debug(`prepareUploadFile mkdir: ${error.message}`);
        }
        const tempPath = path_1.default.join(tempDir, `${id}-upload-temp`);
        await promises_1.default.writeFile(tempPath, imageData);
        return { path: tempPath, id, extension };
    }
    async finalizeFile(sourcePath, destPath) {
        try {
            await promises_1.default.rename(sourcePath, destPath);
        }
        catch (error) {
            if (error.code === 'EXDEV') {
                await promises_1.default.copyFile(sourcePath, destPath);
                try {
                    await promises_1.default.unlink(sourcePath);
                }
                catch (_) { }
            }
            else {
                throw error;
            }
        }
    }
    async cleanupTempFile(tempPath) {
        if (!tempPath)
            return;
        try {
            await promises_1.default.unlink(tempPath);
        }
        catch (error) {
            this.ctx.logger.debug(`cleanupTempFile ${tempPath}: ${error.message}`);
        }
    }
    async validateBatch(emojis) {
        const results = [];
        for (const emoji of emojis) {
            const error = await this.validateNewEmoji(emoji.buffer, emoji.hash);
            results.push({ valid: !error, error });
        }
        return results;
    }
    cacheAIResult(hash, result) {
        if (this.aiResultCache.size >= MAX_CACHE_SIZE) {
            const oldestKey = Array.from(this.aiResultCache.entries()).sort((a, b) => a[1].timestamp - b[1].timestamp)[0][0];
            this.aiResultCache.delete(oldestKey);
        }
        this.aiResultCache.set(hash, {
            hash,
            result,
            timestamp: Date.now()
        });
    }
    getCachedAIResult(hash) {
        const cached = this.aiResultCache.get(hash);
        if (!cached)
            return null;
        if (Date.now() - cached.timestamp > CACHE_TTL_MS) {
            this.aiResultCache.delete(hash);
            return null;
        }
        return cached.result;
    }
    clearCache() {
        this.emojiHashes.clear();
        this.emojiHashMap.clear();
        this.aiResultCache.clear();
    }
    getCacheStats() {
        return {
            hashCount: this.emojiHashes.size,
            aiResultCacheCount: this.aiResultCache.size
        };
    }
    queueAIAnalysis(emojiId, imagePath, imageHash) {
        const id = (0, crypto_1.randomUUID)();
        this._aiTaskQueue.push({
            id,
            emojiId,
            imagePath,
            imageHash,
            attempts: 0
        });
        this._aiTasksMap.set(emojiId, {
            id,
            emojiId,
            status: 'pending',
            createdAt: Date.now()
        });
        this.debug.log('ai', `排队分析 ${emojiId} (task ${id.slice(0, 8)})`, {
            hash: imageHash.slice(0, 8),
            queued: this._aiTaskQueue.length,
        });
    }
    getAITaskStats() {
        let pending = 0, processing = 0, succeeded = 0, failed = 0;
        for (const task of this._aiTasksMap.values()) {
            if (task.status === 'pending')
                pending++;
            else if (task.status === 'processing')
                processing++;
            else if (task.status === 'succeeded')
                succeeded++;
            else if (task.status === 'failed')
                failed++;
        }
        return {
            pending,
            processing,
            succeeded,
            failed,
            paused: this._aiPaused
        };
    }
    getFailedAIEmojiIds() {
        return Array.from(this._aiTasksMap.values())
            .filter((t) => t.status === 'failed')
            .map((t) => t.emojiId);
    }
    async getAiTasksAll() {
        const result = Array.from(this._aiTasksMap.values());
        if (this._taskProcessor) {
            for (const item of result) {
                if (!item.name) {
                    const emoji = await this._taskProcessor.getEmojiById(item.emojiId);
                    if (emoji) {
                        item.name = emoji.name;
                    }
                }
            }
        }
        return result.sort((a, b) => b.createdAt - a.createdAt);
    }
    deleteAiTask(emojiId) {
        this._aiTaskQueue = this._aiTaskQueue.filter((t) => t.emojiId !== emojiId);
        this._aiTasksMap.delete(emojiId);
    }
    async retryAiTask(emojiId) {
        await this.reanalyzeBatch([emojiId]);
    }
    setAIPaused(paused) {
        this._aiPaused = paused;
        this.ctx.logger.info(`AI analysis ${paused ? 'paused' : 'resumed'}`);
    }
    async retryFailedTasks() {
        if (!this._taskProcessor)
            return 0;
        const failedIds = this.getFailedAIEmojiIds();
        if (failedIds.length === 0)
            return 0;
        const count = await this.reanalyzeBatch(failedIds);
        return count;
    }
    async reanalyzeBatch(ids) {
        if (!this._taskProcessor)
            return 0;
        let count = 0;
        for (const id of ids) {
            const emoji = await this._taskProcessor.getEmojiById(id);
            if (!emoji)
                continue;
            if (this._processingSet.has(id))
                continue;
            if (this._aiTaskQueue.some((t) => t.emojiId === id))
                continue;
            const buffer = await promises_1.default.readFile(emoji.path);
            const hash = (0, utils_1.hashBuffer)(buffer);
            const taskId = (0, crypto_1.randomUUID)();
            this._aiTaskQueue.push({
                id: taskId,
                emojiId: id,
                imagePath: emoji.path,
                imageHash: hash,
                attempts: 0
            });
            this._aiTasksMap.set(id, {
                id: taskId,
                emojiId: id,
                status: 'pending',
                name: emoji.name,
                createdAt: Date.now()
            });
            count++;
        }
        return count;
    }
    async processAITask(task) {
        if (!task || !task.id || !this._taskProcessor)
            return;
        if (this._processingSet.has(task.emojiId)) {
            this.ctx.logger.warn(`Task ${task.id} already processing locally, skip`);
            return;
        }
        this._processingSet.add(task.emojiId);
        const detail = this._aiTasksMap.get(task.emojiId);
        if (detail)
            detail.status = 'processing';
        try {
            const buffer = await promises_1.default.readFile(task.imagePath);
            const base64 = buffer.toString('base64');
            const result = await this._taskProcessor.analyzeEmoji(base64);
            if (!result)
                throw new Error('AI Analysis returned null');
            if (task.emojiId) {
                const emoji = await this._taskProcessor.getEmojiById(task.emojiId);
                if (emoji) {
                    const newTags = [
                        ...new Set([
                            ...(emoji.tags || []),
                            ...(result.tags || [])
                        ])
                    ];
                    await this._taskProcessor.updateEmojiInfo(task.emojiId, {
                        name: result.name || emoji.name,
                        category: result.category || emoji.category,
                        tags: newTags,
                        description: result.description,
                    });
                }
            }
            if (task.imageHash) {
                this.cacheAIResult(task.imageHash, result);
            }
            if (detail) {
                detail.status = 'succeeded';
                detail.error = undefined;
            }
            this.debug.log('ai', `分析完成 ${task.emojiId}`, {
                name: result.name,
                category: result.category,
                tags: result.tags,
            });
        }
        catch (err) {
            const attempts = (task.attempts || 0) + 1;
            if (attempts >= this.config.AIMaxAttempts) {
                if (detail) {
                    detail.status = 'failed';
                    detail.error = err?.message || String(err);
                }
                this.ctx.logger.warn(`AI Task ${task.id} permanently failed after ${attempts} attempts: ${err?.message || err}`);
            }
            else {
                const backoff = this.config.AIBackoffBase * Math.pow(2, attempts - 1);
                task.attempts = attempts;
                task.nextRetryAt = Date.now() + backoff;
                this._aiTaskQueue.push(task);
                if (detail)
                    detail.status = 'pending';
            }
            this.ctx.logger.warn(`AI Task ${task.id} failed: ${err?.message || err}`);
        }
        finally {
            this._processingSet.delete(task.emojiId);
            this._localActiveCount = Math.max(0, this._localActiveCount - 1);
        }
    }
    startAITaskProcessor() {
        if (this._aiLoopStarted)
            return;
        this._aiLoopStarted = true;
        this.ctx.setInterval(() => this.aiTaskTick(), AI_TICK_INTERVAL_MS);
        this.ctx.logger.info('AI Task Processor loop started');
    }
    aiTaskTick() {
        if (this._isDisposed || this._aiPaused)
            return;
        const concurrency = this.config.aiConcurrency;
        if (this._localActiveCount >= concurrency)
            return;
        if (Date.now() - this._lastDispatchAt < this.config.AIBatchDelay)
            return;
        const now = Date.now();
        const readyTasks = [];
        const waitingTasks = [];
        for (const task of this._aiTaskQueue) {
            if (task.nextRetryAt && task.nextRetryAt > now) {
                waitingTasks.push(task);
            }
            else {
                readyTasks.push(task);
            }
        }
        this._aiTaskQueue = waitingTasks;
        if (!readyTasks.length)
            return;
        this.debug.log('ai', `调度 ${readyTasks.length} 个分析任务`, {
            active: this._localActiveCount,
            concurrency,
        });
        for (const task of readyTasks) {
            if (this._localActiveCount >= concurrency) {
                this._aiTaskQueue.push(task);
                continue;
            }
            this._localActiveCount += 1;
            this._lastDispatchAt = Date.now();
            this.processAITask(task).catch((error) => {
                this.ctx.logger.error(`Task ${task.id} unexpected error: ${error.message}`);
            });
        }
    }
}
exports.UploadManager = UploadManager;
