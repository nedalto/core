import "../src/sdk-config.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { AtomicRequestType, Status } from "@matter/main/types";

import type { AttributeValue } from "@nedalto/contract/endpoint/types.ts";

import { atomically } from "../src/atomic-write.ts";

const PRESETS = 0x50;
const SCHEDULES = 0x51;

const responseOf = (statusCode: Status, attributeIds = [PRESETS]) => ({
    response: {
        statusCode,
        attributeStatus: attributeIds.map((attributeId) => ({ attributeId, statusCode: Status.Success })),
    },
});

describe("atomically", () => {
    test("commits the attributes that the device adds to the one asked for", async () => {
        const requests: AttributeValue[] = [];

        const refused = await atomically(
            PRESETS,
            async () => undefined,
            async (args) => {
                requests.push(args);
                return responseOf(Status.Success, [PRESETS, SCHEDULES]);
            },
        );

        assert.equal(refused, undefined);
        assert.deepEqual(requests.at(-1), {
            requestType: AtomicRequestType.CommitWrite,
            attributeRequests: [PRESETS, SCHEDULES],
        });
    });

    test("returns the status of the response when the device refuses none of the attributes", async () => {
        const answers = [responseOf(Status.Success), responseOf(Status.ConstraintError)];

        const refused = await atomically(
            PRESETS,
            async () => undefined,
            async () => answers.shift() ?? assert.fail(),
        );

        assert.deepEqual(refused, { status: Status.ConstraintError });
    });

    test("returns what the device refuses of the write when it does not answer the rollback", async () => {
        const answers = [responseOf(Status.Success)];

        const refused = await atomically(
            PRESETS,
            async () => ({ status: Status.ResourceExhausted }),
            async () => answers.shift() ?? Promise.reject(new Error("No answer")),
        );

        assert.deepEqual(refused, { status: Status.ResourceExhausted });
    });
});
