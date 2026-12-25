import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toNodeId } from "@nedalto/contract/common/ids.ts";
import { CommissioningFailedError, NodeNotFoundError, NodeUnreachableError } from "@nedalto/contract/node/errors.ts";

import { NodeUseCase } from "../../src/use-cases/node.ts";
import { EndpointView } from "../../src/views/endpoint.ts";
import { RecordingBus } from "../helpers/bus.ts";
import { LIGHT_SHAPE, lightOf, recordOf, stateOf } from "../helpers/fixtures.ts";
import { FakeEndpointGateway, FakeNodeGateway } from "../helpers/gateway.ts";
import { RecordingLogger } from "../helpers/logger.ts";
import { MemoryEndpointRepository, MemoryNodeRepository } from "../helpers/repository.ts";
import { RecordingTransactor } from "../helpers/transactor.ts";

const NODE = toNodeId(10n);
const FIRST = lightOf(NODE, 1);
const SECOND = lightOf(NODE, 2);
const SETUP_CODE = "34970112332";

function setup() {
    const logger = new RecordingLogger();
    const bus = new RecordingBus();
    const transactor = new RecordingTransactor();
    const nodeRepository = new MemoryNodeRepository();
    const endpointRepository = new MemoryEndpointRepository();
    const nodeGateway = new FakeNodeGateway();
    nodeGateway.commissioned = NODE;
    nodeGateway.endpoints.set(NODE, [FIRST, SECOND]);
    const endpointGateway = new FakeEndpointGateway();
    endpointGateway.shapes.set(recordOf(FIRST).id, LIGHT_SHAPE);
    endpointGateway.shapes.set(recordOf(SECOND).id, LIGHT_SHAPE);
    const useCase = new NodeUseCase({
        logger,
        transactor,
        nodeRepository,
        endpointRepository,
        nodeGateway,
        bus,
        endpointView: new EndpointView({ logger, endpointRepository, endpointGateway }),
    });
    return { logger, bus, transactor, nodeRepository, endpointRepository, nodeGateway, endpointGateway, useCase };
}

