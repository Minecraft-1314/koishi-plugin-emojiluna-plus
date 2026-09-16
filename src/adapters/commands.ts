import { Context, h } from 'koishi'
import type {} from '@koishijs/plugin-server'
import { Config } from '../config'
import { EmojiItem } from '../types'
import { AutoCollector } from '../collectors'
import { formatFileSize, handleImageUpload } from '../utils'
import { registerAutoCollectCommands } from './autoCommands'
import {
    emojiMessage,
    emojiText,
    emojiUrl,
    isPublicBaseUrl,
    resolveSelfUrl,
} from './render'

const DEFAULT_LIST_LIMIT = 10
const MAX_INLINE_IMAGES = 5
const MAX_PAGE_SIZE = 50
const TRIGGER_MATCH_MIN_LENGTH = 2

export function applyCommands(
    ctx: Context,
    config: Config,
    autoCollector: AutoCollector,
) {
    const emojiluna = ctx.emojiluna

    registerTriggerMiddleware(ctx, config)
    registerLibraryCommands(ctx, config, emojiluna)
    registerCategoryCommands(ctx, emojiluna)
    registerTagCommands(ctx, emojiluna)
    registerAiCommands(ctx, config, emojiluna)
    registerAutoCollectCommands(ctx, config, autoCollector)
}

function registerTriggerMiddleware(ctx: Context, config: Config) {
    ctx.middleware(async (session, next) => {
        if (!config.triggerWithName) return next()

        const content = session.content.trim()
        if (content.length < TRIGGER_MATCH_MIN_LENGTH) return next()

        const emoji = await ctx.emojiluna.getTriggerEmoji(content)
        if (!emoji) return next()

        return next(async () => emojiMessage(ctx, config, emoji))
    })
}

