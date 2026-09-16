import { Context, h, Session } from 'koishi';
export type ParseResult<T> = T | null;
export declare const tryParse: <T>(text: string) => ParseResult<T>;
export declare const extractors: ((text: string) => string)[];
export interface ImageSourceOptions {
    timeout: number;
    allowLocalPaths: boolean;
    localPathRoots: string[];
}
export type ImageSourceFailure = 'fetch-failed' | 'unsupported-format';
export type ImageSource = {
    kind: 'ok';
    buffer: Buffer;
    format: string;
    source: string;
} | {
    kind: 'rejected';
    failure: ImageSourceFailure;
    detail: string;
};
export declare function getImageRefs(element: h): string[];
export declare function describeImageRef(ref: string): string;
export declare function readImageBuffer(ctx: Context, element: h, options: ImageSourceOptions): Promise<ImageSource>;
export declare function handleImageUpload<T>(session: Session, content: string, handler: (imageData: Buffer[]) => Promise<T>): Promise<T>;
export declare function getImageType(buffer: Buffer, pure?: boolean): string;
export declare function formatFileSize(bytes: number): string;
export declare function hashBuffer(buffer: Buffer): string;
export declare function parseTags(raw?: string | null): string[];
export declare function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T>;
