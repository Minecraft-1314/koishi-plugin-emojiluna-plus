import { Context, Service } from 'koishi'
import { Config } from '../config'
import { UploadManager } from '../storage'
import { AIAnalyzer } from './aiAnalyzer'
import {
    AIAnalyzeResult,
    AICategorizeResult,
    AIImageFilterResult,
    AITaskDetail,
    Category,
    CategorySearchOptions,
    EmojiAddOptions,
    EmojiItem,
    EmojiSearchOptions,
    FolderImportOptions,
    FolderImportResult,
    FolderScanResult,
    PaginatedResult,
    ScannedFile,
    TagInfo,
    TagSearchOptions
} from '../types'
import { parseTags, hashBuffer } from '../utils'
import { detectImageFormat } from '../image'
import { DebugLogger } from '../debug'
import type { AutoCollector } from '../collectors/autoCollector'
import path from 'path'
import fs from 'fs/promises'
import { randomUUID } from 'crypto'

const MAX_IMPORT_ERRORS = 20

export class EmojiLunaService extends Service {
    private _emojiStorage: Record<string, EmojiItem> = {}
    private _categories: Record<string, Category> = {}
    private _isInitialized = false
    private _readyPromise: Promise<void>
    private _readyResolve: () => void
    private _isDisposed = false
    private _uploadManager: UploadManager
    private _aiAnalyzer: AIAnalyzer
    private _byName = new Map<string, string>()
    private _byTag = new Map<string, Set<string>>()
    private _byCategory = new Map<string, Set<string>>()
    private _storageDir: string
    private _uploadToken: string
    public readonly debug: DebugLogger

    public autoCollector: AutoCollector | null = null

    constructor(
        ctx: Context,
        public config: Config
    ) {
        super(ctx, 'emojiluna', true)
        defineDatabase(ctx)
        this.debug = new DebugLogger(ctx, config)
        this._storageDir = path.resolve(ctx.baseDir, config.storagePath)
        this._uploadToken = config.uploadToken || randomUUID().replace(/-/g, '')
        this._uploadManager = new UploadManager(ctx, config, this.debug)
        this._aiAnalyzer = new AIAnalyzer(ctx, config, this.debug)
        this._uploadManager.setTaskProcessor({
            analyzeEmoji: (base64) => this.analyzeEmoji(base64),
            updateEmojiInfo: (id, updates) => this.updateEmojiInfo(id, updates),
            getEmojiById: async (id) => {
                const emoji = this._emojiStorage[id]
                if (!emoji) return null
                return {
                    id: emoji.id,
                    name: emoji.name,
                    category: emoji.category,
                    tags: emoji.tags,
                    path: emoji.path
                }
            }
        })
        this._readyPromise = new Promise((resolve) => {
            this._readyResolve = resolve
        })
        ctx.on('ready', async () => {
            try {
                await this.initializeStorage()
                await this._aiAnalyzer.initialize()
                this._isInitialized = true
            } catch (error) {
                this.ctx.logger.error(
                    `EmojiLuna initialization failed: ${(error as Error).message}`,
                    error,
                )
            } finally {
                this._readyResolve()
            }
            this._uploadManager.startAITaskProcessor()
        })
    }

    get ready(): Promise<void> {
        return this._readyPromise
    }

    get uploadManager(): UploadManager {
        return this._uploadManager
    }

    get storageDir(): string {
        return this._storageDir
    }

    get aiAnalyzer(): AIAnalyzer {
        return this._aiAnalyzer
    }

    get uploadToken(): string {
        return this._uploadToken
    }

    private async initializeStorage() {
        await fs.mkdir(this._storageDir, { recursive: true })

        await this.loadEmojis()
        await this.loadCategories()
        await this._uploadManager.loadExistingHashes()
        this.debug.log(
            'service',
            `初始化完成：${this.getEmojiCount()} 个表情包，${this.getCategoryCount()} 个分类，存储目录 ${this._storageDir}`,
        )
        this.debug.log(
            'service',
            `HTTP 上传 token 来源：${this.config.uploadToken ? '配置项' : '随机生成（仅控制台可用）'}`,
        )

        this.ctx.on('dispose', () => {
            this._isDisposed = true
            this._emojiStorage = {}
            this._categories = {}
            this._byName.clear()
            this._byTag.clear()
            this._byCategory.clear()
        })
    }

    public get isInitialized(): boolean {
        return this._isInitialized
    }

