"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractors = exports.tryParse = void 0;
exports.getImageRefs = getImageRefs;
exports.describeImageRef = describeImageRef;
exports.readImageBuffer = readImageBuffer;
exports.handleImageUpload = handleImageUpload;
exports.getImageType = getImageType;
exports.formatFileSize = formatFileSize;
exports.hashBuffer = hashBuffer;
exports.parseTags = parseTags;
exports.withTimeout = withTimeout;
const koishi_1 = require("koishi");
const crypto_1 = require("crypto");
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const url_1 = require("url");
const image_1 = require("./image");
const REF_ATTRS = ['url', 'src', 'file', 'path'];
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const tryParse = (text) => {
    try {
        return JSON.parse(text.trim());
    }
    catch {
        return null;
    }
};
exports.tryParse = tryParse;
exports.extractors = [
    (text) => text.trim(),
    (text) => text.replace(/```(?:json|JSON)?\s*/g, '').replace(/```\s*$/g, ''),
    (text) => {
        const start = text.indexOf('{'), end = text.lastIndexOf('}');
        return start !== -1 && end !== -1 && start < end
            ? text.substring(start, end + 1)
            : text;
    },
    (text) => {
        const start = text.indexOf('{');
        if (start === -1)
            return text;
        let count = 0, end = -1;
        for (let i = start; i < text.length; i++) {
            if (text[i] === '{')
                count++;
            else if (text[i] === '}' && --count === 0) {
                end = i;
                break;
            }
        }
        return end !== -1 ? text.substring(start, end + 1) : text;
    }
];
function getImageRefs(element) {
    const refs = [];
    for (const attr of REF_ATTRS) {
        const value = element.attrs?.[attr];
        if (typeof value === 'string' && value.trim() && !refs.includes(value))
            refs.push(value.trim());
    }
    return refs;
}
function isHttpUrl(ref) {
    return /^https?:\/\//i.test(ref);
}
function isLocalPath(ref) {
    return (/^[a-zA-Z]:[\\/]/.test(ref) ||
        ref.startsWith('\\\\') ||
        ref.startsWith('/'));
}
function toFilePath(ref) {
    const stripped = ref.replace(/^file:\/\//i, '');
    if (/^file:\/\//i.test(ref)) {
        try {
            return (0, url_1.fileURLToPath)(ref);
        }
        catch {
            return stripped;
        }
    }
    try {
        return decodeURIComponent(stripped);
    }
    catch {
        return stripped;
    }
}
function isWithinAllowedRoots(filePath, roots) {
    if (!roots.length)
        return true;
    const resolved = path_1.default.resolve(filePath).toLowerCase();
    return roots.some((root) => {
        if (!root?.trim())
            return false;
        const prefix = path_1.default.resolve(root).toLowerCase().replace(/[\\/]+$/, '');
        return resolved === prefix || resolved.startsWith(prefix + path_1.default.sep);
    });
}
function describeImageRef(ref) {
    if (isHttpUrl(ref)) {
        try {
            const url = new URL(ref);
            return `${url.host}${url.pathname}`;
        }
        catch {
            return ref.slice(0, 64);
        }
    }
    if (ref.startsWith('data:') || ref.startsWith('base64://')) {
        return 'inline-base64';
    }
    if (/^file:\/\//i.test(ref) || isLocalPath(ref)) {
        return path_1.default.basename(toFilePath(ref)) || ref.slice(0, 64);
    }
    return ref.slice(0, 64);
}
async function fetchHttpBuffer(ctx, url, timeout) {
    const http = ctx.get('http');
    if (!http?.get) {
        throw new Error('未加载 http 服务，无法拉取远程图片');
    }
    const data = await http.get(url, {
        responseType: 'arraybuffer',
        timeout,
        headers: { 'User-Agent': USER_AGENT },
    });
    return Buffer.from(data);
}
async function readLocalFile(filePath, options) {
    if (!isWithinAllowedRoots(filePath, options.localPathRoots))
        return null;
    const stats = await promises_1.default.stat(filePath);
    if (!stats.isFile())
        return null;
    return await promises_1.default.readFile(filePath);
}
async function readSingleRef(ctx, ref, options) {
    if (ref.startsWith('data:')) {
        const comma = ref.indexOf(',');
        if (comma < 0 || !/;base64/i.test(ref.slice(0, comma)))
            return null;
        return Buffer.from(ref.slice(comma + 1), 'base64');
    }
    if (ref.startsWith('base64://')) {
        return Buffer.from(ref.slice('base64://'.length), 'base64');
    }
    if (isHttpUrl(ref)) {
        return await fetchHttpBuffer(ctx, ref, options.timeout);
    }
    if (options.allowLocalPaths && (/^file:\/\//i.test(ref) || isLocalPath(ref))) {
        return await readLocalFile(toFilePath(ref), options);
    }
    return null;
}
async function readImageBuffer(ctx, element, options) {
    const attempts = [];
    for (const ref of getImageRefs(element)) {
        const source = describeImageRef(ref);
        try {
            const buffer = await readSingleRef(ctx, ref, options);
            if (!buffer?.length) {
                attempts.push(`${source}: 不可读`);
                continue;
            }
            const format = (0, image_1.detectImageFormat)(buffer);
            if (format === 'unknown') {
                return {
                    kind: 'rejected',
                    failure: 'unsupported-format',
                    detail: `内容不是可识别图片（${source}）`
                };
            }
            return { kind: 'ok', buffer, format, source };
        }
        catch (error) {
            attempts.push(`${source}: ${error.message}`);
        }
    }
    return {
        kind: 'rejected',
        failure: 'fetch-failed',
        detail: attempts.length
            ? attempts.join('；')
            : '图片元素没有 url / src / file / path 属性'
    };
}
async function handleImageUpload(session, content, handler) {
    const options = {
        timeout: 20000,
        allowLocalPaths: false,
        localPathRoots: []
    };
    const candidates = [
        ...session.elements,
        ...(content ? koishi_1.h.parse(content) : []),
        ...(session.quote?.elements ?? [])
    ];
    const images = [];
    for (const element of koishi_1.h.select(candidates, 'img')) {
        const result = await readImageBuffer(session.app, element, options);
        if (result.kind === 'ok') {
            images.push(result.buffer);
        }
        else {
            session.app.logger.warn(`读取图片失败: ${result.detail}`);
        }
    }
    if (images.length === 0) {
        throw new Error('没有找到图片');
    }
    return await handler(images);
}
function getImageType(buffer, pure = false) {
    const format = (0, image_1.detectImageFormat)(buffer);
    const type = format === 'unknown' ? 'jpeg' : format;
    return pure ? type : `image/${type}`;
}
function formatFileSize(bytes) {
    if (!bytes || bytes <= 0)
        return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}
function hashBuffer(buffer) {
    return (0, crypto_1.createHash)('sha256').update(buffer).digest('hex');
}
function parseTags(raw) {
    if (!raw)
        return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
            ? parsed.filter((tag) => typeof tag === 'string')
            : [];
    }
    catch {
        return [];
    }
}
async function withTimeout(promise, timeoutMs, label) {
    let timer;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(`${label}超时 ${timeoutMs}ms`)), timeoutMs);
                timer.unref?.();
            })
        ]);
    }
    finally {
        clearTimeout(timer);
    }
}