function registerLibraryCommands(
    ctx: Context,
    config: Config,
    emojiluna: Context['emojiluna'],
) {
    ctx.command('emojiluna', '表情包管理')

    ctx.command('emojiluna.get <name:string>', '获取指定表情包').action(
        async (_, name) => {
            if (!name) return '请输入表情包名称'
            const emoji = await emojiluna.getEmojiByName(name)
            if (!emoji) return '表情包不存在'
            return emojiMessage(ctx, config, emoji)
        }
    )

    ctx.command('emojiluna.add <name:string>', '添加表情包')
        .option('category', '-c <category:string> 指定分类')
        .option('tags', '-t <tags:string> 添加标签，用逗号分隔')
        .option('no-ai', '-n 禁用AI分析')
        .action(async ({ session, options }, name) => {
            if (!name) return '请输入表情包名称'

            try {
                const result = await handleImageUpload(
                    session,
                    '',
                    async (imageData) => {
                        if (imageData.length === 0) return '请上传图片'

                        const tags = splitList(options.tags)
                        const emoji = await emojiluna.addEmoji(
                            { name, category: options.category, tags },
                            imageData[0],
                            !options['no-ai']
                        )
                        return [
                            `表情包 "${emoji.name}" 添加成功！ID: ${emoji.id}`,
                            `分类: ${emoji.category}`,
                            `标签: ${emoji.tags.join(', ') || '无'}`,
                            options['no-ai']
                                ? '未启用 AI 分析'
                                : '已加入 AI 分析队列，稍后自动更新名称与标签',
                        ].join('\n')
                    }
                )
                return result
            } catch (error) {
                return `添加失败: ${(error as Error).message}`
            }
        })

    ctx.command('emojiluna.list', '查看表情包列表')
        .option('category', '-c <category:string> 按分类筛选')
        .option('tags', '-t <tags:string> 按标签筛选，用逗号分隔')
        .option('limit', '-l <limit:number> 限制显示数量', {
            fallback: DEFAULT_LIST_LIMIT,
        })
        .option('offset', '-o <offset:number> 偏移量', { fallback: 0 })
        .option('text', '-T 只显示文字，不内联图片')
        .action(async ({ options }) => {
            const { limit, offset } = normalizePage(options)
            const emojis = await emojiluna.getEmojiList({
                category: options.category,
                tags: splitList(options.tags),
                limit,
                offset,
            })
            if (!emojis.length) return '没有找到表情包'

            return renderEmojiPage(ctx, config, {
                title: `表情包列表 (${emojis.length}/${emojiluna.getEmojiCount()}，第 ${offset + 1} 起)`,
                emojis,
                offset,
                inlineImages: !options.text,
            })
        })

    ctx.command('emojiluna.search <keyword:string>', '搜索表情包')
        .option('limit', '-l <limit:number> 限制显示数量', {
            fallback: DEFAULT_LIST_LIMIT,
        })
        .option('offset', '-o <offset:number> 偏移量', { fallback: 0 })
        .option('text', '-T 只显示文字，不内联图片')
        .action(async ({ options }, keyword) => {
            if (!keyword) return '请输入搜索关键词'

            const { limit, offset } = normalizePage(options)
            const matched = await emojiluna.searchEmoji(keyword)
            if (!matched.length) return `没有找到包含 "${keyword}" 的表情包`

            const emojis = matched.slice(offset, offset + limit)
            return renderEmojiPage(ctx, config, {
                title: `搜索结果 "${keyword}" (${matched.length} 个，显示 ${emojis.length} 个)`,
                emojis,
                offset,
                inlineImages: !options.text,
            })
        })

    ctx.command('emojiluna.delete <id:string>', '删除表情包').action(
        async (_, id) => {
            if (!id) return '请输入表情包ID'
            const emoji = await emojiluna.getEmojiById(id)
            if (!emoji) return '表情包不存在'

            const success = await emojiluna.deleteEmoji(id)
            return success
                ? `已删除表情包 "${emoji.name}"`
                : '删除失败，请查看日志'
        }
    )

    ctx.command('emojiluna.wipe', '删除所有表情包')
        .option('yes', '-y 确认清空')
        .action(async ({ options }) => {
            const count = emojiluna.getEmojiCount()
            if (!count) return '表情包库已经是空的'

            if (!options.yes) {
                return [
                    `将删除全部 ${count} 个表情包，此操作不可撤销。`,
                    `确认请发送：emojiluna.wipe -y`,
                ].join('\n')
            }

            const success = await emojiluna.deleteAllEmojis()
            return success
                ? `已删除 ${count} 个表情包`
                : '部分表情包删除失败，请查看日志'
        })

    ctx.command('emojiluna.info', '查看插件信息').action(async () => {
        const tags = await emojiluna.getAllTags()
        const lines = [
            '表情包管理插件信息:',
            `表情包数量: ${emojiluna.getEmojiCount()}/${config.maxEmojiCount}`,
            `分类数量: ${emojiluna.getCategoryCount()}`,
            `标签数量: ${tags.length}`,
            `存储目录: ${emojiluna.storageDir}`,
            `外链基址: ${describeBaseUrl(ctx, config)}`,
            '',
            'AI功能:',
            `自动分类: ${flag(config.autoCategorize)}`,
            `自动分析: ${flag(config.autoAnalyze)}`,
            `图片类型过滤: ${flag(config.enableImageTypeFilter)}`,
            `使用模型: ${config.model || '未配置'}`,
            `AI分析统计: ${JSON.stringify(await emojiluna.getAiTaskStats())}`,
            '',
            '自动获取:',
            `状态: ${flag(config.autoCollect)}`,
            `范围: ${config.groupScope} / 私聊 ${flag(config.collectDirect)}`,
            `模式: ${config.autoCollectMode} / 阈值 ${config.emojiFrequencyThreshold} 次每 ${config.frequencyWindow} 分钟`,
            `调试日志: ${flag(config.debug)}，范围 ${config.debugOnly}`,
        ]
        return lines.join('\n')
    })
}

