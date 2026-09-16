import { Context, h, Session } from 'koishi'
import { createHash } from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { detectImageFormat } from './image'

export type ParseResult<T> = T | null

const REF_ATTRS = ['url', 'src', 'file', 'path'] as const

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

export const tryParse = <T>(text: string): ParseResult<T> => {
    try {
        return JSON.parse(text.trim())
    } catch {
        return null
    }
}

export const extractors = [
    (text: string) => text.trim(),
    (text: string) =>
        text.replace(/```(?:json|JSON)?\s*/g, '').replace(/```\s*$/g, ''),
    (text: string) => {
        const start = text.indexOf('{'),
            end = text.lastIndexOf('}')
        return start !== -1 && end !== -1 && start < end
            ? text.substring(start, end + 1)
            : text
    },
    (text: string) => {
        const start = text.indexOf('{')
        if (start === -1) return text
        let count = 0,
            end = -1
        for (let i = start; i < text.length; i++) {
            if (text[i] === '{') count++
            else if (text[i] === '}' && --count === 0) {
                end = i
                break
            }
        }
        return end !== -1 ? text.substring(start, end + 1) : text
    }
]

export interface ImageSourceOptions {
    timeout: number
    allowLocalPaths: boolean
    localPathRoots: string[]
}

export type ImageSourceFailure = 'fetch-failed' | 'unsupported-format'

export type ImageSource =
    | { kind: 'ok'; buffer: Buffer; format: string; source: string }
    | { kind: 'rejected'; failure: ImageSourceFailure; detail: string }

export function getImageRefs(element: h): string[] {
    const refs: string[] = []
    for (const attr of REF_ATTRS) {
        const value = element.attrs?.[attr]
        if (typeof value === 'string' && value.trim() && !refs.includes(value))
            refs.push(value.trim())
    }
    return refs
}

function isHttpUrl(ref: string): boolean {
    return /^https?:\/\//i.test(ref)
}

function isLocalPath(ref: string): boolean {
    return (
        /^[a-zA-Z]:[\\/]/.test(ref) ||
        ref.startsWith('\\\\') ||
        ref.startsWith('/')
    )
}

