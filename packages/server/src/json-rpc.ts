import { AppError, IntegrationError, type InternalError, ValidationError } from "@nedalto/contract/common/errors.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import {
    type JsonRpcError,
    type JsonRpcErrorResponse,
    type JsonRpcId,
    type JsonRpcNotification,
    type JsonRpcRequest,
    type JsonRpcSuccessResponse,
    validateClientMessage,
    validateParamsByName,
} from "@nedalto/contract/server/schemas.ts";
import { JsonRpcErrorCode } from "@nedalto/contract/server/types.ts";

/** What a client message is: exactly one of the members is present. */
export type ParseOutcome =
    | { readonly request: JsonRpcRequest }
    | { readonly notification: JsonRpcNotification }
    | { readonly error: JsonRpcErrorResponse };

export const errorResponse = (id: JsonRpcId | null, error: JsonRpcError): JsonRpcErrorResponse => ({
    jsonrpc: "2.0",
    id,
    error,
});

export const successResponse = (id: JsonRpcId, result: unknown): JsonRpcSuccessResponse => ({
    jsonrpc: "2.0",
    id,
    result,
});

export const notification = (method: string, params: object): JsonRpcNotification => ({
    jsonrpc: "2.0",
    method,
    params: { ...params },
});

// The answer to a message that is not a JSON text.
const PARSE_ERROR = errorResponse(null, { code: JsonRpcErrorCode.ParseError, message: "Parse error" });

/**
 * Translates an error thrown while handling a request.
 * An unexpected failure, an error that is not an `AppError` or an `InternalError`, gets the same answer whatever it
 * was, so that nothing of it leaves the hub.
 */
export function toJsonRpcError(error: unknown): JsonRpcError {
    if (!(error instanceof AppError) || error.code === "INTERNAL_ERROR") {
        return {
            code: JsonRpcErrorCode.InternalError,
            message: "Internal error",
            data: { code: "INTERNAL_ERROR" satisfies InternalError["code"] },
        };
    }
    return {
        code: error instanceof ValidationError ? JsonRpcErrorCode.InvalidParams : JsonRpcErrorCode.ApplicationError,
        message: error.message,
        data: { ...error.data, code: error.code },
    };
}

/** Turns a text message into a request or a notification, or into the error response that answers it. */
export function parseClientMessage(text: string): ParseOutcome {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { error: PARSE_ERROR };
    }

    let message: JsonRpcRequest | JsonRpcNotification;
    try {
        message = validateClientMessage(parsed);
    } catch (error) {
        return {
            error: errorResponse(null, {
                code: JsonRpcErrorCode.InvalidRequest,
                message: "Invalid Request",
                data: error instanceof ValidationError ? error.data : undefined,
            }),
        };
    }

    if (!("id" in message)) {
        return { notification: message };
    }
    try {
        validateParamsByName(message.params);
    } catch (error) {
        return { error: errorResponse(message.id, toJsonRpcError(error)) };
    }
    return { request: message };
}

// @matter/general 0.18.0: `MatterError` leaves `name` as "Error", so it is the class that says which error it is.
const describeCause = (cause: unknown): string =>
    cause instanceof Error ? `${cause.constructor.name}: ${cause.message}` : String(cause);

/**
 * Writes the failure of a request at the level that says what failed, unless its response says all there is.
 * The params of the request are not for this line: they can hold secrets, such as a setup code.
 * See `docs/decisions/0006-error-model.md`.
 */
export function logRequestFailure(logger: Logger, method: string, error: unknown): void {
    if (!(error instanceof AppError) || error.code === "INTERNAL_ERROR") {
        logger.error("handler failed unexpectedly", method, error);
    } else if (error.constructor === IntegrationError) {
        logger.warn("request failed", method, error);
    } else if (error.code === "INTEGRATION_ERROR" || (error.code !== "VALIDATION_ERROR" && error.cause !== undefined)) {
        logger.info(
            "request failed",
            method,
            error.code,
            error.message,
            ...(error.data === undefined ? [] : [error.data]),
            ...(error.cause === undefined ? [] : ["cause:", describeCause(error.cause)]),
        );
    }
}
