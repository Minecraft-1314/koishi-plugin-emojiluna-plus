"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.applyBackend = applyBackend;
const chatlunaIntegration_1 = require("./chatlunaIntegration");
const consoleListeners_1 = require("./consoleListeners");
const restApi_1 = require("./restApi");
async function applyBackend(ctx, config) {
    (0, chatlunaIntegration_1.applyChatlunaIntegration)(ctx, config);
    (0, consoleListeners_1.applyConsoleListeners)(ctx, config);
    (0, restApi_1.applyRestApi)(ctx, config);
}