function registerCategoryCommands(
    ctx: Context,
    emojiluna: Context['emojiluna'],
) {
    ctx.command('emojiluna.category', '分类管理')

    ctx.command('emojiluna.category.add <name:string>', '添加分类')
        .option('description', '-d <description:string> 分类描述')
        .action(async ({ options }, name) => {
            if (!name) return '请输入分类名称'

            try {
                const category = await emojiluna.addCategory(
                    name,
                    options.description,
                )
                return `分类 "${category.name}" 已就绪！ID: ${category.id}`
            } catch (error) {
                return `添加分类失败: ${(error as Error).message}`
            }
        })

    ctx.command('emojiluna.category.list', '查看所有分类')
        .option('limit', '-l <limit:number> 限制显示数量', { fallback: 30 })
        .option('offset', '-o <offset:number> 偏移量', { fallback: 0 })
        .action(async ({ options }) => {
            const page = await emojiluna.getCategoriesPage({
                limit: Math.max(1, Number(options.limit) || 30),
                offset: Math.max(0, Number(options.offset) || 0),
            })
            if (!page.items.length) return '没有分类'

            const lines = page.items.map(
                (category) =>
                    `${category.name} (${category.id}) 数量 ${category.emojiCount} 描述 ${category.description || '无'}`,
            )
            return `分类列表 (${page.items.length}/${page.total}):\n${lines.join('\n')}`
        })

    ctx.command('emojiluna.category.delete <id:string>', '删除分类')
        .option('with-emojis', '-e 同时删除分类下的表情包')
        .action(async ({ options }, id) => {
            if (!id) return '请输入分类ID'

            try {
                const success = await emojiluna.deleteCategory(
                    id,
                    Boolean(options['with-emojis']),
                )
                return success ? '分类删除成功' : '分类不存在'
            } catch (error) {
                return `删除分类失败: ${(error as Error).message}`
            }
        })

    ctx.command(
        'emojiluna.category.update <id:string> <category:string>',
        '更新表情包分类',
    ).action(async (_, id, category) => {
        if (!id) return '请输入表情包ID'
        if (!category) return '请输入分类名称'

        const success = await emojiluna.updateEmojiCategory(id, category)
        return success ? '分类更新成功' : '表情包不存在或分类名为空'
    })

    ctx.command('emojiluna.category.cleanup', '清理空分类').action(async () => {
        const removed = await emojiluna.cleanupEmptyCategories()
        return `已清理 ${removed} 个空分类`
    })
}

function registerTagCommands(
    ctx: Context,
    emojiluna: Context['emojiluna'],
) {
    ctx.command('emojiluna.tags', '标签管理')

    ctx.command('emojiluna.tags.list', '查看所有标签')
        .option('keyword', '-k <keyword:string> 按名称筛选')
        .option('limit', '-l <limit:number> 限制显示数量', { fallback: 30 })
        .option('offset', '-o <offset:number> 偏移量', { fallback: 0 })
        .action(async ({ options }) => {
            const page = await emojiluna.getTagsPage({
                keyword: options.keyword,
                limit: Math.max(1, Number(options.limit) || 30),
                offset: Math.max(0, Number(options.offset) || 0),
            })
            if (!page.items.length) return '没有标签'

            const lines = page.items.map((tag) => `${tag.name} (${tag.usage})`)
            return `标签列表 (${page.items.length}/${page.total}):\n${lines.join(', ')}`
        })

    ctx.command(
        'emojiluna.tags.update <id:string> <tags:string>',
        '更新表情包标签',
    ).action(async (_, id, tags) => {
        if (!id) return '请输入表情包ID'
        if (!tags) return '请输入标签，用逗号分隔'

        const success = await emojiluna.updateEmojiTags(id, splitList(tags))
        return success ? '标签更新成功' : '表情包不存在'
    })

    ctx.command('emojiluna.tags.cleanup', '清理空标签').action(async () => {
        const removed = await emojiluna.cleanupEmptyTags()
        return `已清理 ${removed} 个空标签`
    })
}

