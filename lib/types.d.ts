export interface EmojiItem {
    id: string;
    name: string;
    category: string;
    path: string;
    size: number;
    mimeType: string;
    createdAt: Date;
    tags: string[];
    description?: string;
}
export interface Category {
    id: string;
    name: string;
    description?: string;
    emojiCount: number;
    createdAt: Date;
}
export interface EmojiSearchOptions {
    keyword?: string;
    category?: string;
    tags?: string[];
    limit?: number;
    offset?: number;
}
export interface CategorySearchOptions {
    keyword?: string;
    limit?: number;
    offset?: number;
}
export interface TagInfo {
    name: string;
    usage: number;
}
export interface TagSearchOptions {
    keyword?: string;
    limit?: number;
    offset?: number;
}
export interface PaginatedResult<T> {
    items: T[];
    total: number;
    limit: number;
    offset: number;
}
export interface EmojiAddOptions {
    name: string;
    category?: string;
    tags?: string[];
    description?: string;
    imageData?: string;
}
export interface AICategorizeResult {
    category: string;
    confidence: number;
    reason: string;
    newCategory?: string;
}
export interface AIAnalyzeResult {
    name: string;
    category: string;
    tags: string[];
    description: string;
    newCategory?: string;
}
export interface AITaskDetail {
    id: string;
    emojiId: string;
    name?: string;
    status: 'pending' | 'processing' | 'succeeded' | 'failed';
    error?: string;
    createdAt: number;
}
export interface FolderImportOptions {
    folderPath: string;
    useSubfoldersAsCategories: boolean;
    defaultCategory?: string;
    recursive: boolean;
    aiAnalysis: boolean;
    skipExisting: boolean;
}
export interface FolderImportResult {
    success: boolean;
    imported: number;
    skipped: number;
    failed: number;
    errors: string[];
    importedEmojis: EmojiItem[];
}
export interface FolderScanResult {
    folderPath: string;
    files: ScannedFile[];
    subfolders: string[];
    totalFiles: number;
}
export interface ScannedFile {
    path: string;
    name: string;
    category: string;
    size: number;
}
export type ImageContentType = 'emoji' | 'sticker' | 'meme' | 'comic' | 'anime' | 'pet' | 'food' | 'scenery' | 'selfie' | 'screenshot_system' | 'screenshot_game' | 'screenshot_chat' | 'screenshot_video' | 'screenshot_web' | 'photo_people' | 'photo_product' | 'artwork' | 'text_only' | 'qrcode' | 'advertisement' | 'document' | 'diagram' | 'news' | 'logo' | 'nsfw' | 'low_quality' | 'other';
export declare const IMAGE_CONTENT_TYPES: {
    type: ImageContentType;
    label: string;
    description: string;
}[];
export declare const DEFAULT_ACCEPTED_IMAGE_TYPES: ImageContentType[];
export declare const GROUP_SCOPES: {
    readonly all: "所有群";
    readonly whitelist: "仅白名单群";
    readonly blacklist: "排除黑名单群";
};
export declare const DEFAULT_COLLECT_LIMITS: {
    readonly hour: 20;
    readonly day: 100;
};
export declare const MAX_EMOJI_NAME_LENGTH = 64;
export declare const COLLECT_MODES: {
    readonly instant: "立即收集";
    readonly frequency: "频次达标后收集";
};
export declare const AI_FILTER_FALLBACKS: {
    readonly accept: "接受";
    readonly reject: "拒绝";
};
export declare const DEBUG_SCOPES: {
    readonly all: "全部";
    readonly collect: "自动获取";
    readonly ai: "AI调用";
    readonly http: "HTTP接口";
    readonly service: "服务内部";
};
export type GroupScope = (typeof GROUP_SCOPES)[keyof typeof GROUP_SCOPES];
export type CollectMode = (typeof COLLECT_MODES)[keyof typeof COLLECT_MODES];
export type AiFilterFallback = (typeof AI_FILTER_FALLBACKS)[keyof typeof AI_FILTER_FALLBACKS];
export type DebugScopeName = (typeof DEBUG_SCOPES)[keyof typeof DEBUG_SCOPES];
export declare const IMAGE_TYPE_LABELS: Record<ImageContentType, string>;
export interface AIImageFilterResult {
    imageType: ImageContentType;
    isAcceptable: boolean;
    confidence: number;
    reason: string;
}
declare module '@koishijs/console' {
    interface Events {
        'emojiluna/getEmojiList': (options?: EmojiSearchOptions) => Promise<EmojiItem[]>;
        'emojiluna/getEmojiPage': (options?: EmojiSearchOptions) => Promise<PaginatedResult<EmojiItem>>;
        'emojiluna/searchEmoji': (keyword: string) => Promise<EmojiItem[]>;
        'emojiluna/getCategories': () => Promise<Category[]>;
        'emojiluna/getCategoriesPage': (options?: CategorySearchOptions) => Promise<PaginatedResult<Category>>;
        'emojiluna/getAllTags': () => Promise<string[]>;
        'emojiluna/getTagsPage': (options?: TagSearchOptions) => Promise<PaginatedResult<TagInfo>>;
        'emojiluna/updateEmojiName': (id: string, name: string) => Promise<boolean>;
        'emojiluna/updateEmojiTags': (id: string, tags: string[]) => Promise<boolean>;
        'emojiluna/updateEmojiCategory': (id: string, category: string) => Promise<boolean>;
        'emojiluna/deleteEmoji': (id: string) => Promise<boolean>;
        'emojiluna/addCategory': (name: string, description: string) => Promise<Category>;
        'emojiluna/deleteCategory': (id: string) => Promise<boolean>;
        'emojiluna/cleanupEmptyCategories': () => Promise<number>;
        'emojiluna/cleanupEmptyTags': () => Promise<number>;
        'emojiluna/addEmoji': (emojiData: EmojiAddOptions) => Promise<EmojiItem>;
        'emojiluna/getBaseUrl': () => Promise<string>;
        'emojiluna/getUploadToken': () => Promise<string>;
        'emojiluna/analyzeEmoji': (emojiId: string) => Promise<{
            success: boolean;
            updates?: string[];
            result?: AIAnalyzeResult;
            oldData?: {
                name: string;
                category: string;
                tags: string[];
            };
            newData?: {
                name: string;
                category: string;
                tags: string[];
                description: string;
            };
            message?: string;
        }>;
        'emojiluna/addEmojis': (emojis: EmojiAddOptions[], aiAnalysis: boolean) => Promise<EmojiItem[]>;
        'emojiluna/getAiTasksAll': () => Promise<AITaskDetail[]>;
        'emojiluna/deleteAiTask': (emojiId: string) => Promise<void>;
        'emojiluna/retryAiTask': (emojiId: string) => Promise<void>;
        'emojiluna/scanFolder': (folderPath: string) => Promise<FolderScanResult>;
        'emojiluna/importFromFolder': (options: FolderImportOptions) => Promise<FolderImportResult>;
    }
}