describe("NodeUseCase", () => {
    test("commission commissions the setup code and returns the id of the node", async () => {
        const { nodeGateway, useCase } = setup();

        assert.equal(await useCase.commission(SETUP_CODE), NODE);
        assert.deepEqual(nodeGateway.commissionCalls, [SETUP_CODE]);
    });

    test("commission stores the node and then its endpoints in one transaction", async () => {
        const { nodeRepository, endpointRepository, transactor, useCase } = setup();
        const creates: { created: string; inTransaction: boolean }[] = [];
        nodeRepository.onCreate = () => creates.push({ created: "node", inTransaction: transactor.active });
        endpointRepository.onCreate = () => creates.push({ created: "endpoint", inTransaction: transactor.active });

        await useCase.commission(SETUP_CODE);

        assert.deepEqual(creates, [
            { created: "node", inTransaction: true },
            { created: "endpoint", inTransaction: true },
            { created: "endpoint", inTransaction: true },
        ]);
        assert.equal(transactor.runs, 1);
        assert.deepEqual([...nodeRepository.records.keys()], [NODE]);
        assert.deepEqual([...endpointRepository.records.values()], [recordOf(FIRST), recordOf(SECOND)]);
    });

    test("commission emits node:added with the node and the state of every endpoint it stored", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, nodeGateway, useCase } = setup();
        nodeGateway.connections.set(NODE, "connected");

        await useCase.commission(SETUP_CODE);

        assert.deepEqual(bus.emitted, [
            {
                name: "node:added",
                payload: {
                    node: { id: NODE, connection: "connected" },
                    endpoints: [stateOf(recordOf(FIRST)), stateOf(recordOf(SECOND))],
                    timestamp: 1_000,
                },
            },
        ]);
    });

    test("commission emits node:added before any other task can run after the write", async () => {
        const { bus, nodeRepository, useCase } = setup();
        const order: string[] = [];
        nodeRepository.onCreate = () => queueMicrotask(() => order.push("other task"));
        bus.on("node:added", () => order.push("node:added"));

        await useCase.commission(SETUP_CODE);

        assert.deepEqual(order, ["node:added", "other task"]);
    });

    test("commission composes node:added from the records it stored, without reading them back", async () => {
        const { nodeRepository, endpointRepository, useCase } = setup();
        // Any read would throw.
        for (const method of ["findById", "findAll"] as const) {
            nodeRepository.failures.arm(method, new Error("read back"));
            endpointRepository.failures.arm(method, new Error("read back"));
        }

        await assert.doesNotReject(useCase.commission(SETUP_CODE));
    });

    test("commission leaves an endpoint that the controller does not expose out of node:added, and warns", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, endpointGateway, logger, useCase } = setup();
        endpointGateway.shapes.delete(recordOf(SECOND).id);

        await useCase.commission(SETUP_CODE);

        assert.deepEqual(bus.emitted, [
            {
                name: "node:added",
                payload: {
                    node: { id: NODE, connection: "disconnected" },
                    endpoints: [stateOf(recordOf(FIRST))],
                    timestamp: 1_000,
                },
            },
        ]);
        assert.equal(logger.at("warn").length, 1);
    });

    test("commission throws what the gateway throws, and stores and emits nothing, when commissioning fails", async () => {
        const { bus, nodeGateway, nodeRepository, transactor, useCase } = setup();
        const failure = new CommissioningFailedError("not-found", new Error("no device"));
        nodeGateway.commissionFailure = failure;

        await assert.rejects(useCase.commission(SETUP_CODE), failure);

        assert.equal(transactor.runs, 0);
        assert.equal(nodeRepository.records.size, 0);
        assert.deepEqual(bus.emitted, []);
    });

    test("commission takes the device out of the fabric, throws and emits nothing when a write fails", async () => {
        const { bus, nodeGateway, endpointRepository, logger, useCase } = setup();
        const failure = new Error("disk I/O error");
        endpointRepository.failures.arm("create", failure);

        await assert.rejects(useCase.commission(SETUP_CODE), failure);

        assert.deepEqual(nodeGateway.decommissionCalls, [{ nodeId: NODE, force: undefined }]);
        assert.deepEqual(logger.at("error"), []);
        assert.deepEqual(bus.emitted, []);
    });

    test("commission throws and emits nothing when the commit fails after every write", async () => {
        const { bus, transactor, useCase } = setup();
        const failure = new Error("disk I/O error");
        transactor.commitFailure = failure;

        await assert.rejects(useCase.commission(SETUP_CODE), failure);

        assert.deepEqual(bus.emitted, []);
    });

    test("commission throws and writes that the device stays in the fabric when leaving it fails too", async () => {
        const { bus, nodeGateway, nodeRepository, logger, useCase } = setup();
        const failure = new Error("disk I/O error");
        const leaveFailure = new NodeUnreachableError(NODE, "no-response", new Error("no answer"));
        nodeRepository.failures.arm("create", failure);
        nodeGateway.decommissionFailure = leaveFailure;

        await assert.rejects(useCase.commission(SETUP_CODE), failure);

        assert.deepEqual(logger.at("error"), [["device stays in the fabric with no record of it", NODE, leaveFailure]]);
        assert.deepEqual(bus.emitted, []);
    });

    test("adopt stores the node with the endpoints that the controller has, in one transaction, and emits node:added", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, transactor, nodeRepository, endpointRepository, nodeGateway, useCase } = setup();
        nodeGateway.endpoints.set(NODE, [FIRST, SECOND]);

        useCase.adopt(NODE);

        assert.equal(transactor.runs, 1);
        assert.deepEqual([...nodeRepository.records.keys()], [NODE]);
        assert.deepEqual([...endpointRepository.records.values()], [recordOf(FIRST), recordOf(SECOND)]);
        assert.deepEqual(bus.emitted, [
            {
                name: "node:added",
                payload: {
                    node: { id: NODE, connection: "disconnected" },
                    endpoints: [stateOf(recordOf(FIRST)), stateOf(recordOf(SECOND))],
                    timestamp: 1_000,
                },
            },
        ]);
    });

    test("adopt stores the node without endpoints while the controller has not read its structure", async () => {
        const { nodeRepository, endpointRepository, nodeGateway, useCase } = setup();
        nodeGateway.endpoints.set(NODE, null);

        useCase.adopt(NODE);

        assert.deepEqual([...nodeRepository.records.keys()], [NODE]);
        assert.equal(endpointRepository.records.size, 0);
    });

    test("adopt throws and emits nothing when a write fails", async () => {
        const { bus, nodeGateway, endpointRepository, useCase } = setup();
        const failure = new Error("disk I/O error");
        endpointRepository.failures.arm("create", failure);
        nodeGateway.endpoints.set(NODE, [FIRST]);

        assert.throws(() => useCase.adopt(NODE), failure);
        assert.deepEqual(bus.emitted, []);
    });

    test("decommission takes the node out of the fabric, deletes it and emits node:removed", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, nodeRepository, nodeGateway, useCase } = setup();
        nodeRepository.create(NODE);

        await useCase.decommission(NODE);

        assert.deepEqual(nodeGateway.decommissionCalls, [{ nodeId: NODE, force: undefined }]);
        assert.equal(nodeRepository.records.size, 0);
        assert.deepEqual(bus.emitted, [{ name: "node:removed", payload: { nodeId: NODE, timestamp: 1_000 } }]);
    });

    test("decommission passes force on to the gateway", async () => {
        const { nodeRepository, nodeGateway, useCase } = setup();
        nodeRepository.create(NODE);

        await useCase.decommission(NODE, true);

        assert.deepEqual(nodeGateway.decommissionCalls, [{ nodeId: NODE, force: true }]);
    });

    test("decommission throws NodeNotFoundError, and contacts no device, when the node is not stored", async () => {
        const { bus, nodeGateway, useCase } = setup();

        await assert.rejects(useCase.decommission(NODE), (error) => {
            assert.ok(error instanceof NodeNotFoundError);
            assert.equal(error.code, "NOT_FOUND_ERROR");
            assert.deepEqual(error.data, { nodeId: NODE });
            return true;
        });

        assert.deepEqual(nodeGateway.decommissionCalls, []);
        assert.deepEqual(bus.emitted, []);
    });

    test("decommission deletes the node from the database only, and notices it, when the controller lacks it", async () => {
        const { bus, logger, nodeRepository, nodeGateway, useCase } = setup();
        nodeRepository.create(NODE);
        nodeGateway.decommissionFailure = new NodeNotFoundError(NODE);

        await useCase.decommission(NODE);

        assert.equal(nodeRepository.records.size, 0);
        assert.deepEqual(logger.at("notice"), [["node has no peer, deleting it from the database only", NODE]]);
        assert.equal(bus.emitted[0]?.name, "node:removed");
    });

    test("decommission throws any other error of the gateway, and keeps the node and emits nothing", async () => {
        const { bus, nodeRepository, nodeGateway, useCase } = setup();
        nodeRepository.create(NODE);
        const failure = new NodeUnreachableError(NODE, "no-response", new Error("no answer"));
        nodeGateway.decommissionFailure = failure;

        await assert.rejects(useCase.decommission(NODE), failure);

        assert.equal(nodeRepository.records.size, 1);
        assert.deepEqual(bus.emitted, []);
    });

    test("decommission succeeds without emitting when the node is deleted while it leaves the fabric", async () => {
        const { bus, logger, nodeRepository, nodeGateway, useCase } = setup();
        nodeRepository.create(NODE);
        nodeGateway.onDecommission = () => nodeRepository.delete(NODE);

        await useCase.decommission(NODE);

        assert.equal(nodeRepository.records.size, 0);
        assert.deepEqual(logger.calls, []);
        assert.deepEqual(bus.emitted, []);
    });

    test("decommission warns without the error, throws it and emits nothing when the delete fails", async () => {
        const { bus, logger, nodeRepository, nodeGateway, useCase } = setup();
        nodeRepository.create(NODE);
        const failure = new Error("disk I/O error");
        nodeRepository.failures.arm("delete", failure);

        await assert.rejects(useCase.decommission(NODE), failure);

        assert.equal(nodeGateway.decommissionCalls.length, 1);
        assert.deepEqual(logger.at("warn"), [
            [
                "node is gone from the controller but could not be deleted, a retry deletes it from the database only",
                NODE,
            ],
        ]);
        assert.deepEqual(logger.at("error"), []);
        assert.deepEqual(bus.emitted, []);
    });
});
