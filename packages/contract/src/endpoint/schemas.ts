import * as v from "valibot";

import {
    endpointIdSchema,
    nameSchema,
    type NoParams,
    noParamsSchema,
    parseOrThrow,
    roomIdSchema,
} from "../internal/valibot.ts";
import type { AttributeValue } from "./types.ts";

// Whether Matter can address the id is for the endpoint gateway to decide, which names the member if it cannot.
const elementIdSchema = v.number();

// Any value that `JSON.parse` returns, which is an `AttributeValue`: the endpoint gateway converts its tags and decides
// whether the device takes it (`docs/decisions/0004-integers-and-bytes-of-device-values.md`).
const attributeValueSchema = v.custom<AttributeValue>(() => true);

const getParamsSchema = v.strictObject({ id: endpointIdSchema });
const readParamsSchema = v.strictObject({
    id: endpointIdSchema,
    clusterId: elementIdSchema,
    attributeId: elementIdSchema,
});
const writeParamsSchema = v.strictObject({
    id: endpointIdSchema,
    clusterId: elementIdSchema,
    attributeId: elementIdSchema,
    value: attributeValueSchema,
});
const invokeParamsSchema = v.strictObject({
    id: endpointIdSchema,
    clusterId: elementIdSchema,
    commandId: elementIdSchema,
    args: v.optional(attributeValueSchema),
});
const setNameParamsSchema = v.strictObject({ id: endpointIdSchema, name: v.nullable(nameSchema) });
const setRoomParamsSchema = v.strictObject({ id: endpointIdSchema, roomId: v.nullable(roomIdSchema) });

export type EndpointGetParams = v.InferOutput<typeof getParamsSchema>;
export type EndpointReadParams = v.InferOutput<typeof readParamsSchema>;
export type EndpointWriteParams = v.InferOutput<typeof writeParamsSchema>;
export type EndpointInvokeParams = v.InferOutput<typeof invokeParamsSchema>;
export type EndpointSetNameParams = v.InferOutput<typeof setNameParamsSchema>;
export type EndpointSetRoomParams = v.InferOutput<typeof setRoomParamsSchema>;

/** Returns the params of `endpoint.list`, or throws a `ValidationError` listing every issue. */
export const validateListParams = (input: unknown): NoParams => parseOrThrow(noParamsSchema, input);

/** Returns the params of `endpoint.get`, or throws a `ValidationError` listing every issue. */
export const validateGetParams = (input: unknown): EndpointGetParams => parseOrThrow(getParamsSchema, input);

/** Returns the params of `endpoint.read`, or throws a `ValidationError` listing every issue. */
export const validateReadParams = (input: unknown): EndpointReadParams => parseOrThrow(readParamsSchema, input);

/** Returns the params of `endpoint.write`, or throws a `ValidationError` listing every issue. */
export const validateWriteParams = (input: unknown): EndpointWriteParams => parseOrThrow(writeParamsSchema, input);

/** Returns the params of `endpoint.invoke`, or throws a `ValidationError` listing every issue. */
export const validateInvokeParams = (input: unknown): EndpointInvokeParams => parseOrThrow(invokeParamsSchema, input);

/** Returns the params of `endpoint.setName`, or throws a `ValidationError` listing every issue. */
export const validateSetNameParams = (input: unknown): EndpointSetNameParams =>
    parseOrThrow(setNameParamsSchema, input);

/** Returns the params of `endpoint.setRoom`, or throws a `ValidationError` listing every issue. */
export const validateSetRoomParams = (input: unknown): EndpointSetRoomParams =>
    parseOrThrow(setRoomParamsSchema, input);