    public async readEmojiBuffer(emoji: EmojiItem): Promise<Buffer | null> {
        try {
            return await fs.readFile(emoji.path)
        } catch (error) {
            this.ctx.logger.warn(
                `Emoji file unreadable ${emoji.id}: ${emoji.path} (${
                    (error as Error).message
                })`,
            )
            return null
        }
    }

    private indexEmoji(emoji: EmojiItem): void {
        this._byName.set(emoji.name, emoji.id)
        for (const tag of emoji.tags) {
            const set = this._byTag.get(tag) ?? new Set<string>()
            set.add(emoji.id)
            this._byTag.set(tag, set)
        }
        const category = emoji.category.trim()
        const categorySet = this._byCategory.get(category) ?? new Set<string>()
        categorySet.add(emoji.id)
        this._byCategory.set(category, categorySet)
    }

    private unindexEmoji(emoji: EmojiItem): void {
        if (this._byName.get(emoji.name) === emoji.id) this._byName.delete(emoji.name)
        for (const tag of emoji.tags) this._byTag.get(tag)?.delete(emoji.id)
        this._byCategory.get(emoji.category.trim())?.delete(emoji.id)
    }

    private reindexEmoji(before: EmojiItem, after: EmojiItem): void {
        this.unindexEmoji(before)
        this.indexEmoji(after)
    }

    async categorizeEmoji(
        imageBase64: string
    ): Promise<AICategorizeResult | null> {
        const result = await this._aiAnalyzer.categorize(imageBase64)
        if (result?.newCategory) {
            const exists = await this.getCategoryByName(result.newCategory)
            if (!exists) {
                await this.addCategory(result.newCategory, 'AI建议的新分类')
            }
            result.category = result.newCategory
        }
        return result
    }

    async analyzeEmoji(imageBase64: string): Promise<AIAnalyzeResult | null> {
        const result = await this._aiAnalyzer.analyze(imageBase64)
        if (result?.newCategory) {
            const exists = await this.getCategoryByName(result.newCategory)
            if (!exists) {
                await this.addCategory(result.newCategory, 'AI建议的新分类')
            }
            result.category = result.newCategory
        }
        return result
    }

    async filterImageByType(
        imageBase64: string
    ): Promise<AIImageFilterResult | null> {
        return this._aiAnalyzer.filterImageType(imageBase64)
    }

    private assertActive(): void {
        if (this._isDisposed) throw new Error('EmojiLuna 服务已卸载，请重新启用插件后再试')
    }

    async addEmoji(
        options: EmojiAddOptions,
        source: Buffer | { path: string },
        aiAnalysis: boolean = this.config.autoAnalyze
    ): Promise<EmojiItem> {
        this.assertActive()
        const sourcePath = 'path' in source ? source.path : null
        const imageBuffer = sourcePath
            ? await fs.readFile(sourcePath)
            : (source as Buffer)

        const format = detectImageFormat(imageBuffer)
        const mimeType = `image/${format === 'unknown' ? 'jpeg' : format}`
        const imageHash = hashBuffer(imageBuffer)

        const validationError = await this._uploadManager.validateNewEmoji(
            imageBuffer,
            imageHash,
        )
        if (validationError) {
            await this._uploadManager.cleanupTempFile(sourcePath)
            throw new Error(validationError)
        }

        const limit = this.config.maxEmojiCount
        if (limit > 0 && this.getEmojiCount() >= limit) {
            await this._uploadManager.cleanupTempFile(sourcePath)
            throw new Error(`表情包数量已达上限 ${limit}，请先清理或提高 maxEmojiCount`)
        }

        const id = randomUUID()
        const destPath = path.join(
            this._storageDir,
            `${id}.${format === 'unknown' ? 'jpg' : format}`,
        )
        await fs.mkdir(this._storageDir, { recursive: true })

        if (sourcePath) {
            await this._uploadManager.finalizeFile(sourcePath, destPath)
        } else {
            await fs.writeFile(destPath, imageBuffer)
        }

        try {
            const emoji = await this.buildEmojiRecord(
                id,
                destPath,
                imageBuffer,
                mimeType,
                imageHash,
                options,
                aiAnalysis,
            )
            await this.persistEmoji(emoji, imageHash)
            this._uploadManager.registerEmoji(id, imageHash)
            return emoji
        } catch (error) {
            await fs.rm(destPath, { force: true }).catch(() => undefined)
            this._uploadManager.forgetEmoji(id, imageHash)
            throw error
        }
    }

