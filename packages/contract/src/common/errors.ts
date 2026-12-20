import type { WireValue } from "./wire.ts";

type ErrorCode =
    | "VALIDATION_ERROR"
    | "NOT_FOUND_ERROR"
    | "CONFLICT_ERROR"
    | "INTEGRATION_ERROR"
    | "UNREACHABLE_ERROR"
    | "INTERNAL_ERROR";

interface AppErrorOptions extends ErrorOptions {
    data?: Readonly<Record<string, WireValue>>;
}

/** A part of the input that is invalid: `path` is dotted (`"server.port"`) and `null` for the input itself. */
// oxlint-disable-next-line typescript/consistent-type-definitions -- TypeScript 7.0 lets no interface be a WireValue
export type ValidationIssue = { readonly path: string | null; readonly message: string };

interface ValidationErrorOptions extends ErrorOptions {
    issues: readonly ValidationIssue[];
}

/**
 * Base of the errors a client can receive. `cause` is for the log only.
 * See `docs/decisions/0006-error-model.md`.
 */
export abstract class AppError extends Error {
    abstract readonly code: ErrorCode;

    /**
     * What a client receives besides the code; the data of an `InternalError` goes only to the log.
     * A subclass with a fixed shape narrows it with `declare readonly data: …`, never with a field: a field is reset
     * to `undefined` after `super()`.
     */
    readonly data: Readonly<Record<string, WireValue>> | undefined;

    constructor(message: string, options?: AppErrorOptions) {
        super(message, options);
        this.name = new.target.name;
        this.data = options?.data;
    }
}

/** The input is invalid; `data.issues` says where and why. */
export class ValidationError extends AppError {
    readonly code = "VALIDATION_ERROR";
    declare readonly data: { readonly issues: readonly ValidationIssue[] };

    constructor(message: string, { issues, cause }: ValidationErrorOptions) {
        super(message, { cause, data: { issues } satisfies ValidationError["data"] });
    }
}

/** The entity the request names does not exist. */
export class NotFoundError extends AppError {
    readonly code = "NOT_FOUND_ERROR";
}

/** The request contradicts the current state. */
export class ConflictError extends AppError {
    readonly code = "CONFLICT_ERROR";
}

/** A system outside the hub failed or refused the request: the Matter SDK or a device. */
export class IntegrationError extends AppError {
    readonly code = "INTEGRATION_ERROR";
}

/** The target did not answer. */
export class UnreachableError extends AppError {
    readonly code = "UNREACHABLE_ERROR";
}

/** An unexpected failure of the hub: a bug, or a failure of its own storage. */
export class InternalError extends AppError {
    readonly code = "INTERNAL_ERROR";
}
