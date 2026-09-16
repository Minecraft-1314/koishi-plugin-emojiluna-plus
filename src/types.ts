export interface EmojiItem {
    id: string
    name: string
    category: string
    path: string
    size: number
    mimeType: string
    createdAt: Date
    tags: string[]
    description?: string
}

export interface Category {
    id: string
    name: string
    description?: string
    emojiCount: number
    createdAt: Date
}

export interface EmojiSearchOptions {
    keyword?: string
    category?: string
    tags?: string[]
    limit?: number
    offset?: number
}

export interface CategorySearchOptions {
    keyword?: string
    limit?: number
    offset?: number
}

export interface TagInfo {
    name: string
    usage: number
}

export interface TagSearchOptions {
    keyword?: string
    limit?: number
    offset?: number
}

export interface PaginatedResult<T> {
    items: T[]
    total: number
    limit: number
    offset: number
}

export interface EmojiAddOptions {
    name: string
    category?: string
    tags?: string[]
    description?: string
    imageData?: string
}

export interface AICategorizeResult {
    category: string
    confidence: number
    reason: string
    newCategory?: string
}

export interface AIAnalyzeResult {
    name: string
    category: string
    tags: string[]
    description: string
    newCategory?: string
}

export interface AITaskDetail {
    id: string
    emojiId: string
    name?: string
    status: 'pending' | 'processing' | 'succeeded' | 'failed'
    error?: string
    createdAt: number
}

export interface FolderImportOptions {
    folderPath: string
    useSubfoldersAsCategories: boolean
    defaultCategory?: string
    recursive: boolean
    aiAnalysis: boolean
    skipExisting: boolean
}

export interface FolderImportResult {
    success: boolean
    imported: number
    skipped: number
    failed: number
    errors: string[]
    importedEmojis: EmojiItem[]
}

export interface FolderScanResult {
    folderPath: string
    files: ScannedFile[]
    subfolders: string[]
    totalFiles: number
}

export interface ScannedFile {
    path: string
    name: string
    category: string
    size: number
}

export type ImageContentType =
    | 'emoji'
    | 'sticker'
    | 'meme'
    | 'comic'
    | 'anime'
    | 'pet'
    | 'food'
    | 'scenery'
    | 'selfie'
    | 'screenshot_system'
    | 'screenshot_game'
    | 'screenshot_chat'
    | 'screenshot_video'
    | 'screenshot_web'
    | 'photo_people'
    | 'photo_product'
    | 'artwork'
    | 'text_only'
    | 'qrcode'
    | 'advertisement'
    | 'document'
    | 'diagram'
    | 'news'
    | 'logo'
    | 'nsfw'
    | 'low_quality'
    | 'other'

export const IMAGE_CONTENT_TYPES: {
    type: ImageContentType
    label: string
    description: string
}[] = [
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
]

export const DEFAULT_ACCEPTED_IMAGE_TYPES: ImageContentType[] = [
    'emoji',
    'sticker',
    'meme',
    'comic',
    'anime',
    'pet',
    'artwork'
]

export const GROUP_SCOPES = {
    all: '所有群',
    whitelist: '仅白名单群',
    blacklist: '排除黑名单群',
} as const

export const DEFAULT_COLLECT_LIMITS = {
    hour: 20,
    day: 100,
} as const

export const MAX_EMOJI_NAME_LENGTH = 64

export const COLLECT_MODES = {
    instant: '立即收集',
    frequency: '频次达标后收集',
} as const

export const AI_FILTER_FALLBACKS = {
    accept: '接受',
    reject: '拒绝',
} as const

export const DEBUG_SCOPES = {
    all: '全部',
    collect: '自动获取',
    ai: 'AI调用',
    http: 'HTTP接口',
    service: '服务内部',
} as const

export type GroupScope = (typeof GROUP_SCOPES)[keyof typeof GROUP_SCOPES]
export type CollectMode = (typeof COLLECT_MODES)[keyof typeof COLLECT_MODES]
export type AiFilterFallback =
    (typeof AI_FILTER_FALLBACKS)[keyof typeof AI_FILTER_FALLBACKS]
export type DebugScopeName = (typeof DEBUG_SCOPES)[keyof typeof DEBUG_SCOPES]

export const IMAGE_TYPE_LABELS = IMAGE_CONTENT_TYPES.reduce(
    (labels, item) => {
        labels[item.type] = item.label
        return labels
    },
    {} as Record<ImageContentType, string>
)

export interface AIImageFilterResult {
    imageType: ImageContentType
    isAcceptable: boolean
    confidence: number
    reason: string
}

declare module '@koishijs/console' {
    interface Events {
        'emojiluna/getEmojiList': (
            options?: EmojiSearchOptions
        ) => Promise<EmojiItem[]>
        'emojiluna/getEmojiPage': (
            options?: EmojiSearchOptions
        ) => Promise<PaginatedResult<EmojiItem>>
        'emojiluna/searchEmoji': (keyword: string) => Promise<EmojiItem[]>
        'emojiluna/getCategories': () => Promise<Category[]>
        'emojiluna/getCategoriesPage': (
            options?: CategorySearchOptions
        ) => Promise<PaginatedResult<Category>>
        'emojiluna/getAllTags': () => Promise<string[]>
        'emojiluna/getTagsPage': (
            options?: TagSearchOptions
        ) => Promise<PaginatedResult<TagInfo>>
        'emojiluna/updateEmojiName': (
            id: string,
            name: string
        ) => Promise<boolean>
        'emojiluna/updateEmojiTags': (
            id: string,
            tags: string[]
        ) => Promise<boolean>
        'emojiluna/updateEmojiCategory': (
            id: string,
            category: string
        ) => Promise<boolean>
        'emojiluna/deleteEmoji': (id: string) => Promise<boolean>
        'emojiluna/addCategory': (
            name: string,
            description: string
        ) => Promise<Category>
        'emojiluna/deleteCategory': (id: string) => Promise<boolean>
        'emojiluna/cleanupEmptyCategories': () => Promise<number>
        'emojiluna/cleanupEmptyTags': () => Promise<number>
        'emojiluna/addEmoji': (emojiData: EmojiAddOptions) => Promise<EmojiItem>
        'emojiluna/getBaseUrl': () => Promise<string>
        'emojiluna/getUploadToken': () => Promise<string>
        'emojiluna/analyzeEmoji': (emojiId: string) => Promise<{
            success: boolean
            updates?: string[]
            result?: AIAnalyzeResult
            oldData?: {
                name: string
                category: string
                tags: string[]
            }
            newData?: {
                name: string
                category: string
                tags: string[]
                description: string
            }
            message?: string
        }>
        'emojiluna/addEmojis': (
            emojis: EmojiAddOptions[],
            aiAnalysis: boolean
        ) => Promise<EmojiItem[]>
        'emojiluna/getAiTasksAll': () => Promise<AITaskDetail[]>
        'emojiluna/deleteAiTask': (emojiId: string) => Promise<void>
        'emojiluna/retryAiTask': (emojiId: string) => Promise<void>
        'emojiluna/scanFolder': (
            folderPath: string
        ) => Promise<FolderScanResult>
        'emojiluna/importFromFolder': (
            options: FolderImportOptions
        ) => Promise<FolderImportResult>
    }
}