    private async buildEmojiRecord(
        id: string,
        destPath: string,
        imageBuffer: Buffer,
        mimeType: string,
        imageHash: string,
        options: EmojiAddOptions,
        aiAnalysis: boolean,
    ): Promise<EmojiItem> {
        let finalOptions = { ...options }

        if (aiAnalysis) {
            const cachedResult = this._uploadManager.getCachedAIResult(imageHash)
            if (cachedResult) {
                finalOptions = {
                    name: cachedResult.name || options.name,
                    category: cachedResult.category || options.category,
                    tags: [
                        ...new Set([
                            ...(options.tags || []),
                            ...(cachedResult.tags || []),
                        ]),
                    ],
                    description: cachedResult.description,
                }
                this.debug.log(
                    'ai',
                    `复用缓存分析结果 ${imageHash.slice(0, 8)}: ${cachedResult.name}`,
                    { description: cachedResult.description },
                )
            } else {
                this._uploadManager.queueAIAnalysis(id, destPath, imageHash)
            }
        } else if (this.config.autoCategorize && !options.category) {
            const categorizeResult = await this.categorizeEmoji(
                imageBuffer.toString('base64'),
            )
            if (!categorizeResult) {
                throw new Error('AI 分类失败，未能确定分类')
            }
            finalOptions.category = categorizeResult.category
        }

        return {
            id,
            name: finalOptions.name,
            category: (finalOptions.category || this.config.autoCollectCategory).trim(),
            path: destPath,
            size: imageBuffer.length,
            mimeType,
            createdAt: new Date(),
            tags: finalOptions.tags || [],
            description: finalOptions.description,
        }
    }

    private async persistEmoji(emoji: EmojiItem, imageHash: string): Promise<void> {
        await this.ctx.database.upsert('emojiluna_emojis', [
            {
                id: emoji.id,
                name: emoji.name,
                category: emoji.category,
                path: emoji.path,
                size: emoji.size,
                mime_type: emoji.mimeType,
                created_at: emoji.createdAt,
                tags: JSON.stringify(emoji.tags),
                image_hash: imageHash,
                description: emoji.description ?? '',
            },
        ])

        this._emojiStorage[emoji.id] = emoji
        this.indexEmoji(emoji)
        await this.updateCategoryEmojiCount(emoji.category)
        this.ctx.logger.success(`Emoji added: ${emoji.name} (${emoji.id})`)
        this.ctx.emit('emojiluna/emoji-added', emoji)
    }

    async addEmojis(
        emojis: { options: EmojiAddOptions; buffer: Buffer }[],
        aiAnalysis: boolean
    ): Promise<EmojiItem[]> {
        const createdEmojis: EmojiItem[] = []
        const batchSize = Math.max(1, this.config.batchSize)

        for (let i = 0; i < emojis.length; i += batchSize) {
            const batch = emojis.slice(i, i + batchSize)
            const results = await Promise.all(
                batch.map(async ({ options, buffer }) => {
                    try {
                        return await this.addEmoji(options, buffer, aiAnalysis)
                    } catch (error) {
                        this.ctx.logger.error(
                            `Failed to add emoji ${options.name}:`,
                            error
                        )
                        return null
                    }
                })
            )

            for (const emoji of results) {
                if (emoji) createdEmojis.push(emoji)
            }
        }

        return createdEmojis
    }

    async getEmojiByName(name: string): Promise<EmojiItem | null> {
        const byId = this._emojiStorage[name]
        if (byId) return byId

        const byName = this._byName.get(name)
        if (byName) return this._emojiStorage[byName] ?? null

        const byTag = this._byTag.get(name)?.values().next().value
        if (byTag) return this._emojiStorage[byTag] ?? null

        const byCategory = this._byCategory.get(name)?.values().next().value
        return byCategory ? this._emojiStorage[byCategory] ?? null : null
    }

    /**
     * Trigger-word replies should only fire on an exact emoji name or tag; the
     * four-level lookup used by `emojiluna.get` also matches categories and ids,
     * which would make ordinary messages steal a sticker.
     */
    async getTriggerEmoji(text: string): Promise<EmojiItem | null> {
        const byName = this._byName.get(text)
        if (byName) return this._emojiStorage[byName] ?? null

        const byTag = this._byTag.get(text)?.values().next().value
        return byTag ? this._emojiStorage[byTag] ?? null : null
    }

