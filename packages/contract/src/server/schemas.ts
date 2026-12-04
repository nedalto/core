import * as v from "valibot";

import { type NoParams, noParamsSchema, parseOrThrow } from "../internal/valibot.ts";

const ID_MESSAGE = "id must be a string or an integer from -(2^53 - 1) to 2^53 - 1, which the hub reads exactly";

// A number, only if it is a safe integer: `JSON.parse` rounds a larger one, as RFC 8259 §6 allows, and the response
// would carry an id the client did not send. Never `null`, which JSON-RPC 2.0 discourages: it is the id of the
// response to a message that could not be read.
const idSchema = v.union([v.string(), v.pipe(v.number(), v.safeInteger(ID_MESSAGE))], ID_MESSAGE);

// valibot 1.5.0: `v.record` also accepts an array, as an object with the keys "0", "1"…, so the array goes first.
const paramsSchema = v.optional(v.union([v.array(v.unknown()), v.record(v.string(), v.unknown())]));

// Strict, so that a member the protocol does not have, such as a misspelled `param`, is reported instead of ignored.
const notificationSchema = v.strictObject({
    jsonrpc: v.literal("2.0"),
    method: v.pipe(v.string(), v.minLength(1, "method must not be empty")),
    params: paramsSchema,
});

const requestSchema = v.strictObject({ ...notificationSchema.entries, id: idSchema });

const isObject = (input: unknown): input is object =>
    typeof input === "object" && input !== null && !Array.isArray(input);

const hasMember = (input: unknown, key: string): boolean => isObject(input) && Object.hasOwn(input, key);

// A notification is a request without `id` (JSON-RPC 2.0 §4.1): whether the member is there, whatever its value, says
// which of the two a message must be, and its issues are those of that one.
const clientMessageSchema = v.pipe(
    v.custom((input) => !Array.isArray(input), "batches are not supported"),
    v.custom(isObject, "message must be a JSON-RPC request or notification"),
    v.lazy((input) => (hasMember(input, "id") ? requestSchema : notificationSchema)),
);

const errorSchema = v.strictObject({
    code: v.pipe(v.number(), v.integer()),
    message: v.string(),
    data: v.optional(v.unknown()),
});

const successResponseSchema = v.strictObject({ jsonrpc: v.literal("2.0"), id: idSchema, result: v.unknown() });

// `id` is `null` only when the message it answers could not be read.
const errorResponseSchema = v.strictObject({ jsonrpc: v.literal("2.0"), id: v.nullable(idSchema), error: errorSchema });

// A response has `id`, and `error` or `result` but not both (JSON-RPC 2.0 §5); a notification has no `id`. Those
// members say which schema a message must meet, as `id` does for a client message.
const serverMessageSchema = v.pipe(
    v.custom(isObject, "message must be a JSON-RPC response or notification"),
    v.lazy((input) =>
        hasMember(input, "id")
            ? hasMember(input, "error")
                ? errorResponseSchema
                : successResponseSchema
            : notificationSchema,
    ),
);

const namedParamsSchema = v.pipe(
    paramsSchema,
    v.check((params) => !Array.isArray(params), "params must be passed by name, not by position"),
);

export type JsonRpcId = v.InferOutput<typeof idSchema>;
export type JsonRpcRequest = v.InferOutput<typeof requestSchema>;
export type JsonRpcNotification = v.InferOutput<typeof notificationSchema>;
type NamedParams = v.InferOutput<typeof namedParamsSchema>;

export type JsonRpcError = v.InferOutput<typeof errorSchema>;
export type JsonRpcSuccessResponse = v.InferOutput<typeof successResponseSchema>;
export type JsonRpcErrorResponse = v.InferOutput<typeof errorResponseSchema>;
export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

/** Throws a `ValidationError` if `input` is neither a request nor a notification, or is a batch. */
export const validateClientMessage = (input: unknown): JsonRpcRequest | JsonRpcNotification =>
    parseOrThrow(clientMessageSchema, input);

/** Throws a `ValidationError` if `input` is neither a response nor a notification. */
export const validateServerMessage = (input: unknown): JsonRpcResponse | JsonRpcNotification =>
    parseOrThrow(serverMessageSchema, input);

/** Throws a `ValidationError` if `input` is not what `hub.subscribe` takes. */
export const validateSubscribeParams = (input: unknown): NoParams => parseOrThrow(noParamsSchema, input);

/** Throws a `ValidationError` if `params` are passed by position. */
export const validateParamsByName = (params: JsonRpcRequest["params"]): NamedParams =>
    parseOrThrow(namedParamsSchema, params);
