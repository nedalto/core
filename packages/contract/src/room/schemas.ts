import * as v from "valibot";

import { nameSchema, type NoParams, noParamsSchema, parseOrThrow, roomIdSchema } from "../internal/valibot.ts";

const getParamsSchema = v.strictObject({ id: roomIdSchema });
const addParamsSchema = v.strictObject({ name: nameSchema });
const setNameParamsSchema = v.strictObject({ id: roomIdSchema, name: nameSchema });
const removeParamsSchema = v.strictObject({ id: roomIdSchema });

export type RoomGetParams = v.InferOutput<typeof getParamsSchema>;
export type RoomAddParams = v.InferOutput<typeof addParamsSchema>;
export type RoomSetNameParams = v.InferOutput<typeof setNameParamsSchema>;
export type RoomRemoveParams = v.InferOutput<typeof removeParamsSchema>;

/** Returns the params of `room.list`, or throws a `ValidationError` listing every issue. */
export const validateListParams = (input: unknown): NoParams => parseOrThrow(noParamsSchema, input);

/** Returns the params of `room.get`, or throws a `ValidationError` listing every issue. */
export const validateGetParams = (input: unknown): RoomGetParams => parseOrThrow(getParamsSchema, input);

/** Returns the params of `room.add`, or throws a `ValidationError` listing every issue. */
export const validateAddParams = (input: unknown): RoomAddParams => parseOrThrow(addParamsSchema, input);

/** Returns the params of `room.setName`, or throws a `ValidationError` listing every issue. */
export const validateSetNameParams = (input: unknown): RoomSetNameParams => parseOrThrow(setNameParamsSchema, input);

/** Returns the params of `room.remove`, or throws a `ValidationError` listing every issue. */
export const validateRemoveParams = (input: unknown): RoomRemoveParams => parseOrThrow(removeParamsSchema, input);
