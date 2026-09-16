import { Context, h } from 'koishi'
import { Config } from '../config'
import { EmojiItem } from '../types'

const DEFAULT_TRUNCATE = 200

/**
 * `ctx.get` is the optional lookup: reading `ctx.server` from a scope that did not
 * declare the `server` inject makes Koishi log a service warning on every access.
 */
export function resolveSelfUrl(ctx: Context, config: Config): string {
    const server = ctx.get('server') as { selfUrl?: string } | undefined
    return (config.selfUrl || server?.selfUrl || '').replace(/\/+$/, '')
}

const LOOPBACK_HOSTS = new Set(['localhost', '0.0.0.0', '::', '::1'])

function hostnameOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase()
    } catch {
        return ''
    }
}

function isPrivateHost(host: string): boolean {
    if (!host) return true
    if (LOOPBACK_HOSTS.has(host)) return true
    if (/^127\./.test(host)) return true
    if (/^10\./.test(host)) return true
    if (/^192\.168\./.test(host)) return true
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
    if (/^169\.254\./.test(host)) return true
    if (/^[a-z0-9_.-]+\.local$/.test(host)) return true
    return !host.includes('.') && !/^\d+\.\d+\.\d+\.\d+$/.test(host)
}

/**
 * A chat client or a model provider has to be able to fetch the link, so a base
 * URL that only resolves on this machine must not be handed out.
 */
export function isPublicBaseUrl(url: string): boolean {
    return url.startsWith('http') && !isPrivateHost(hostnameOf(url))
}

export function truncate(text: string, max = DEFAULT_TRUNCATE): string {
    if (!text) return ''
    return text.length <= max ? text : text.slice(0, max - 1) + '…'
}

export function emojiUrl(
    ctx: Context,
    config: Config,
    emoji: EmojiItem,
): string | null {
    if (!config.backendServer) return null

    const selfUrl = resolveSelfUrl(ctx, config)
    if (!isPublicBaseUrl(selfUrl)) {
        ctx.emojiluna.debug.log(
            'http',
            `外链基址 ${selfUrl || '未配置'} 不是公网可访问地址，改用内联图片；请在配置项 selfUrl 填写公网地址`,
        )
        return null
    }

    return `${selfUrl}${config.backendPath}/get/${encodeURIComponent(emoji.id)}`
}

export function emojiText(emoji: EmojiItem): string {
    const tags = emoji.tags.length ? ` #${emoji.tags.join(' #')}` : ''
    return truncate(`${emoji.name} [${emoji.category}]${tags}`, 120)
}

export async function emojiMessage(
    ctx: Context,
    config: Config,
    emoji: EmojiItem,
): Promise<h> {
    const url = emojiUrl(ctx, config, emoji)
    if (url) return h.image(url)

    const buffer = await ctx.emojiluna.readEmojiBuffer(emoji)
    if (!buffer) {
        return h.text(`表情包文件不可读: ${emoji.name} (${emoji.id})`)
    }
    return h.image(`data:${emoji.mimeType};base64,${buffer.toString('base64')}`)
}