    async getEmojisByName(name: string): Promise<EmojiItem[]> {
        const ids = new Set<string>([
            ...(this._byName.get(name) ? [this._byName.get(name)!] : []),
            ...(this._byTag.get(name) ?? []),
            ...(this._byCategory.get(name) ?? []),
        ])
        return [...ids]
            .map((id) => this._emojiStorage[id])
            .filter((emoji): emoji is EmojiItem => Boolean(emoji))
    }

    async getEmojiById(id: string): Promise<EmojiItem | null> {
        return this._emojiStorage[id] || null
    }

    private filterEmojis(options: EmojiSearchOptions = {}): EmojiItem[] {
        const { keyword, tags } = options
        const category = options.category?.trim()
        let emojis =
            category && !keyword?.trim() && !tags?.length
                ? [...(this._byCategory.get(category) ?? [])]
                    .map((id) => this._emojiStorage[id])
                    .filter((emoji): emoji is EmojiItem => Boolean(emoji))
                : Object.values(this._emojiStorage)

        if (keyword?.trim()) {
            const normalizedKeyword = keyword.trim()
            emojis = emojis.filter(
                (emoji) =>
                    emoji.name.includes(normalizedKeyword) ||
                    emoji.tags.some((tag) => tag.includes(normalizedKeyword))
            )
        }

        if (category) {
            emojis = emojis.filter((emoji) => emoji.category.trim() === category)
        }

        if (tags?.length) {
            emojis = emojis.filter((emoji) =>
                tags.some((tag) => emoji.tags.includes(tag))
            )
        }

        return emojis
    }

    async getEmojiList(options: EmojiSearchOptions = {}): Promise<EmojiItem[]> {
        const { limit = undefined, offset = 0 } = options
        const emojis = this.filterEmojis(options)

        if (!limit) {
            return emojis
        }

        return emojis.slice(offset, offset + limit)
    }

    async getEmojiPage(
        options: EmojiSearchOptions = {}
    ): Promise<PaginatedResult<EmojiItem>> {
        const limit = Math.max(1, options.limit ?? 50)
        const offset = Math.max(0, options.offset ?? 0)
        const filtered = this.filterEmojis(options)

        return {
            items: filtered.slice(offset, offset + limit),
            total: filtered.length,
            limit,
            offset
        }
    }

    async searchEmoji(keyword: string): Promise<EmojiItem[]> {
        return this.filterEmojis({ keyword })
    }

    async deleteEmoji(id: string): Promise<boolean> {
        this.assertActive()
        const emoji = this._emojiStorage[id]
        if (!emoji) return false

        try {
            await fs.unlink(emoji.path)
            delete this._emojiStorage[id]
            this.unindexEmoji(emoji)
            this._uploadManager.forgetEmoji(id)
            await this.ctx.database.remove('emojiluna_emojis', { id })
            await this.updateCategoryEmojiCount(emoji.category)
            this.ctx.emit('emojiluna/emoji-deleted', id)
            return true
        } catch (error) {
            this.ctx.logger.error(`Failed to delete emoji ${id}:`, error)
            return false
        }
    }

    async deleteAllEmojis(): Promise<boolean> {
        try {
            const emojis = Object.values(this._emojiStorage)
            const concurrency = 4
            let failures = 0
            for (let i = 0; i < emojis.length; i += concurrency) {
                const batch = emojis.slice(i, i + concurrency)
                const results = await Promise.all(
                    batch.map((emoji) => this.deleteEmoji(emoji.id))
                )
                failures += results.filter((deleted) => !deleted).length
            }
            if (failures) {
                this.ctx.logger.warn(`清空表情包时有 ${failures} 个未能删除`)
                return false
            }
        } catch (error) {
            this.ctx.logger.error('Failed to delete all emojis:', error)
            return false
        }
        return true
    }

