import { InternalError } from "@nedalto/contract/common/errors.ts";

export const isInternalError = (error: unknown): boolean =>
    error instanceof InternalError && error.code === "INTERNAL_ERROR";
