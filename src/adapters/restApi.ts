import { Context } from 'koishi'
import { Config } from '../config'
import { EmojiItem, MAX_EMOJI_NAME_LENGTH } from '../types'
import type {} from '@koishijs/plugin-server'
import fs from 'fs/promises'
import path from 'path'
import { getImageType } from '../utils'
import formidable from 'formidable'
import type { Fields, Files, File as FormidableFile } from 'formidable'

type KoaContext = Parameters<Parameters<Context['server']['get']>[2]>[0]

const UPLOAD_DIR_NAME = 'uploads'
const MAX_QUERY_LIMIT = 200
const DEFAULT_SEARCH_LIMIT = 50

function getSingleQuery(value: unknown): string | undefined {
    if (Array.isArray(value)) return value[0]
    if (typeof value === 'string') return value
    return undefined
}

function toFiniteNumber(value: unknown): number | undefined {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
}

function getPaginationParams(query: Record<string, unknown>) {
    const limit = toFiniteNumber(getSingleQuery(query.limit))
    const offset = toFiniteNumber(getSingleQuery(query.offset))
    return {
        limit:
            limit === undefined
                ? undefined
                : Math.max(1, Math.min(MAX_QUERY_LIMIT, limit)),
        offset: offset === undefined ? undefined : Math.max(0, offset),
    }
}

function firstField(fields: Fields, key: string): string | undefined {
    return getSingleQuery(fields[key])
}

function parseTagsField(raw?: string): string[] {
    if (!raw) return []
    try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
            return parsed.filter((tag): tag is string => typeof tag === 'string')
        }
    } catch {
        return raw
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean)
    }
    return []
}

function readUploadToken(koa: KoaContext): string {
    const header = (
        koa.get('x-upload-token') || koa.get('authorization') || ''
    ).toString()
    return header.startsWith('Bearer ') ? header.slice(7).trim() : header.trim()
}

function json(koa: KoaContext, body: unknown, status = 200): void {
    koa.status = status
    koa.set('Content-Type', 'application/json')
    koa.body = JSON.stringify(body)
}

async function serveImage(
    ctx: Context,
    koa: KoaContext,
    emoji: EmojiItem | null,
): Promise<void> {
    if (!emoji) {
        koa.status = 404
        koa.body = 'Emoji not found'
        return
    }

    const buffer = await ctx.emojiluna.readEmojiBuffer(emoji)
    if (!buffer) {
        koa.status = 404
        koa.body = 'Emoji file unreadable'
        return
    }

    koa.status = 200
    koa.set('Content-Type', emoji.mimeType || getImageType(buffer))
    koa.set('Content-Length', buffer.length.toString())
    koa.body = buffer
}

async function serveRandom(
    ctx: Context,
    koa: KoaContext,
    emojis: EmojiItem[],
): Promise<void> {
    if (!emojis.length) {
        koa.status = 404
        koa.body = 'No emojis available'
        return
    }
    const picked = emojis[Math.floor(Math.random() * emojis.length)]
    await serveImage(ctx, koa, picked)
}

function uploadFailureStatus(message: string): number {
    if (/已达上限/.test(message)) return 409
    if (/already exists|已存在/.test(message)) return 409
    if (/图片过大|too large|maxFileSize|File size/.test(message)) return 413
    if (/无法识别的图片格式|Invalid image/.test(message)) return 415
    return 500
}