    async updateEmojiInfo(
        id: string,
        updates: Partial<
            Pick<EmojiItem, 'name' | 'category' | 'tags' | 'description'>
        >
    ): Promise<boolean> {
        this.assertActive()
        const emoji = this._emojiStorage[id]
        if (!emoji) return false

        const oldCategory = emoji.category
        const next: EmojiItem = {
            ...emoji,
            name: updates.name ?? emoji.name,
            category: updates.category ?? emoji.category,
            tags: updates.tags ? [...new Set(updates.tags.map((t) => t.trim()).filter(Boolean))] : emoji.tags,
            description: updates.description ?? emoji.description,
        }

        const changed =
            next.name !== emoji.name ||
            next.category !== emoji.category ||
            next.description !== emoji.description ||
            JSON.stringify(next.tags) !== JSON.stringify(emoji.tags)
        if (!changed) return true

        this._emojiStorage[id] = next
        this.reindexEmoji(emoji, next)

        await this.ctx.database.upsert('emojiluna_emojis', [
            {
                id: next.id,
                name: next.name,
                category: next.category,
                tags: JSON.stringify(next.tags),
                description: next.description ?? '',
            }
        ])

        if (
            updates.category !== undefined &&
            updates.category !== oldCategory
        ) {
            await this.updateCategoryEmojiCount(oldCategory)
            await this.updateCategoryEmojiCount(next.category)
        }

        this.debug.log('service', `更新表情包 ${id}`, {
            name: next.name,
            category: next.category,
            tags: next.tags,
        })
        this.ctx.emit('emojiluna/emoji-updated', next)
        return true
    }

    async updateEmojiName(id: string, name: string): Promise<boolean> {
        const nextName = name.trim()
        if (!nextName) return false

        const emoji = this._emojiStorage[id]
        if (!emoji) return false
        if (emoji.name === nextName) return true

        const duplicated = this._byName.has(nextName)
        if (duplicated) return false

        return this.updateEmojiInfo(id, { name: nextName })
    }

    async updateEmojiTags(id: string, tags: string[]): Promise<boolean> {
        return this.updateEmojiInfo(id, { tags })
    }

    async updateEmojiCategory(id: string, category: string): Promise<boolean> {
        const nextCategory = category.trim()
        if (!nextCategory) return false

        const emoji = this._emojiStorage[id]
        if (!emoji) return false
        if (emoji.category === nextCategory) return true

        return this.updateEmojiInfo(id, { category: nextCategory })
    }

    async addCategory(name: string, description?: string): Promise<Category> {
        const categoryName = name.trim()
        if (!categoryName) {
            throw new Error('分类名称不能为空')
        }

        const existingCategory = await this.getCategoryByName(categoryName)
        if (existingCategory) {
            if (
                description !== undefined &&
                description !== existingCategory.description
            ) {
                existingCategory.description = description
                await this.ctx.database.upsert('emojiluna_categories', [
                    {
                        id: existingCategory.id,
                        name: existingCategory.name,
                        description: existingCategory.description
                    }
                ])
            }

            return existingCategory
        }

        const id = randomUUID()
        const category: Category = {
            id,
            name: categoryName,
            description,
            emojiCount: 0,
            createdAt: new Date()
        }

        this._categories[id] = category

        await this.ctx.database.upsert('emojiluna_categories', [
            {
                id: category.id,
                name: category.name,
                description: category.description,
                emoji_count: category.emojiCount,
                created_at: category.createdAt
            }
        ])

        this.ctx.emit('emojiluna/category-added', category)
        return category
    }

    async getCategories(): Promise<Category[]> {
        return Object.values(this._categories)
    }

    async getCategoriesPage(
        options: CategorySearchOptions = {}
    ): Promise<PaginatedResult<Category>> {
        const limit = Math.max(1, options.limit ?? 24)
        const offset = Math.max(0, options.offset ?? 0)
        const keyword = options.keyword?.trim().toLowerCase()

        const categories = Object.values(this._categories).filter((cat) => {
            if (!keyword) return true
            return (
                cat.name.toLowerCase().includes(keyword) ||
                (cat.description || '').toLowerCase().includes(keyword)
            )
        })

        return {
            items: categories.slice(offset, offset + limit),
            total: categories.length,
            limit,
            offset
        }
    }

    async getCategoryByName(name: string): Promise<Category | null> {
        return (
            Object.values(this._categories).find((cat) => cat.name === name) ||
            null
        )
    }

    async deleteCategory(
        id: string,
        deleteEmojis: boolean = false
    ): Promise<boolean> {
        const category = this._categories[id]
        if (!category) return false

        const emojisInCategory = Object.values(this._emojiStorage).filter(
            (emoji) => emoji.category === category.name
        )

        if (emojisInCategory.length > 0) {
            if (!deleteEmojis) {
                throw new Error(`分类 ${category.name} 中还有表情包，无法删除`)
            }

            const results = await Promise.all(
                emojisInCategory.map((emoji) => this.deleteEmoji(emoji.id))
            )
            if (results.some((success) => !success)) {
                throw new Error(`分类 ${category.name} 下部分表情包删除失败`)
            }
        }

        delete this._categories[id]
        await this.ctx.database.remove('emojiluna_categories', { id })
        this.ctx.emit('emojiluna/category-deleted', id)
        return true
    }

