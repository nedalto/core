import assert from "node:assert/strict";

import { ValidationError } from "@nedalto/contract/common/errors.ts";

/** A check for `assert.throws` and `assert.rejects`: the error is a `ValidationError` with one issue, at `path`. */
export const isValidationError =
    (path: string) =>
    (error: unknown): boolean => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.code, "VALIDATION_ERROR");
        assert.deepEqual(
            error.data.issues.map((issue) => issue.path),
            [path],
        );
        return true;
    };
