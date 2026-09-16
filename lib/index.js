"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.inject = void 0;
exports.apply = apply;
const services_1 = require("./services");
const adapters_1 = require("./adapters");
const collectors_1 = require("./collectors");
const schema_1 = require("koishi-plugin-chatluna/utils/schema");
function apply(ctx, config) {
    ctx.plugin(services_1.EmojiLunaService, config);
    ctx.on('ready', () => {
        ctx.inject(['emojiluna'], (ctx) => {
            const emojiluna = ctx.emojiluna;
            const autoCollector = new collectors_1.AutoCollector(ctx, config, emojiluna.debug);
            emojiluna.autoCollector = autoCollector;
            (0, adapters_1.applyCommands)(ctx, config, autoCollector);
            (0, adapters_1.applyBackend)(ctx, config);
            ctx.effect(() => () => autoCollector.dispose());
            autoCollector.start();
        });
        (0, schema_1.modelSchema)(ctx);
    });
}
__exportStar(require("./config"), exports);
__exportStar(require("./types"), exports);
exports.inject = ['chatluna', 'database'];
