"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IMAGE_TYPE_LABELS = exports.DEBUG_SCOPES = exports.AI_FILTER_FALLBACKS = exports.COLLECT_MODES = exports.MAX_EMOJI_NAME_LENGTH = exports.DEFAULT_COLLECT_LIMITS = exports.GROUP_SCOPES = exports.DEFAULT_ACCEPTED_IMAGE_TYPES = exports.IMAGE_CONTENT_TYPES = void 0;
exports.IMAGE_CONTENT_TYPES = [
    {
        type: 'emoji',
        label: '表情包',
        description: '经典表情包，带有情感表达的图片'
    },
    {
        type: 'sticker',
        label: '贴纸',
        description: '可爱的贴纸图片，通常有透明背景'
    },
    { type: 'meme', label: '梗图', description: '网络流行梗图，带有幽默元素' },
    { type: 'comic', label: '漫画', description: '漫画截图或四格漫画' },
    {
        type: 'anime',
        label: '动漫图片',
        description: '动漫截图或二次元风格图片'
    },
    { type: 'pet', label: '宠物图片', description: '猫狗等宠物的可爱图片' },
    { type: 'food', label: '美食图片', description: '食物或饮品的图片' },
    { type: 'scenery', label: '风景图片', description: '自然风景或城市风景' },
    { type: 'selfie', label: '自拍照', description: '个人自拍照片' },
    {
        type: 'screenshot_system',
        label: '系统截图',
        description: '操作系统或软件界面截图'
    },
    { type: 'screenshot_game', label: '游戏截图', description: '游戏画面截图' },
    { type: 'screenshot_chat', label: '聊天截图', description: '聊天记录截图' },
    {
        type: 'screenshot_video',
        label: '视频截图',
        description: '视频播放器截图'
    },
    { type: 'screenshot_web', label: '网页截图', description: '网页内容截图' },
    { type: 'photo_people', label: '人物照片', description: '普通人物照片' },
    { type: 'photo_product', label: '商品图片', description: '商品展示图片' },
    { type: 'artwork', label: '艺术作品', description: '绘画、插画等艺术作品' },
    { type: 'text_only', label: '纯文字图片', description: '只包含文字的图片' },
    { type: 'qrcode', label: '二维码', description: '二维码或条形码图片' },
    { type: 'advertisement', label: '广告图片', description: '广告或营销图片' },
    { type: 'document', label: '文档截图', description: '文档、PDF等截图' },
    { type: 'diagram', label: '图表', description: '图表、流程图、思维导图' },
    { type: 'news', label: '新闻截图', description: '新闻文章截图' },
    { type: 'logo', label: 'Logo图标', description: 'Logo、图标或品牌标识' },
    {
        type: 'nsfw',
        label: '不适宜内容',
        description: '成人或不适宜公开的内容'
    },
    {
        type: 'low_quality',
        label: '低质量图片',
        description: '模糊、损坏或质量很差的图片'
    },
    { type: 'other', label: '其他', description: '无法归类的其他图片' }
];
exports.DEFAULT_ACCEPTED_IMAGE_TYPES = [
    'emoji',
    'sticker',
    'meme',
    'comic',
    'anime',
    'pet',
    'artwork'
];
exports.GROUP_SCOPES = {
    all: '所有群',
    whitelist: '仅白名单群',
    blacklist: '排除黑名单群',
};
exports.DEFAULT_COLLECT_LIMITS = {
    hour: 20,
    day: 100,
};
exports.MAX_EMOJI_NAME_LENGTH = 64;
exports.COLLECT_MODES = {
    instant: '立即收集',
    frequency: '频次达标后收集',
};
exports.AI_FILTER_FALLBACKS = {
    accept: '接受',
    reject: '拒绝',
};
exports.DEBUG_SCOPES = {
    all: '全部',
    collect: '自动获取',
    ai: 'AI调用',
    http: 'HTTP接口',
    service: '服务内部',
};
exports.IMAGE_TYPE_LABELS = exports.IMAGE_CONTENT_TYPES.reduce((labels, item) => {
    labels[item.type] = item.label;
    return labels;
}, {});
