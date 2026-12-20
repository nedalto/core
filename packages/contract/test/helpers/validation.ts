import assert from "node:assert/strict";

import { ValidationError, type ValidationIssue } from "../../src/common/errors.ts";

/** The issues of the `ValidationError` that `validate` throws for `input`. */
export function issuesOf<T>(validate: (input: T) => unknown, input: T): readonly ValidationIssue[] {
    try {
        validate(input);
    } catch (error) {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.code, "VALIDATION_ERROR");
        return error.data.issues;
    }
    return assert.fail(`expected ${JSON.stringify(input)} to be rejected`);
}

/** The path of each issue, to check which field a value was rejected for. */
export const rejectedPaths = <T>(validate: (input: T) => unknown, input: T): unknown[] =>
    issuesOf(validate, input).map((issue) => issue.path);
