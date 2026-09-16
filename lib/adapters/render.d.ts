import { Context, h } from 'koishi';
import { Config } from '../config';
import { EmojiItem } from '../types';
/**
 * `ctx.get` is the optional lookup: reading `ctx.server` from a scope that did not
 * declare the `server` inject makes Koishi log a service warning on every access.
 */
export declare function resolveSelfUrl(ctx: Context, config: Config): string;
/**
 * A chat client or a model provider has to be able to fetch the link, so a base
 * URL that only resolves on this machine must not be handed out.
 */
export declare function isPublicBaseUrl(url: string): boolean;
export declare function truncate(text: string, max?: number): string;
export declare function emojiUrl(ctx: Context, config: Config, emoji: EmojiItem): string | null;
export declare function emojiText(emoji: EmojiItem): string;
export declare function emojiMessage(ctx: Context, config: Config, emoji: EmojiItem): Promise<h>;
