import { Context } from 'koishi'
import { Config } from '../config'
import { isPublicBaseUrl, resolveSelfUrl } from './render'

export function applyChatlunaIntegration(ctx: Context, config: Config) {
    if (!config.injectVariables) return

    if (!config.backendServer) {
        ctx.emojiluna.debug.log(
            'ai',
            '未启用后端服务器，表情包 URL 无法被模型访问，已跳过 {emojis} 变量注入',
        )
        return
    }

    ctx.inject(['server', 'chatluna', 'emojiluna'], async (ctx) => {
        const selfUrl = resolveSelfUrl(ctx, config)
        if (!isPublicBaseUrl(selfUrl)) {
            emojilunaLog(ctx, selfUrl)
            return
        }

        const baseUrl = selfUrl + config.backendPath

        await ctx.emojiluna.ready

        const escapeMarkdown = (text: string) =>
            text.replace(/([\[\]\(\)])/g, '\\$1')

        const refreshPromptVariable = async () => {
            try {
                const emojis = await ctx.emojiluna.getEmojiList({
                    limit: config.injectVariablesLimit
                })
                if (!emojis.length) {
                    ctx.chatluna.promptRenderer.setVariable('emojis', '')
                    ctx.emojiluna.debug.log('ai', '变量注入：库内暂无表情包')
                    return
                }

                const emojiList = emojis
                    .map((emoji) => {
                        const emojiUrl = `${baseUrl}/get/${encodeURIComponent(emoji.id)}`
                        const tags = emoji.tags.join(', ')
                        return `- [${escapeMarkdown(emoji.name)}](${emojiUrl}) - 分类: ${emoji.category}, 标签: ${tags}`
                    })
                    .join('\n')

                const promptContent = config.injectVariablesPrompt.replace(
                    '{emojis}',
                    emojiList
                )

                ctx.chatluna.promptRenderer.setVariable('emojis', promptContent)
                ctx.emojiluna.debug.log('ai', `变量注入：${emojis.length} 个表情包，${promptContent.length} 字符`)
            } catch (error) {
                ctx.logger.warn(`刷新 emojiluna 变量失败: ${error.message}`)
            }
        }

        await refreshPromptVariable()

        ctx.setInterval(() => refreshPromptVariable(), 1000 * 60 * 5)

        ctx.on('emojiluna/emoji-added', () => refreshPromptVariable())
        ctx.on('emojiluna/emoji-updated', () => refreshPromptVariable())
        ctx.on('emojiluna/emoji-deleted', () => refreshPromptVariable())

    ctx.effect(
        () => () => ctx.chatluna.promptRenderer.removeVariable('emojis')
    )
})

function emojilunaLog(ctx: Context, selfUrl: string) {
    const message = `表情包外链基址 ${selfUrl || '未配置'} 非公网可访问地址，模型无法取图，已跳过 {emojis} 注入；请在配置项 selfUrl 填写公网地址`
    ctx.emojiluna.debug.log('ai', message)
    ctx.logger.warn(message)
}
}
