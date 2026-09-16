"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveSelfUrl = resolveSelfUrl;
exports.isPublicBaseUrl = isPublicBaseUrl;
exports.truncate = truncate;
exports.emojiUrl = emojiUrl;
exports.emojiText = emojiText;
exports.emojiMessage = emojiMessage;
const koishi_1 = require("koishi");
const DEFAULT_TRUNCATE = 200;
/**
 * `ctx.get` is the optional lookup: reading `ctx.server` from a scope that did not
 * declare the `server` inject makes Koishi log a service warning on every access.
 */
function resolveSelfUrl(ctx, config) {
    const server = ctx.get('server');
    return (config.selfUrl || server?.selfUrl || '').replace(/\/+$/, '');
}
const LOOPBACK_HOSTS = new Set(['localhost', '0.0.0.0', '::', '::1']);
function hostnameOf(url) {
    try {
        return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    }
    catch {
        return '';
    }
}
function isPrivateHost(host) {
    if (!host)
        return true;
    if (LOOPBACK_HOSTS.has(host))
        return true;
    if (/^127\./.test(host))
        return true;
    if (/^10\./.test(host))
        return true;
    if (/^192\.168\./.test(host))
        return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host))
        return true;
    if (/^169\.254\./.test(host))
        return true;
    if (/^[a-z0-9_.-]+\.local$/.test(host))
        return true;
    return !host.includes('.') && !/^\d+\.\d+\.\d+\.\d+$/.test(host);
}
/**
 * A chat client or a model provider has to be able to fetch the link, so a base
 * URL that only resolves on this machine must not be handed out.
 */
function isPublicBaseUrl(url) {
    return url.startsWith('http') && !isPrivateHost(hostnameOf(url));
}
function truncate(text, max = DEFAULT_TRUNCATE) {
    if (!text)
        return '';
    return text.length <= max ? text : text.slice(0, max - 1) + '…';
}
function emojiUrl(ctx, config, emoji) {
    if (!config.backendServer)
        return null;
    const selfUrl = resolveSelfUrl(ctx, config);
    if (!isPublicBaseUrl(selfUrl)) {
        ctx.emojiluna.debug.log('http', `外链基址 ${selfUrl || '未配置'} 不是公网可访问地址，改用内联图片；请在配置项 selfUrl 填写公网地址`);
        return null;
    }
    return `${selfUrl}${config.backendPath}/get/${encodeURIComponent(emoji.id)}`;
}
function emojiText(emoji) {
    const tags = emoji.tags.length ? ` #${emoji.tags.join(' #')}` : '';
    return truncate(`${emoji.name} [${emoji.category}]${tags}`, 120);
}
async function emojiMessage(ctx, config, emoji) {
    const url = emojiUrl(ctx, config, emoji);
    if (url)
        return koishi_1.h.image(url);
    const buffer = await ctx.emojiluna.readEmojiBuffer(emoji);
    if (!buffer) {
        return koishi_1.h.text(`表情包文件不可读: ${emoji.name} (${emoji.id})`);
    }
    return koishi_1.h.image(`data:${emoji.mimeType};base64,${buffer.toString('base64')}`);
}
