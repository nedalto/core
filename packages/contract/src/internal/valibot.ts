import * as v from "valibot";

import { ValidationError } from "../common/errors.ts";
import { type EndpointId, isEndpointId, isNodeId, isRoomId, type NodeId, type RoomId } from "../common/ids.ts";
import { NAME_MAX_BYTES } from "../common/names.ts";

const utf8 = new TextEncoder();

// The message of an issue that has none of its own. valibot 1.5.0 calls it before it adds the key to the path, so it
// does not name the member, which `path` holds. A union of objects would get "must be Object, not Object": give it its
// own message, or pick its option with `v.lazy`.
function describe(issue: v.BaseIssue<unknown>): string {
    // `expected` is "never" for a key that a strict object does not have, and `received` is "undefined" for a key
    // that is missing.
    if (issue.expected === "never") {
        return "is not allowed";
    }
    if (issue.received === "undefined") {
        return "is required";
    }
    return issue.kind === "schema" ? `must be ${issue.expected}, not ${issue.received}` : issue.message;
}

/** Parses `input` against `schema`, or throws a `ValidationError` with an issue for every failure. */
export function parseOrThrow<TSchema extends v.GenericSchema>(schema: TSchema, input: unknown): v.InferOutput<TSchema> {
    const result = v.safeParse(schema, input, { message: describe });
    if (result.success) {
        return result.output;
    }
    throw new ValidationError("Invalid input", {
        issues: result.issues.map((issue) => ({ path: v.getDotPath(issue), message: issue.message })),
    });
}

export const nodeIdSchema = v.custom<NodeId>(isNodeId, "must be a node id");

export const endpointIdSchema = v.custom<EndpointId>(isEndpointId, "must be an endpoint id");

export const roomIdSchema = v.custom<RoomId>(isRoomId, "must be a room id");

/**
 * A name holds what a Matter label holds, since the default names of endpoints come from labels: Matter Core 1.6.1
 * §7.19.2.40 makes a character string UTF-8 octets and forbids producing one with U+001F, and NodeLabel holds at
 * most 32 (@matter/model 0.18.1). A blank name counts as none, as a blank label does for the node gateway.
 */
export const nameSchema = v.pipe(
    v.string(),
    v.check((name) => name.trim() !== "", "name must not be blank"),
    v.check((name) => name.isWellFormed(), "name must be valid Unicode"),
    v.check(
        (name) => utf8.encode(name).length <= NAME_MAX_BYTES,
        `name must be at most ${NAME_MAX_BYTES} bytes in UTF-8`,
    ),
    v.check((name) => !name.includes("\u001f"), "name must not contain U+001F"),
);

/** The params of a method that takes none: omitted, or an object without members. */
export const noParamsSchema = v.optional(v.strictObject<Record<string, never>>({}));

export type NoParams = v.InferOutput<typeof noParamsSchema>;