export function applyRestApi(ctx: Context, config: Config) {
    if (!config.backendServer) return

    const debug = ctx.emojiluna.debug

    ctx.inject(['server', 'emojiluna'], async (ctx) => {
        await ctx.emojiluna.ready
        const base = config.backendPath

        ctx.server.get(`${base}/list`, async (koa) => {
            const { limit, offset } = getPaginationParams(koa.request.query)
            const tag = getSingleQuery(koa.request.query.tag)
            const emojis = await ctx.emojiluna.getEmojiList({
                keyword: getSingleQuery(koa.request.query.keyword),
                category: getSingleQuery(koa.request.query.category),
                tags: tag ? [tag] : undefined,
                limit,
                offset,
            })

            debug.log('http', `GET ${base}/list -> ${emojis.length}`)
            json(koa, emojis)
        })

        ctx.server.get(`${base}/search`, async (koa) => {
            const keyword = getSingleQuery(koa.request.query.keyword) ?? ''
            const { limit, offset } = getPaginationParams(koa.request.query)
            const matched = await ctx.emojiluna.searchEmoji(keyword)
            const from = offset ?? 0
            const emojis = matched.slice(from, limit ?? DEFAULT_SEARCH_LIMIT)

            debug.log('http', `GET ${base}/search ${keyword} -> ${emojis.length}/${matched.length}`)
            json(koa, emojis)
        })

        ctx.server.get(`${base}/categories`, async (koa) => {
            const { limit, offset } = getPaginationParams(koa.request.query)
            const page = await ctx.emojiluna.getCategoriesPage({
                keyword: getSingleQuery(koa.request.query.keyword),
                limit,
                offset,
            })

            debug.log('http', `GET ${base}/categories -> ${page.items.length}/${page.total}`)
            json(koa, page.items)
        })

        ctx.server.get(`${base}/categories/:category`, async (koa) => {
            const { category } = koa.params
            const emojis = await ctx.emojiluna.getEmojiList({ category })
            debug.log('http', `GET ${base}/categories/${category} -> ${emojis.length}`)
            await serveRandom(ctx, koa, emojis)
        })

        ctx.server.get(`${base}/tags`, async (koa) => {
            const tags = await ctx.emojiluna.getAllTags()
            debug.log('http', `GET ${base}/tags -> ${tags.length}`)
            json(koa, tags)
        })

        ctx.server.get(`${base}/tags/:tag`, async (koa) => {
            const { tag } = koa.params
            const emojis = await ctx.emojiluna.getEmojiList({ tags: [tag] })
            debug.log('http', `GET ${base}/tags/${tag} -> ${emojis.length}`)
            await serveRandom(ctx, koa, emojis)
        })

        ctx.server.get(`${base}/random`, async (koa) => {
            const emojis = await ctx.emojiluna.getEmojiList()
            debug.log('http', `GET ${base}/random from ${emojis.length} emojis`)
            await serveRandom(ctx, koa, emojis)
        })

        ctx.server.get(`${base}/get/:id`, async (koa) => {
            const { id } = koa.params
            const emoji =
                (await ctx.emojiluna.getEmojiById(id)) ??
                (await ctx.emojiluna.getEmojiByName(id))

            debug.log('http', `GET ${base}/get/${id} -> ${emoji ? emoji.id : 'miss'}`)
            await serveImage(ctx, koa, emoji)
        })

        ctx.server.post(`${base}/upload`, async (koa) => {
            if (readUploadToken(koa) !== ctx.emojiluna.uploadToken) {
                debug.log('http', 'POST upload 被拒绝：token 不匹配')
                return json(koa, { success: false, message: 'Unauthorized' }, 401)
            }

            try {
                const { fields, file } = await readUploadPayload(ctx, koa)
                if (!file?.filepath) {
                    return json(koa, { success: false, message: 'No file uploaded' }, 400)
                }

                const requestedName =
                    firstField(fields, 'name') ||
                    file.originalFilename?.replace(/\.[^/.]+$/, '') ||
                    'uploaded'
                const emoji = await ctx.emojiluna.addEmoji(
                    {
                        name: requestedName.slice(0, MAX_EMOJI_NAME_LENGTH),
                        category: firstField(fields, 'category'),
                        tags: parseTagsField(firstField(fields, 'tags')),
                    },
                    { path: file.filepath },
                    firstField(fields, 'aiAnalysis') === 'true'
                )

                debug.log('http', `POST upload -> ${emoji.id}`)
                return json(koa, { success: true, emoji })
            } catch (error) {
                const message = (error as Error).message ?? String(error)
                ctx.logger.error(`Upload endpoint error: ${message}`)
                debug.log('http', `POST upload 失败: ${message}`)
                return json(
                    koa,
                    { success: false, message },
                    uploadFailureStatus(message)
                )
            }
        })
    })
}

async function readUploadPayload(
    ctx: Context,
    koa: KoaContext,
): Promise<{ fields: Fields; file: FormidableFile | null }> {
    const request = koa.request as typeof koa.request & {
        body?: Fields
        files?: Files
    }

    if (request.files) {
        const file = request.files.file
        return {
            fields: request.body ?? {},
            file: Array.isArray(file) ? file[0] : (file as FormidableFile),
        }
    }

    const uploadDir = path.join(ctx.emojiluna.storageDir, UPLOAD_DIR_NAME)
    await fs.mkdir(uploadDir, { recursive: true })

    const form = formidable({
        uploadDir,
        keepExtensions: true,
        maxFileSize:
            (ctx.emojiluna.config.maxFileSize || ctx.emojiluna.config.maxEmojiSize) *
            1024 * 1024,
        multiples: false,
    })

    const [fields, files] = await new Promise<[Fields, Files]>((settle, fail) => {
        form.parse(koa.req, (error, parsedFields, parsedFiles) => {
            if (error) return fail(error)
            settle([parsedFields, parsedFiles])
        })
    })

    const file = files.file
    return { fields, file: (Array.isArray(file) ? file[0] : file) as FormidableFile }
}
