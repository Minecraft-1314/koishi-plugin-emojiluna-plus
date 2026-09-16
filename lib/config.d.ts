import { Schema } from 'koishi';
import { AiFilterFallback, CollectMode, DebugScopeName, GroupScope } from './types';
export declare const Config: Schema<Schemastery.ObjectS<{
    maxEmojiCount: Schema<number, number>;
    maxFileSize: Schema<number, number>;
    selfUrl: Schema<string, string>;
    storagePath: Schema<string, string>;
    categories: Schema<string[], string[]>;
    autoCategorize: Schema<boolean, boolean>;
    autoAnalyze: Schema<boolean, boolean>;
    autoCollect: Schema<boolean, boolean>;
    collectGroup: Schema<boolean, boolean>;
    collectDirect: Schema<boolean, boolean>;
    groupScope: Schema<"所有群" | "仅白名单群" | "排除黑名单群", "所有群" | "仅白名单群" | "排除黑名单群">;
    triggerWithName: Schema<boolean, boolean>;
}> | Schemastery.ObjectS<{
    model: Schema<any, any>;
}> | Schemastery.ObjectS<{
    categorizePrompt: Schema<string, string>;
    analyzePrompt: Schema<string, string>;
    imageFilterPrompt: Schema<string, string>;
    injectVariablesPrompt: Schema<string, string>;
}> | Schemastery.ObjectS<{
    injectVariables: Schema<boolean, boolean>;
    injectVariablesLimit: Schema<number, number>;
    backendServer: Schema<boolean, boolean>;
    backendPath: Schema<string, string>;
    uploadToken: Schema<string, string>;
    folderImportRoots: Schema<string[], string[]>;
}> | Schemastery.ObjectS<{
    batchSize: Schema<number, number>;
    aiConcurrency: Schema<number, number>;
    AIBatchDelay: Schema<number, number>;
    AIMaxAttempts: Schema<number, number>;
    AIRequestTimeout: Schema<number, number>;
    AIBackoffBase: Schema<number, number>;
}> | Schemastery.ObjectS<{
    minEmojiSize: Schema<number, number>;
    maxEmojiSize: Schema<number, number>;
    similarityThreshold: Schema<number, number>;
    whitelistGroups: Schema<string[], string[]>;
    blacklistGroups: Schema<string[], string[]>;
    autoCollectMode: Schema<"立即收集" | "频次达标后收集", "立即收集" | "频次达标后收集">;
    emojiFrequencyThreshold: Schema<number, number>;
    frequencyWindow: Schema<number, number>;
    minEdgePixels: Schema<number, number>;
    fetchTimeout: Schema<number, number>;
    allowLocalPaths: Schema<boolean, boolean>;
    localPathRoots: Schema<string[], string[]>;
    autoCollectQueue: Schema<number, number>;
    autoCollectQueueSize: Schema<number, number>;
    globalDayLimit: Schema<number, number>;
    autoCollectCategory: Schema<string, string>;
    autoCollectNameTemplate: Schema<string, string>;
    groupAutoCollectLimit: Schema<import("cosmokit").Dict<Schemastery.ObjectS<{
        hourLimit: Schema<number, number>;
        dayLimit: Schema<number, number>;
    }>, string>, import("cosmokit").Dict<Schemastery.ObjectT<{
        hourLimit: Schema<number, number>;
        dayLimit: Schema<number, number>;
    }>, string>>;
    enableImageTypeFilter: Schema<boolean, boolean>;
    aiFilterTimeout: Schema<number, number>;
    aiFilterFallback: Schema<"接受" | "拒绝", "接受" | "拒绝">;
    acceptedImageTypes: Schema<string[], string[]>;
}> | Schemastery.ObjectS<{
    debug: Schema<boolean, boolean>;
    debugOnly: Schema<"全部" | "自动获取" | "AI调用" | "HTTP接口" | "服务内部", "全部" | "自动获取" | "AI调用" | "HTTP接口" | "服务内部">;
    logLimit: Schema<number, number>;
}>, {
    maxEmojiCount: number;
    maxFileSize: number;
    selfUrl: string;
    storagePath: string;
    categories: string[];
    autoCategorize: boolean;
    autoAnalyze: boolean;
    autoCollect: boolean;
    collectGroup: boolean;
    collectDirect: boolean;
    groupScope: "所有群" | "仅白名单群" | "排除黑名单群";
    triggerWithName: boolean;
} & import("cosmokit").Dict & {
    model: any;
} & {
    categorizePrompt: string;
    analyzePrompt: string;
    imageFilterPrompt: string;
    injectVariablesPrompt: string;
} & {
    injectVariables: boolean;
    injectVariablesLimit: number;
    backendServer: boolean;
    backendPath: string;
    uploadToken: string;
    folderImportRoots: string[];
} & {
    batchSize: number;
    aiConcurrency: number;
    AIBatchDelay: number;
    AIMaxAttempts: number;
    AIRequestTimeout: number;
    AIBackoffBase: number;
} & {
    minEmojiSize: number;
    maxEmojiSize: number;
    similarityThreshold: number;
    whitelistGroups: string[];
    blacklistGroups: string[];
    autoCollectMode: "立即收集" | "频次达标后收集";
    emojiFrequencyThreshold: number;
    frequencyWindow: number;
    minEdgePixels: number;
    fetchTimeout: number;
    allowLocalPaths: boolean;
    localPathRoots: string[];
    autoCollectQueue: number;
    autoCollectQueueSize: number;
    globalDayLimit: number;
    autoCollectCategory: string;
    autoCollectNameTemplate: string;
    groupAutoCollectLimit: import("cosmokit").Dict<Schemastery.ObjectT<{
        hourLimit: Schema<number, number>;
        dayLimit: Schema<number, number>;
    }>, string>;
    enableImageTypeFilter: boolean;
    aiFilterTimeout: number;
    aiFilterFallback: "接受" | "拒绝";
    acceptedImageTypes: string[];
} & {
    debug: boolean;
    debugOnly: "全部" | "自动获取" | "AI调用" | "HTTP接口" | "服务内部";
    logLimit: number;
}>;
export interface Config {
    maxEmojiCount: number;
    maxFileSize: number;
    storagePath: string;
    categories: string[];
    autoCategorize: boolean;
    triggerWithName: boolean;
    autoAnalyze: boolean;
    autoCollect: boolean;
    collectGroup: boolean;
    model: string;
    selfUrl: string;
    categorizePrompt: string;
    analyzePrompt: string;
    imageFilterPrompt: string;
    injectVariablesPrompt: string;
    minEmojiSize: number;
    maxEmojiSize: number;
    similarityThreshold: number;
    whitelistGroups: string[];
    collectDirect: boolean;
    groupScope: GroupScope;
    blacklistGroups: string[];
    autoCollectMode: CollectMode;
    emojiFrequencyThreshold: number;
    frequencyWindow: number;
    minEdgePixels: number;
    fetchTimeout: number;
    allowLocalPaths: boolean;
    localPathRoots: string[];
    autoCollectQueue: number;
    autoCollectQueueSize: number;
    globalDayLimit: number;
    autoCollectCategory: string;
    autoCollectNameTemplate: string;
    aiFilterTimeout: number;
    aiFilterFallback: AiFilterFallback;
    debug: boolean;
    debugOnly: DebugScopeName;
    logLimit: number;
    injectVariables: boolean;
    injectVariablesLimit: number;
    backendServer: boolean;
    backendPath: string;
    uploadToken: string;
    folderImportRoots: string[];
    groupAutoCollectLimit: Record<string, {
        hourLimit: number;
        dayLimit: number;
    }>;
    enableImageTypeFilter: boolean;
    acceptedImageTypes: string[];
    batchSize: number;
    aiConcurrency: number;
    AIBatchDelay: number;
    AIMaxAttempts: number;
    AIRequestTimeout: number;
    AIBackoffBase: number;
}
export declare const name = "emojiluna-plus";
