"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.applyConsoleListeners = applyConsoleListeners;
const types_1 = require("../types");
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
const render_1 = require("./render");
const DIRECT_EVENTS = {
    'emojiluna/getEmojiList': 'getEmojiList',
    'emojiluna/getEmojiPage': 'getEmojiPage',
    'emojiluna/searchEmoji': 'searchEmoji',
    'emojiluna/getCategories': 'getCategories',
    'emojiluna/getCategoriesPage': 'getCategoriesPage',
    'emojiluna/getAllTags': 'getAllTags',
    'emojiluna/getTagsPage': 'getTagsPage',
    'emojiluna/updateEmojiName': 'updateEmojiName',
    'emojiluna/updateEmojiTags': 'updateEmojiTags',
    'emojiluna/updateEmojiCategory': 'updateEmojiCategory',
    'emojiluna/deleteEmoji': 'deleteEmoji',
    'emojiluna/addCategory': 'addCategory',
    'emojiluna/deleteCategory': 'deleteCategory',
    'emojiluna/cleanupEmptyCategories': 'cleanupEmptyCategories',
    'emojiluna/cleanupEmptyTags': 'cleanupEmptyTags',
    'emojiluna/getAiTaskStats': 'getAiTaskStats',
    'emojiluna/getFailedAiEmojiIds': 'getFailedAiEmojiIds',
    'emojiluna/retryFailedTasks': 'retryFailedTasks',
    'emojiluna/getAiTasksAll': 'getAiTasksAll',
    'emojiluna/setAiPaused': 'setAiPaused',
    'emojiluna/reanalyzeBatch': 'reanalyzeBatch',
    'emojiluna/deleteAiTask': 'deleteAiTask',
    'emojiluna/retryAiTask': 'retryAiTask',
};
const MAX_REQUESTED_EMOJI_NAME = types_1.MAX_EMOJI_NAME_LENGTH;
function resolveClientRoot(fromDir) {
    let current = fromDir;
    for (let depth = 0; depth < 5; depth++) {
        if (fs_1.default.existsSync(path_1.default.join(current, 'package.json')) &&
            fs_1.default.existsSync(path_1.default.join(current, 'dist'))) {
            return current;
        }
        const parent = path_1.default.dirname(current);
        if (parent === current)
            break;
        current = parent;
    }
    return path_1.default.resolve(fromDir, '..', '..');
}
function applyConsoleListeners(ctx, config) {
    ctx.inject(['console', 'emojiluna'], (ctx) => {
        void registerListeners(ctx, config);
    });
}
async function registerListeners(ctx, config) {
    const emojiluna = ctx.emojiluna;
    const invoke = emojiluna;
    await emojiluna.ready;
    const clientRoot = resolveClientRoot(__dirname);
    ctx.console.addEntry({
        dev: path_1.default.join(clientRoot, 'client', 'index.ts'),
        prod: path_1.default.join(clientRoot, 'dist'),
    });
    for (const [event, method] of Object.entries(DIRECT_EVENTS)) {
        const handler = invoke[method];
        if (typeof handler !== 'function') {
            emojiluna.debug.log('service', `控制台事件目标方法缺失，已跳过注册: ${event} -> ${method}`);
            continue;
        }
        ctx.console.addListener(event, 
        // Koishi invokes listeners with its own `this`, so the service
        // receiver has to be bound explicitly before handing the method over.
        handler.bind(emojiluna));
    }
    ctx.console.addListener('emojiluna/getBaseUrl', async () => {
        const selfUrl = (0, render_1.resolveSelfUrl)(ctx, config);
        return selfUrl ? `${selfUrl}${config.backendPath}` : '';
    });
    ctx.console.addListener('emojiluna/getUploadToken', async () => {
        return emojiluna.uploadToken;
    });
    ctx.console.addListener('emojiluna/getEmojiCount', async (options) => {
        const list = await emojiluna.getEmojiList(options ?? {});
        return list.length;
    });
    ctx.console.addListener('emojiluna/addEmoji', async (emojiData) => {
        const buffer = decodeImagePayload(emojiData);
        return await emojiluna.addEmoji({
            name: normalizeName(emojiData.name),
            category: emojiData.category || config.autoCollectCategory,
            tags: emojiData.tags ?? [],
        }, buffer);
    });
    ctx.console.addListener('emojiluna/addEmojis', async (emojis, aiAnalysis) => {
        if (!Array.isArray(emojis) || !emojis.length) {
            throw new Error('表情包数据数组为必填项');
        }
        const payloads = emojis.map((item) => ({
            options: {
                name: normalizeName(item.name),
                category: item.category || config.autoCollectCategory,
                tags: item.tags ?? [],
            },
            buffer: decodeImagePayload(item),
        }));
        return await emojiluna.addEmojis(payloads, aiAnalysis);
    });
    ctx.console.addListener('emojiluna/analyzeEmoji', async (id) => {
        const emoji = await emojiluna.getEmojiById(id);
        if (!emoji)
            throw new Error('表情包不存在');
        const imageBuffer = await emojiluna.readEmojiBuffer(emoji);
        if (!imageBuffer)
            throw new Error('表情包文件读取失败');
        const result = await emojiluna.analyzeEmoji(imageBuffer.toString('base64'));
        if (!result)
            return { success: false, message: 'AI分析未返回结果，请检查模型或开启 debug' };
        const oldData = {
            name: emoji.name,
            category: emoji.category,
            tags: [...emoji.tags],
        };
        const updates = [];
        const nextTags = normalizeTags(result.tags, emoji.tags);
        if (result.category && result.category !== emoji.category) {
            await emojiluna.updateEmojiCategory(id, result.category);
            updates.push(`分类: ${emoji.category} → ${result.category}`);
        }
        if (nextTags.join(',') !== oldData.tags.join(',')) {
            await emojiluna.updateEmojiTags(id, nextTags);
            updates.push(`标签: [${oldData.tags.join(', ')}] → [${nextTags.join(', ')}]`);
        }
        emojiluna.debug.log('ai', `手动分析 ${id} 完成`, { updates, result });
        return {
            success: true,
            updates,
            result,
            oldData,
            newData: {
                name: result.name,
                category: result.category,
                tags: nextTags,
                description: result.description,
            },
        };
    });
    ctx.console.addListener('emojiluna/scanFolder', async (folderPath) => {
        assertFolderAllowed(ctx, config, folderPath);
        return await emojiluna.scanFolder(folderPath);
    });
    ctx.console.addListener('emojiluna/importFromFolder', async (options) => {
        assertFolderAllowed(ctx, config, options?.folderPath);
        emojiluna.debug.log('service', `控制台导入目录 ${options?.folderPath}`, options);
        return await emojiluna.importFromFolder(options);
    });
}
function normalizeName(name) {
    const value = (name ?? '').trim();
    if (!value)
        throw new Error('表情包名称为必填项');
    return value.slice(0, MAX_REQUESTED_EMOJI_NAME);
}
function normalizeTags(next, current) {
    const merged = [...new Set([...(current ?? []), ...(next ?? [])])];
    return merged.map((tag) => tag.trim()).filter(Boolean);
}
function decodeImagePayload(emojiData) {
    if (!emojiData?.imageData) {
        throw new Error('图片数据为必填项');
    }
    const buffer = Buffer.from(emojiData.imageData, 'base64');
    if (!buffer.length)
        throw new Error('图片数据为空或不是合法的 base64');
    return buffer;
}
function assertFolderAllowed(ctx, config, folderPath) {
    if (!folderPath?.trim())
        throw new Error('文件夹路径不能为空');
    const roots = config.folderImportRoots ?? [];
    if (!roots.length)
        return;
    const resolved = path_1.default.resolve(folderPath).toLowerCase();
    const allowed = roots.some((root) => {
        if (!root?.trim())
            return false;
        const prefix = path_1.default.resolve(root).toLowerCase().replace(/[\\/]+$/, '');
        return resolved === prefix || resolved.startsWith(prefix + path_1.default.sep);
    });
    if (!allowed) {
        ctx.emojiluna.debug.log('service', `拒绝访问目录 ${folderPath}（不在允许列表内）`);
        throw new Error('该目录不在 folderImportRoots 允许范围内');
    }
}