    async cleanupEmptyCategories(): Promise<number> {
        const emptyCategories = Object.values(this._categories).filter(
            (category) => category.emojiCount <= 0
        )

        for (const category of emptyCategories) {
            delete this._categories[category.id]
            await this.ctx.database.remove('emojiluna_categories', {
                id: category.id
            })
            this.ctx.emit('emojiluna/category-deleted', category.id)
        }

        return emptyCategories.length
    }

    private buildTagUsageMap(): Map<string, number> {
        const tagUsageMap = new Map<string, number>()
        Object.values(this._emojiStorage).forEach((emoji) => {
            emoji.tags.forEach((tag) => {
                const normalizedTag = tag.trim()
                if (!normalizedTag) return
                tagUsageMap.set(
                    normalizedTag,
                    (tagUsageMap.get(normalizedTag) || 0) + 1
                )
            })
        })
        return tagUsageMap
    }

    async getAllTags(): Promise<string[]> {
        const tags = new Set<string>()
        Object.values(this._emojiStorage).forEach((emoji) => {
            emoji.tags.forEach((tag) => tags.add(tag))
        })
        return Array.from(tags)
    }

    async getTagsPage(
        options: TagSearchOptions = {}
    ): Promise<PaginatedResult<TagInfo>> {
        const limit = Math.max(1, options.limit ?? 24)
        const offset = Math.max(0, options.offset ?? 0)
        const keyword = options.keyword?.trim().toLowerCase()
        const tagUsageMap = this.buildTagUsageMap()

        const tags = Array.from(tagUsageMap.entries())
            .map(([name, usage]) => ({ name, usage }))
            .filter((tag) => {
                if (!keyword) return true
                return tag.name.toLowerCase().includes(keyword)
            })
            .sort((a, b) => b.usage - a.usage)

        return {
            items: tags.slice(offset, offset + limit),
            total: tags.length,
            limit,
            offset
        }
    }

    async cleanupEmptyTags(): Promise<number> {
        let removedCount = 0

        for (const emoji of Object.values(this._emojiStorage)) {
            const rawTags = emoji.tags ?? []
            const cleanedTags = [
                ...new Set(rawTags.map((tag) => tag.trim()).filter(Boolean)),
            ]
            const unchanged =
                cleanedTags.length === rawTags.length &&
                cleanedTags.every((tag, index) => tag === rawTags[index])
            if (unchanged) continue

            removedCount += Math.max(0, rawTags.length - cleanedTags.length)
            await this.updateEmojiTags(emoji.id, cleanedTags)
        }

        return removedCount
    }

    async categorizeExistingEmojis(): Promise<{
        success: number
        failed: number
    }> {
        if (!this._aiAnalyzer.hasModel || !this.config.autoCategorize) {
            return { success: 0, failed: 0 }
        }

        let success = 0,
            failed = 0

        for (const emoji of Object.values(this._emojiStorage)) {
            try {
                const imageBuffer = await fs.readFile(emoji.path)
                const imageBase64 = imageBuffer.toString('base64')
                const result = await this.categorizeEmoji(imageBase64)

                if (result && result.category !== emoji.category) {
                    await this.updateEmojiCategory(emoji.id, result.category)
                    success++
                }
            } catch (error) {
                this.ctx.logger.error(`分类表情包 ${emoji.id} 失败:`, error)
                failed++
            }
        }

        return { success, failed }
    }

    private static readonly SUPPORTED_EXTENSIONS = [
        '.png',
        '.jpg',
        '.jpeg',
        '.gif',
        '.webp'
    ]

