import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toEndpointId, toNodeId, toRoomId } from "@nedalto/contract/common/ids.ts";
import { EndpointNotFoundError } from "@nedalto/contract/endpoint/errors.ts";

import { EndpointView } from "../../src/views/endpoint.ts";
import { LIGHT_SHAPE, lightOf, stateOf } from "../helpers/fixtures.ts";
import { FakeEndpointGateway } from "../helpers/gateway.ts";
import { RecordingLogger } from "../helpers/logger.ts";
import { MemoryEndpointRepository } from "../helpers/repository.ts";

const NODE = toNodeId(10n);

// A failure of `describe` that is not one the port names: a bug, in the gateway or in the SDK.
const BUG = new TypeError("bug");

class FailingGateway extends FakeEndpointGateway {
    override describe(): never {
        throw BUG;
    }
}

function setup(endpointGateway = new FakeEndpointGateway()) {
    const logger = new RecordingLogger();
    const endpointRepository = new MemoryEndpointRepository();
    const described = endpointRepository.create(lightOf(NODE, 1));
    const hidden = endpointRepository.create(lightOf(NODE, 2));
    endpointGateway.shapes.set(described.id, LIGHT_SHAPE);
    return { logger, described, hidden, view: new EndpointView({ logger, endpointRepository, endpointGateway }) };
}

describe("EndpointView", () => {
    test("stateOf joins the record, its name and room included, with the shape the gateway describes", () => {
        const { described, view } = setup();
        const record = { ...described, name: "Desk", roomId: toRoomId(7n) };

        assert.deepEqual(view.stateOf(record), stateOf(record));
    });

    test("stateOf returns null and warns, naming the endpoint, when the controller does not expose it", () => {
        const { logger, hidden, view } = setup();

        assert.equal(view.stateOf(hidden), null);
        assert.deepEqual(logger.calls, [
            { level: "warn", values: ["endpoint is stored but the controller does not expose it", hidden.id] },
        ]);
    });

    test("stateOf returns null and writes the error when the gateway fails in any other way", () => {
        const { logger, described, view } = setup(new FailingGateway());

        assert.equal(view.stateOf(described), null);
        assert.deepEqual(logger.calls, [
            { level: "error", values: ["endpoint left out, it could not be described", described.id, BUG] },
        ]);
    });

    test("list returns the stored endpoints as stateOf composes them, leaving out those it cannot", () => {
        const { described, view } = setup();

        assert.deepEqual(view.list(), [stateOf(described)]);
    });

    test("get returns the endpoint as stateOf composes it", () => {
        const { described, view } = setup();

        assert.deepEqual(view.get(described.id), stateOf(described));
    });

    test("get throws EndpointNotFoundError when it is not stored or not exposed, and warns of the latter", () => {
        const { logger, hidden, view } = setup();
        const missing = toEndpointId(NODE, 3);

        for (const id of [missing, hidden.id]) {
            assert.throws(
                () => view.get(id),
                (error) => {
                    assert.ok(error instanceof EndpointNotFoundError);
                    assert.equal(error.code, "NOT_FOUND_ERROR");
                    assert.deepEqual(error.data, { endpointId: id });
                    return true;
                },
            );
        }
        assert.deepEqual(logger.calls, [
            { level: "warn", values: ["endpoint is stored but the controller does not expose it", hidden.id] },
        ]);
    });

    test("get throws any other failure of the gateway as it is, for whoever answers the request to log", () => {
        const { logger, described, view } = setup(new FailingGateway());

        assert.throws(() => view.get(described.id), BUG);
        assert.deepEqual(logger.calls, []);
    });
});