function registerAiCommands(
    ctx: Context,
    config: Config,
    emojiluna: Context['emojiluna'],
) {
    ctx.command('emojiluna.ai', 'AI功能')

    ctx.command('emojiluna.ai.categorize', '批量AI分类现有表情包').action(
        async ({ session }) => {
            if (!config.autoCategorize) return 'AI分类功能未启用'
            if (!emojiluna.aiAnalyzer.hasModel) {
                return '未配置或未加载 AI 模型，请先在配置中选择模型'
            }

            await session.send('开始批量AI分类，请稍候...')
            const result = await emojiluna.categorizeExistingEmojis()
            return `批量分类完成！\n成功: ${result.success} 个\n失败: ${result.failed} 个`
        },
    )

    ctx.command('emojiluna.ai.analyze <id:string>', 'AI分析表情包').action(
        async ({ session }, id) => {
            if (!config.autoAnalyze) return 'AI分析功能未启用'

            const emoji = await emojiluna.getEmojiById(id)
            if (!emoji) return '表情包不存在'

            const imageBuffer = await emojiluna.readEmojiBuffer(emoji)
            if (!imageBuffer) return '表情包文件读取失败，请查看日志'

            await session.send('正在AI分析，请稍候...')
            const result = await emojiluna.analyzeEmoji(
                imageBuffer.toString('base64'),
            )
            if (!result) return 'AI分析失败，请检查模型配置或开启 debug 查看日志'

            const lines = [
                'AI分析结果：',
                '',
                `建议名称: ${result.name}`,
                `建议分类: ${result.category}`,
                `建议标签: ${result.tags?.join(', ') || '无'}`,
                `描述: ${result.description}`,
            ]
            if (result.newCategory) {
                lines.push('', `建议新分类: ${result.newCategory}`)
            }
            return lines.join('\n')
        },
    )

    ctx.command('emojiluna.ai.retry', '重试失败的AI分析任务').action(
        async () => {
            const count = await emojiluna.retryFailedTasks()
            return count ? `已重新排队 ${count} 个任务` : '没有失败的分析任务'
        },
    )
}

function normalizePage(options: { limit?: number; offset?: number }) {
    const limit = Math.min(
        MAX_PAGE_SIZE,
        Math.max(1, Number(options.limit) || DEFAULT_LIST_LIMIT)
    )
    const offset = Math.max(0, Number(options.offset) || 0)
    return { limit, offset }
}

function splitList(value?: string): string[] {
    if (!value) return []
    return value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
}

function flag(enabled: boolean): string {
    return enabled ? '启用' : '禁用'
}

function describeBaseUrl(ctx: Context, config: Config): string {
    if (!config.backendServer) return '未启用后端服务器，发图改用内联图片'

    const selfUrl = resolveSelfUrl(ctx, config)
    if (!selfUrl) return '未配置，发图改用内联图片'
    if (!isPublicBaseUrl(selfUrl)) {
        return `${selfUrl}（仅本机或内网可达，发图改用内联图片；如需公网链接请填写配置项 selfUrl）`
    }
    return `${selfUrl}${config.backendPath}`
}

async function renderEmojiPage(
    ctx: Context,
    config: Config,
    options: {
        title: string
        emojis: EmojiItem[]
        offset: number
        inlineImages: boolean
    }
): Promise<h> {
    const children: h[] = [h.text(`${options.title}\n`)]

    for (const [index, emoji] of options.emojis.entries()) {
        children.push(
            h.text(
                `\n${options.offset + index + 1}. ${emojiText(emoji)} ${formatFileSize(emoji.size)}`
            )
        )
        if (options.inlineImages && index < MAX_INLINE_IMAGES) {
            children.push(h.text('\n'), await emojiMessage(ctx, config, emoji))
        } else {
            const url = emojiUrl(ctx, config, emoji)
            children.push(h.text(url ? `\n${url}` : '\n（加 -T 只看文字可减小消息体积）'))
        }
    }

    if (options.emojis.length >= MAX_PAGE_SIZE) {
        children.push(
            h.text(
                `\n仅显示前 ${MAX_PAGE_SIZE} 个，可用 -o ${options.offset + MAX_PAGE_SIZE} 翻页`
            )
        )
    }

    return h('message', {}, children)
}
