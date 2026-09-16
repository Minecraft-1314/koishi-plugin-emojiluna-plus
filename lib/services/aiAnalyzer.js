"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AIAnalyzer = void 0;
const types_1 = require("../types");
const utils_1 = require("../utils");
const image_1 = require("../image");
const messages_1 = require("@langchain/core/messages");
const string_1 = require("koishi-plugin-chatluna/utils/string");
const count_tokens_1 = require("koishi-plugin-chatluna/llm-core/utils/count_tokens");
class AIAnalyzer {
    ctx;
    config;
    debug;
    static AI_FRAME_SAMPLES = 3;
    _model = null;
    constructor(ctx, config, debug) {
        this.ctx = ctx;
        this.config = config;
        this.debug = debug;
    }
    get model() {
        return this._model;
    }
    get hasModel() {
        return Boolean(this._model?.value);
    }
    async initialize() {
        const needsModel = this.config.autoCategorize ||
            this.config.autoAnalyze ||
            this.config.enableImageTypeFilter;
        if (!needsModel) {
            this.debug.log('ai', '未启用任何 AI 功能，跳过模型加载');
            return;
        }
        if (!this.config.model) {
            this.ctx.logger.warn('AI 功能已启用但未选择模型，请在配置项「使用的AI模型」中设置 model');
            return;
        }
        try {
            const [platform] = (0, count_tokens_1.parseRawModelName)(this.config.model);
            await this.ctx.chatluna.awaitLoadPlatform(platform);
            this._model = await this.ctx.chatluna.createChatModel(this.config.model);
            this.ctx.logger.success('AI模型加载成功');
            this.debug.log('ai', `模型加载成功: ${this.config.model}`);
        }
        catch (error) {
            this._model = null;
            this.ctx.logger.error(`AI模型加载失败: ${error.message}`);
        }
    }
    parseAIResult(result) {
        for (const extractor of utils_1.extractors) {
            const extracted = extractor(result);
            const parsed = (0, utils_1.tryParse)(extracted);
            if (parsed) {
                this.debug.log('ai', `解析成功 (${result.length} 字符)`, parsed);
                return parsed;
            }
        }
        this.ctx.logger.error(`AI结果解析失败: ${result}`);
        return null;
    }
    async callModel(prompt, imageBase64) {
        const images = await this.buildAIImages(imageBase64);
        this.debug.log('ai', `发起请求，图片帧 ${images.length} 张`, {
            model: this.config.model,
            promptLength: prompt.length,
        });
        const result = await (0, utils_1.withTimeout)(this._model.value.invoke([
            new messages_1.SystemMessage(prompt),
            new messages_1.HumanMessage({
                content: [
                    { type: 'text', text: 'Please analyze this emoji' },
                    ...images.map((image) => ({
                        type: 'image_url',
                        image_url: {
                            url: `data:${image.mimeType};base64,${image.data}`,
                            detail: 'low',
                        },
                    })),
                ],
            }),
        ]), this.config.AIRequestTimeout, 'AI 请求');
        return (0, string_1.getMessageContent)(result.content);
    }
    async invokeAI(prompt, imageBase64) {
        if (!this._model?.value)
            return null;
        return this.parseAIResult(await this.callModel(prompt, imageBase64));
    }
    async buildAIImages(imageBase64) {
        try {
            const buffer = Buffer.from(imageBase64, 'base64');
            const metadata = await (0, image_1.getImageMetadata)(buffer);
            if (metadata.frameCount <= 1) {
                return [
                    { data: imageBase64, mimeType: `image/${metadata.format}` }
                ];
            }
            const { frames, metadata: framesMetadata } = await (0, image_1.extractSampledFrames)(buffer, AIAnalyzer.AI_FRAME_SAMPLES, metadata.format);
            if (frames.length === 0) {
                return [
                    { data: imageBase64, mimeType: `image/${metadata.format}` }
                ];
            }
            return frames.map((frame) => ({
                data: frame.toString('base64'),
                mimeType: `image/${framesMetadata.format}`
            }));
        }
        catch (error) {
            this.ctx.logger.warn(`AI image preparation failed: ${error.message}`);
            return [{ data: imageBase64, mimeType: 'image/png' }];
        }
    }
    async categorize(imageBase64) {
        if (!this._model?.value || !this.config.autoCategorize)
            return null;
        try {
            const prompt = this.config.categorizePrompt.replaceAll('{categories}', this.config.categories.join(', '));
            return await this.invokeAI(prompt, imageBase64);
        }
        catch (error) {
            this.ctx.logger.error('AI categorization failed:', error);
            return null;
        }
    }
    async analyze(imageBase64) {
        if (!this._model?.value || !this.config.autoAnalyze)
            return null;
        try {
            const prompt = this.config.analyzePrompt.replaceAll('{categories}', this.config.categories.join(', '));
            return await this.invokeAI(prompt, imageBase64);
        }
        catch (error) {
            this.ctx.logger.error('AI analysis failed:', error);
            return null;
        }
    }
    async filterImageType(imageBase64) {
        if (!this._model?.value || !this.config.enableImageTypeFilter) {
            return null;
        }
        try {
            const parsedResult = await this.invokeAI(this.config.imageFilterPrompt, imageBase64);
            if (!parsedResult)
                return null;
            const isAcceptable = parsedResult.isUseful &&
                this.config.acceptedImageTypes.includes(types_1.IMAGE_TYPE_LABELS[parsedResult.imageType] ??
                    parsedResult.imageType);
            return {
                imageType: parsedResult.imageType,
                isAcceptable,
                confidence: parsedResult.confidence,
                reason: parsedResult.reason
            };
        }
        catch (error) {
            this.ctx.logger.error('AI图片类型过滤失败:', error);
            return null;
        }
    }
}
exports.AIAnalyzer = AIAnalyzer;
