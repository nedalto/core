import * as v from "valibot";

import { nodeIdSchema, type NoParams, noParamsSchema, parseOrThrow } from "../internal/valibot.ts";

const getParamsSchema = v.strictObject({ id: nodeIdSchema });
const getInfoParamsSchema = v.strictObject({ id: nodeIdSchema });

// Only that there is a code: whether it can be read is for the node gateway to decide.
const commissionParamsSchema = v.strictObject({
    setupCode: v.pipe(v.string(), v.minLength(1, "setupCode must not be empty")),
});
const decommissionParamsSchema = v.strictObject({ id: nodeIdSchema, force: v.optional(v.boolean()) });

export type NodeGetParams = v.InferOutput<typeof getParamsSchema>;
export type NodeGetInfoParams = v.InferOutput<typeof getInfoParamsSchema>;
export type NodeCommissionParams = v.InferOutput<typeof commissionParamsSchema>;
export type NodeDecommissionParams = v.InferOutput<typeof decommissionParamsSchema>;

/** Returns the params of `node.list`, or throws a `ValidationError` listing every issue. */
export const validateListParams = (input: unknown): NoParams => parseOrThrow(noParamsSchema, input);

/** Returns the params of `node.get`, or throws a `ValidationError` listing every issue. */
export const validateGetParams = (input: unknown): NodeGetParams => parseOrThrow(getParamsSchema, input);

/** Returns the params of `node.getInfo`, or throws a `ValidationError` listing every issue. */
export const validateGetInfoParams = (input: unknown): NodeGetInfoParams => parseOrThrow(getInfoParamsSchema, input);

/** Returns the params of `node.commission`, or throws a `ValidationError` listing every issue. */
export const validateCommissionParams = (input: unknown): NodeCommissionParams =>
    parseOrThrow(commissionParamsSchema, input);

/** Returns the params of `node.decommission`, or throws a `ValidationError` listing every issue. */
export const validateDecommissionParams = (input: unknown): NodeDecommissionParams =>
    parseOrThrow(decommissionParamsSchema, input);
