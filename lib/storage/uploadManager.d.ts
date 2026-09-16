import { Context } from 'koishi';
import { Config } from '../config';
import { DebugLogger } from '../debug';
import { AITaskDetail } from '../types';
interface AIAnalysisResult {
    name: string;
    category: string;
    tags: string[];
    description?: string;
    newCategory?: string;
}
export interface AITask {
    id: string;
    emojiId: string;
    imagePath: string;
    imageHash: string;
    attempts: number;
    nextRetryAt?: number;
}
export interface AITaskProcessor {
    analyzeEmoji(imageBase64: string): Promise<AIAnalysisResult | null>;
    updateEmojiInfo(id: string, updates: Partial<{
        name: string;
        category: string;
        tags: string[];
        description: string;
    }>): Promise<boolean>;
    getEmojiById(id: string): Promise<{
        id: string;
        name: string;
        category: string;
        tags: string[];
        path: string;
    } | null>;
}
export declare class UploadManager {
    private ctx;
    private config;
    private debug;
    private emojiHashes;
    private emojiHashMap;
    private emojiIdHashMap;
    private aiResultCache;
    private _aiPaused;
    private _aiTaskQueue;
    private _processingSet;
    private _localActiveCount;
    private _aiTasksMap;
    private _isDisposed;
    private _taskProcessor;
    private _aiLoopStarted;
    private _lastDispatchAt;
    constructor(ctx: Context, config: Config, debug: DebugLogger);
    setTaskProcessor(processor: AITaskProcessor): void;
    loadExistingHashes(): Promise<void>;
    validateNewEmoji(imageData: Buffer, imageHash: string): Promise<string | null>;
    private get maxFileSizeBytes();
    hasHash(hash: string): boolean;
    registerEmoji(id: string, imageHash: string): void;
    forgetEmoji(id: string, imageHash?: string): void;
    getEmojiIdByHash(hash: string): string | undefined;
    prepareUploadFile(imageData: Buffer): Promise<{
        path: string;
        id: string;
        extension: string;
    }>;
    finalizeFile(sourcePath: string, destPath: string): Promise<void>;
    cleanupTempFile(tempPath?: string | null): Promise<void>;
    validateBatch(emojis: {
        buffer: Buffer;
        hash: string;
    }[]): Promise<{
        valid: boolean;
        error?: string;
    }[]>;
    cacheAIResult(hash: string, result: AIAnalysisResult): void;
    getCachedAIResult(hash: string): AIAnalysisResult | null;
    clearCache(): void;
    getCacheStats(): {
        hashCount: number;
        aiResultCacheCount: number;
    };
    queueAIAnalysis(emojiId: string, imagePath: string, imageHash: string): void;
    getAITaskStats(): {
        pending: number;
        processing: number;
        succeeded: number;
        failed: number;
        paused: boolean;
    };
    getFailedAIEmojiIds(): string[];
    getAiTasksAll(): Promise<AITaskDetail[]>;
    deleteAiTask(emojiId: string): void;
    retryAiTask(emojiId: string): Promise<void>;
    setAIPaused(paused: boolean): void;
    retryFailedTasks(): Promise<number>;
    reanalyzeBatch(ids: string[]): Promise<number>;
    private processAITask;
    startAITaskProcessor(): void;
    private aiTaskTick;
}
export {};