    async scanFolder(folderPath: string): Promise<FolderScanResult> {
        const files: ScannedFile[] = []
        const subfolders: string[] = []

        try {
            await fs.access(folderPath)
        } catch {
            throw new Error(`文件夹不存在或无法访问: ${folderPath}`)
        }

        const entries = await fs.readdir(folderPath, { withFileTypes: true })

        for (const entry of entries) {
            const entryPath = path.join(folderPath, entry.name)

            if (entry.isDirectory()) {
                subfolders.push(entry.name)
            } else if (entry.isFile()) {
                const ext = path.extname(entry.name).toLowerCase()
                if (EmojiLunaService.SUPPORTED_EXTENSIONS.includes(ext)) {
                    const stat = await fs.stat(entryPath)
                    files.push({
                        path: entryPath,
                        name: path.basename(entry.name, ext),
                        category: path.basename(folderPath),
                        size: stat.size
                    })
                }
            }
        }

        return {
            folderPath,
            files,
            subfolders,
            totalFiles: files.length
        }
    }

    private async scanFolderRecursive(
        folderPath: string,
        useSubfoldersAsCategories: boolean,
        defaultCategory: string,
        basePath?: string
    ): Promise<ScannedFile[]> {
        const files: ScannedFile[] = []
        const actualBasePath = basePath || folderPath

        try {
            await fs.access(folderPath)
        } catch {
            this.ctx.logger.warn(`文件夹不存在或无法访问: ${folderPath}`)
            return files
        }

        const entries = await fs.readdir(folderPath, { withFileTypes: true })

        for (const entry of entries) {
            const entryPath = path.join(folderPath, entry.name)

            if (entry.isDirectory()) {
                const subfolderCategory = useSubfoldersAsCategories
                    ? entry.name
                    : defaultCategory
                const subFiles = await this.scanFolderRecursive(
                    entryPath,
                    false,
                    subfolderCategory,
                    actualBasePath
                )
                files.push(...subFiles)
            } else if (entry.isFile()) {
                const ext = path.extname(entry.name).toLowerCase()
                if (EmojiLunaService.SUPPORTED_EXTENSIONS.includes(ext)) {
                    const stat = await fs.stat(entryPath)

                    let category = defaultCategory
                    if (
                        useSubfoldersAsCategories &&
                        folderPath !== actualBasePath
                    ) {
                        category = path.basename(folderPath)
                    }

                    files.push({
                        path: entryPath,
                        name: path.basename(entry.name, ext),
                        category,
                        size: stat.size
                    })
                }
            }
        }

        return files
    }

    private emojiNameExists(name: string): boolean {
        return Object.values(this._emojiStorage).some(
            (emoji) => emoji.name === name
        )
    }

    async importFromFolder(
        options: FolderImportOptions
    ): Promise<FolderImportResult> {
        const {
            folderPath,
            useSubfoldersAsCategories,
            defaultCategory = 'Other',
            recursive,
            aiAnalysis,
            skipExisting
        } = options

        const result: FolderImportResult = {
            success: true,
            imported: 0,
            skipped: 0,
            failed: 0,
            errors: [],
            importedEmojis: []
        }

        try {
            let files: ScannedFile[]
            if (recursive) {
                files = await this.scanFolderRecursive(
                    folderPath,
                    useSubfoldersAsCategories,
                    defaultCategory
                )
            } else {
                const scanResult = await this.scanFolder(folderPath)
                files = scanResult.files.map((f) => ({
                    ...f,
                    category: useSubfoldersAsCategories
                        ? f.category
                        : defaultCategory
                }))
            }

            if (files.length === 0) {
                result.errors.push('未找到支持的图片文件')
                return result
            }

            this.ctx.logger.info(
                `开始导入 ${files.length} 个表情包从 ${folderPath}`
            )

            const categoryNames = [...new Set(files.map((f) => f.category))]
            for (const categoryName of categoryNames) {
                const exists = await this.getCategoryByName(categoryName)
                if (!exists) {
                    await this.addCategory(
                        categoryName,
                        `从文件夹导入: ${folderPath}`
                    )
                }
            }

            for (const file of files) {
                try {
                    if (skipExisting && this.emojiNameExists(file.name)) {
                        result.skipped++
                        continue
                    }

                    const imageBuffer = await fs.readFile(file.path)

                    const emoji = await this.addEmoji(
                        {
                            name: file.name,
                            category: file.category,
                            tags: []
                        },
                        imageBuffer,
                        aiAnalysis
                    )

                    result.imported++
                    result.importedEmojis.push(emoji)
                } catch (error) {
                    result.failed++
                    if (result.errors.length < MAX_IMPORT_ERRORS) {
                        result.errors.push(`导入 ${file.name} 失败: ${error.message}`)
                    }
                    this.ctx.logger.error(`导入失败 ${file.path}:`, error)
                }
            }

            this.ctx.logger.success(
                `文件夹导入完成: 成功 ${result.imported}, 跳过 ${result.skipped}, 失败 ${result.failed}`
            )
        } catch (error) {
            result.success = false
            result.errors.push(`导入失败: ${error.message}`)
            this.ctx.logger.error('文件夹导入失败:', error)
        }

        return result
    }

