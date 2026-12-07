/* tslint:disable */
/* eslint-disable */

/**
 * Pre-indexed stateful search engine designed for 200,000+ messages
 */
export class TranscriptSearchEngine {
    free(): void;
    [Symbol.dispose](): void;
    static from_packed(contents_bytes: Uint8Array | number[], contents_lens: Uint32Array | number[], sender_ids_in: Uint32Array | number[], unique_senders: string[], has_media_in: Uint8Array | number[]): TranscriptSearchEngine;
    static from_packed_joined(joined_bytes: Uint8Array | number[], sender_ids_in: Uint32Array | number[], unique_senders: string[], has_media_in: Uint8Array | number[]): TranscriptSearchEngine;
    has_raw(): boolean;
    constructor(messages_val: any);
    populate_raw(contents_bytes: Uint8Array | number[], contents_lens: Uint32Array | number[]): void;
    populate_raw_joined(joined_bytes: Uint8Array | number[]): void;
    /**
     * Fast search returning all matched indices
     */
    search(query: string, options_val: any): Uint32Array;
    /**
     * Bounded search returning [total_hits, idx_0, idx_1, ...] with at most `limit` indices.
     * Eliminates multi-hundred-thousand element array allocations on short/broad queries.
     */
    search_limited(query: string, options_val: any, limit: number): Uint32Array;
    readonly size: number;
}

export function analyze_vocabulary(messages_val: any): any;

export function analyze_vocabulary_packed(contents_bytes: Uint8Array | number[], contents_lens: Uint32Array | number[]): any;

export function calculate_conversation_stats(messages_val: any, participants_val: any): any;

export function calculate_conversation_stats_packed(timestamps: Float64Array | number[], sender_ids: Uint32Array | number[], unique_senders: string[], contents_bytes: Uint8Array | number[], contents_lens: Uint32Array | number[], participants: string[], tz_offset_minutes: number, has_dst: boolean): any;

export function fix_encoding(input: string): string;

export function fix_encoding_batch(inputs: string[]): string[];

export function is_reaction_message(content?: string | null): boolean;

export function is_system_message_text(text: string): boolean;

export function search_transcript_indices(messages_val: any, query: string, options_val: any): Uint32Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_transcriptsearchengine_free: (a: number, b: number) => void;
    readonly analyze_vocabulary: (a: any) => [number, number, number];
    readonly analyze_vocabulary_packed: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly calculate_conversation_stats: (a: any, b: any) => [number, number, number];
    readonly calculate_conversation_stats_packed: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number) => [number, number, number];
    readonly fix_encoding: (a: number, b: number) => [number, number];
    readonly fix_encoding_batch: (a: number, b: number) => [number, number];
    readonly is_reaction_message: (a: number, b: number) => number;
    readonly is_system_message_text: (a: number, b: number) => number;
    readonly search_transcript_indices: (a: any, b: number, c: number, d: any) => [number, number, number, number];
    readonly transcriptsearchengine_from_packed: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number, number];
    readonly transcriptsearchengine_from_packed_joined: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly transcriptsearchengine_has_raw: (a: number) => number;
    readonly transcriptsearchengine_new: (a: any) => [number, number, number];
    readonly transcriptsearchengine_populate_raw: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly transcriptsearchengine_populate_raw_joined: (a: number, b: number, c: number) => [number, number];
    readonly transcriptsearchengine_search: (a: number, b: number, c: number, d: any) => [number, number, number, number];
    readonly transcriptsearchengine_search_limited: (a: number, b: number, c: number, d: any, e: number) => [number, number, number, number];
    readonly transcriptsearchengine_size: (a: number) => number;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