function toFilePath(ref: string): string {
    const stripped = ref.replace(/^file:\/\//i, '')
    if (/^file:\/\//i.test(ref)) {
        try {
            return fileURLToPath(ref)
        } catch {
            return stripped
        }
    }
    try {
        return decodeURIComponent(stripped)
    } catch {
        return stripped
    }
}

function isWithinAllowedRoots(filePath: string, roots: string[]): boolean {
    if (!roots.length) return true
    const resolved = path.resolve(filePath).toLowerCase()
    return roots.some((root) => {
        if (!root?.trim()) return false
        const prefix = path.resolve(root).toLowerCase().replace(/[\\/]+$/, '')
        return resolved === prefix || resolved.startsWith(prefix + path.sep)
    })
}

export function describeImageRef(ref: string): string {
    if (isHttpUrl(ref)) {
        try {
            const url = new URL(ref)
            return `${url.host}${url.pathname}`
        } catch {
            return ref.slice(0, 64)
        }
    }
    if (ref.startsWith('data:') || ref.startsWith('base64://')) {
        return 'inline-base64'
    }
    if (/^file:\/\//i.test(ref) || isLocalPath(ref)) {
        return path.basename(toFilePath(ref)) || ref.slice(0, 64)
    }
    return ref.slice(0, 64)
}

async function fetchHttpBuffer(
    ctx: Context,
    url: string,
    timeout: number
): Promise<Buffer> {
    const http = ctx.get('http') as
        | { get: (url: string, options: Record<string, unknown>) => Promise<ArrayBuffer> }
        | undefined
    if (!http?.get) {
        throw new Error('未加载 http 服务，无法拉取远程图片')
    }

    const data = await http.get(url, {
        responseType: 'arraybuffer',
        timeout,
        headers: { 'User-Agent': USER_AGENT },
    })
    return Buffer.from(data as ArrayBuffer)
}

async function readLocalFile(
    filePath: string,
    options: ImageSourceOptions
): Promise<Buffer | null> {
    if (!isWithinAllowedRoots(filePath, options.localPathRoots)) return null
    const stats = await fs.stat(filePath)
    if (!stats.isFile()) return null
    return await fs.readFile(filePath)
}

async function readSingleRef(
    ctx: Context,
    ref: string,
    options: ImageSourceOptions
): Promise<Buffer | null> {
    if (ref.startsWith('data:')) {
        const comma = ref.indexOf(',')
        if (comma < 0 || !/;base64/i.test(ref.slice(0, comma))) return null
        return Buffer.from(ref.slice(comma + 1), 'base64')
    }
    if (ref.startsWith('base64://')) {
        return Buffer.from(ref.slice('base64://'.length), 'base64')
    }
    if (isHttpUrl(ref)) {
        return await fetchHttpBuffer(ctx, ref, options.timeout)
    }
    if (options.allowLocalPaths && (/^file:\/\//i.test(ref) || isLocalPath(ref))) {
        return await readLocalFile(toFilePath(ref), options)
    }
    return null
}

export async function readImageBuffer(
    ctx: Context,
    element: h,
    options: ImageSourceOptions
): Promise<ImageSource> {
    const attempts: string[] = []

    for (const ref of getImageRefs(element)) {
        const source = describeImageRef(ref)
        try {
            const buffer = await readSingleRef(ctx, ref, options)
            if (!buffer?.length) {
                attempts.push(`${source}: 不可读`)
                continue
            }
            const format = detectImageFormat(buffer)
            if (format === 'unknown') {
                return {
                    kind: 'rejected',
                    failure: 'unsupported-format',
                    detail: `内容不是可识别图片（${source}）`
                }
            }
            return { kind: 'ok', buffer, format, source }
        } catch (error) {
            attempts.push(`${source}: ${(error as Error).message}`)
        }
    }

    return {
        kind: 'rejected',
        failure: 'fetch-failed',
        detail: attempts.length
            ? attempts.join('；')
            : '图片元素没有 url / src / file / path 属性'
    }
}

export async function handleImageUpload<T>(
    session: Session,
    content: string,
    handler: (imageData: Buffer[]) => Promise<T>
) {
    const options: ImageSourceOptions = {
        timeout: 20000,
        allowLocalPaths: false,
        localPathRoots: []
    }

    const candidates = [
        ...session.elements,
        ...(content ? h.parse(content) : []),
        ...(session.quote?.elements ?? [])
    ]

    const images: Buffer[] = []

    for (const element of h.select(candidates, 'img')) {
        const result = await readImageBuffer(session.app, element, options)
        if (result.kind === 'ok') {
            images.push(result.buffer)
        } else {
            session.app.logger.warn(`读取图片失败: ${result.detail}`)
        }
    }

    if (images.length === 0) {
        throw new Error('没有找到图片')
    }

    return await handler(images)
}

export function getImageType(buffer: Buffer, pure: boolean = false): string {
    const format = detectImageFormat(buffer)
    const type = format === 'unknown' ? 'jpeg' : format
    return pure ? type : `image/${type}`
}

export function formatFileSize(bytes: number): string {
    if (!bytes || bytes <= 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.min(
        sizes.length - 1,
        Math.floor(Math.log(bytes) / Math.log(k))
    )
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

export function hashBuffer(buffer: Buffer): string {
    return createHash('sha256').update(buffer).digest('hex')
}

export function parseTags(raw?: string | null): string[] {
    if (!raw) return []
    try {
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed)
            ? parsed.filter((tag) => typeof tag === 'string')
            : []
    } catch {
        return []
    }
}

export async function withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    label: string
): Promise<T> {
    let timer: NodeJS.Timeout
    try {
        return await Promise.race([
            promise,
            new Promise<T>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`${label}超时 ${timeoutMs}ms`)),
                    timeoutMs
                )
                timer.unref?.()
            })
        ])
    } finally {
        clearTimeout(timer!)
    }
}