    private async updateCategoryEmojiCount(categoryName: string) {
        const normalizedCategoryName = categoryName.trim()
        if (!normalizedCategoryName) return

        const count = this._byCategory.get(normalizedCategoryName)?.size ?? 0

        let category = Object.values(this._categories).find(
            (cat) => cat.name.trim() === normalizedCategoryName
        )

        if (!category && count > 0) {
            category = await this.addCategory(normalizedCategoryName)
        }

        if (!category || category.emojiCount === count) return

        category.emojiCount = count
        await this.ctx.database.upsert('emojiluna_categories', [
            {
                id: category.id,
                emoji_count: count,
            },
        ])
    }

    private async loadEmojis() {
        const emojis = await this.ctx.database
            .select('emojiluna_emojis')
            .execute()

        for (const emojiData of emojis) {
            const emoji: EmojiItem = {
                id: emojiData.id,
                name: emojiData.name,
                category: (emojiData.category ?? '').trim(),
                path: emojiData.path,
                size: emojiData.size,
                mimeType: emojiData.mime_type || 'image/png',
                createdAt: new Date(emojiData.created_at),
                tags: parseTags(emojiData.tags),
                description: emojiData.description || undefined,
            }
            this._emojiStorage[emoji.id] = emoji
            this.indexEmoji(emoji)
        }
    }

    private async loadCategories() {
        const categories = await this.ctx.database
            .select('emojiluna_categories')
            .execute()

        for (const categoryData of categories) {
            this._categories[categoryData.id] = {
                id: categoryData.id,
                name: categoryData.name,
                description: categoryData.description,
                emojiCount: categoryData.emoji_count,
                createdAt: new Date(categoryData.created_at)
            }
        }

        for (const category of this.config.categories) {
            const exists = Object.values(this._categories).find(
                (cat) => cat.name === category
            )
            if (!exists) {
                await this.addCategory(category)
            }
        }
    }

    getEmojiCount(): number {
        return Object.keys(this._emojiStorage).length
    }

    getCategoryCount(): number {
        return Object.keys(this._categories).length
    }

    async getAiTaskStats() {
        return this._uploadManager.getAITaskStats()
    }

    async getFailedAiEmojiIds(): Promise<string[]> {
        return this._uploadManager.getFailedAIEmojiIds()
    }

    public setAiPaused(paused: boolean) {
        this._uploadManager.setAIPaused(paused)
    }

    public async retryFailedTasks(): Promise<number> {
        return this._uploadManager.retryFailedTasks()
    }

    async reanalyzeBatch(ids: string[]): Promise<number> {
        return this._uploadManager.reanalyzeBatch(ids)
    }

    async getAiTasksAll(): Promise<AITaskDetail[]> {
        return this._uploadManager.getAiTasksAll()
    }

    async deleteAiTask(emojiId: string): Promise<void> {
        this._uploadManager.deleteAiTask(emojiId)
    }

    async retryAiTask(emojiId: string): Promise<void> {
        await this._uploadManager.retryAiTask(emojiId)
    }

    static inject = ['database', 'chatluna']
}

function defineDatabase(ctx: Context) {
    ctx.database.extend(
        'emojiluna_emojis',
        {
            id: { type: 'string', length: 36 },
            name: { type: 'string', length: 255 },
            category: { type: 'string', length: 255 },
            path: { type: 'string', length: 1024 },
            size: { type: 'unsigned' },
            mime_type: { type: 'string', length: 50 },
            created_at: { type: 'timestamp' },
            tags: { type: 'string' },
            image_hash: { type: 'string', length: 64 },
            description: { type: 'string', length: 1024, initial: '' },
        },
        {
            autoInc: false,
            primary: 'id'
        }
    )

    ctx.database.extend(
        'emojiluna_categories',
        {
            id: { type: 'string', length: 36 },
            name: { type: 'string', length: 255 },
            description: { type: 'string', length: 500 },
            emoji_count: { type: 'unsigned' },
            created_at: { type: 'timestamp' }
        },
        {
            autoInc: false,
            primary: 'id'
        }
    )
}
