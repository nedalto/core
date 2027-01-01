import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toEndpointId, toNodeId, toRoomId } from "@nedalto/contract/common/ids.ts";
import type { EndpointShape } from "@nedalto/contract/endpoint/types.ts";

import { createDeviceSync } from "../src/device-sync.ts";
import { RecordingBus } from "./helpers/bus.ts";
import { BATTERY, LIGHT_SHAPE, recordOf, stateOf } from "./helpers/fixtures.ts";
import { FakeEndpointGateway, FakeNodeGateway } from "./helpers/gateway.ts";
import { RecordingLogger } from "./helpers/logger.ts";
import { MemoryEndpointRepository, MemoryNodeRepository } from "./helpers/repository.ts";
import { RecordingTransactor } from "./helpers/transactor.ts";

const NODE = toNodeId(10n);
const OTHER = toNodeId(11n);
const KEPT = toEndpointId(NODE, 1);
const GONE = toEndpointId(NODE, 2);
const NEW = toEndpointId(NODE, 3);
const NEW_SHAPE: EndpointShape = { ...LIGHT_SHAPE, parentId: KEPT };
const DIMMABLE_SHAPE: EndpointShape = {
    ...LIGHT_SHAPE,
    clusters: [...LIGHT_SHAPE.clusters, { id: 8, attributes: [{ id: 0, value: 254 }], acceptedCommands: [0] }],
};

// The database and the controller agree: both have the node with the endpoints KEPT and GONE.
function setup() {
    const logger = new RecordingLogger();
    const bus = new RecordingBus();
    const transactor = new RecordingTransactor();
    const nodeRepository = new MemoryNodeRepository();
    const endpointRepository = new MemoryEndpointRepository();
    const nodeGateway = new FakeNodeGateway();
    const endpointGateway = new FakeEndpointGateway();
    nodeRepository.create(NODE);
    endpointRepository.create(KEPT);
    endpointRepository.create(GONE);
    nodeGateway.endpoints.set(NODE, [KEPT, GONE]);
    endpointGateway.shapes.set(KEPT, LIGHT_SHAPE);
    endpointGateway.shapes.set(GONE, LIGHT_SHAPE);
    endpointGateway.shapes.set(NEW, NEW_SHAPE);
    const sync = createDeviceSync({
        logger,
        transactor,
        nodeRepository,
        endpointRepository,
        nodeGateway,
        endpointGateway,
        bus,
    });
    return { logger, bus, transactor, nodeRepository, endpointRepository, nodeGateway, endpointGateway, sync };
}

describe("createDeviceSync", () => {
    test("start() stores and announces the endpoints that a stored node gained and lost, the removals first", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, endpointRepository, nodeGateway, sync } = setup();
        nodeGateway.endpoints.set(NODE, [KEPT, NEW]);

        await sync.start();

        assert.deepEqual([...endpointRepository.records.values()], [recordOf(KEPT), recordOf(NEW)]);
        assert.deepEqual(bus.emitted, [
            { name: "endpoint:removed", payload: { endpointId: GONE, timestamp: 1_000 } },
            { name: "endpoint:added", payload: { endpoint: stateOf(recordOf(NEW), NEW_SHAPE), timestamp: 1_000 } },
        ]);
    });

    test("start() warns of a stored node that the controller does not have, and keeps it", async () => {
        const { logger, nodeRepository, sync } = setup();
        nodeRepository.create(OTHER);

        await sync.start();

        assert.deepEqual(logger.at("warn"), [["node is stored but the controller does not have it", OTHER]]);
        assert.ok(nodeRepository.records.has(OTHER));
    });

    test("start() stores and announces a node that the controller has and the database does not, and warns of it", async () => {
        const { bus, logger, nodeRepository, nodeGateway, sync } = setup();
        nodeGateway.endpoints.set(OTHER, []);

        await sync.start();

        assert.ok(nodeRepository.records.has(OTHER));
        assert.deepEqual(
            bus.emitted.map(({ name }) => name),
            ["node:added"],
        );
        assert.deepEqual(logger.at("warn"), [["node is in the controller but not stored, storing it", OTHER]]);
    });

    test("start() resolves when the database has nodes and the controller none", async () => {
        const { nodeGateway, sync } = setup();
        nodeGateway.endpoints.clear();

        await assert.doesNotReject(sync.start());
    });

    test("start() rejects with what the database throws, emitting and subscribing to nothing, when what it finds cannot be stored", async () => {
        const { bus, endpointRepository, nodeGateway, sync } = setup();
        const failure = new Error("disk I/O error");
        endpointRepository.failures.arm("create", failure);
        nodeGateway.endpoints.set(NODE, [KEPT, GONE, NEW]);

        await assert.rejects(sync.start(), failure);

        assert.deepEqual(bus.emitted, []);
        assert.equal(bus.handlerCount, 0);
    });

    test("stores in one transaction the endpoints that a notice finds changed, and announces them after the commit", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, transactor, endpointRepository, nodeGateway, sync } = setup();
        await sync.start();
        const writes: { written: string; inTransaction: boolean }[] = [];
        endpointRepository.onDelete = () => writes.push({ written: "delete", inTransaction: transactor.active });
        endpointRepository.onCreate = () => writes.push({ written: "create", inTransaction: transactor.active });
        const inTransactionWhenEmitted: boolean[] = [];
        bus.on("endpoint:removed", () => inTransactionWhenEmitted.push(transactor.active));
        bus.on("endpoint:added", () => inTransactionWhenEmitted.push(transactor.active));
        nodeGateway.endpoints.set(NODE, [KEPT, NEW]);

        bus.notify("$node:endpoints-changed", { nodeId: NODE });

        assert.equal(transactor.runs, 1);
        assert.deepEqual(writes, [
            { written: "delete", inTransaction: true },
            { written: "create", inTransaction: true },
        ]);
        assert.deepEqual(inTransactionWhenEmitted, [false, false]);
        assert.deepEqual([...endpointRepository.records.values()], [recordOf(KEPT), recordOf(NEW)]);
        assert.deepEqual(bus.emitted, [
            { name: "endpoint:removed", payload: { endpointId: GONE, timestamp: 1_000 } },
            { name: "endpoint:added", payload: { endpoint: stateOf(recordOf(NEW), NEW_SHAPE), timestamp: 1_000 } },
        ]);
    });

    test("announces an endpoint that comes back with the name and the room that it had", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, endpointRepository, nodeGateway, sync } = setup();
        const roomId = toRoomId(7);
        endpointRepository.setName(GONE, "Desk");
        endpointRepository.setRoom(GONE, roomId);
        nodeGateway.endpoints.set(NODE, [KEPT]);
        await sync.start();

        nodeGateway.endpoints.set(NODE, [KEPT, GONE]);
        bus.notify("$node:endpoints-changed", { nodeId: NODE });

        assert.deepEqual(bus.emitted.at(-1), {
            name: "endpoint:added",
            payload: { endpoint: stateOf({ ...recordOf(GONE), name: "Desk", roomId }), timestamp: 1_000 },
        });
    });

    test("writes and emits nothing for a notice of a node whose endpoints are as stored", async () => {
        const { bus, transactor, sync } = setup();
        await sync.start();

        bus.notify("$node:endpoints-changed", { nodeId: NODE });

        assert.equal(transactor.runs, 0);
        assert.deepEqual(bus.emitted, []);
    });

    test("writes the error, and emits nothing, when what a notice finds cannot be stored", async () => {
        const { bus, logger, endpointRepository, nodeGateway, sync } = setup();
        await sync.start();
        const failure = new Error("disk I/O error");
        endpointRepository.failures.arm("delete", failure);
        nodeGateway.endpoints.set(NODE, [KEPT, NEW]);

        bus.notify("$node:endpoints-changed", { nodeId: NODE });

        assert.deepEqual(logger.at("error"), [
            ["could not act on a notice of the controller", "$node:endpoints-changed", { nodeId: NODE }, failure],
        ]);
        assert.deepEqual(bus.emitted, []);
    });

    test("stores with the next notice what an earlier one could not", async () => {
        const { bus, endpointRepository, nodeGateway, sync } = setup();
        await sync.start();
        endpointRepository.failures.arm("delete", new Error("disk I/O error"));
        nodeGateway.endpoints.set(NODE, [KEPT, NEW]);
        bus.notify("$node:endpoints-changed", { nodeId: NODE });

        bus.notify("$node:endpoints-changed", { nodeId: NODE });

        assert.deepEqual([...endpointRepository.records.values()], [recordOf(KEPT), recordOf(NEW)]);
        assert.deepEqual(
            bus.emitted.map(({ name }) => name),
            ["endpoint:removed", "endpoint:added"],
        );
    });

    test("acts on no notice about a node or an endpoint that the database does not have, as those of a commissioning", async () => {
        const { bus, transactor, nodeGateway, endpointGateway, sync } = setup();
        await sync.start();
        const light = toEndpointId(OTHER, 1);
        nodeGateway.endpoints.set(OTHER, [light]);
        endpointGateway.shapes.set(light, LIGHT_SHAPE);

        bus.notify("$node:connection-changed", { nodeId: OTHER, connection: "connected" });
        bus.notify("$node:attribute-changed", { nodeId: OTHER, clusterId: 0x2f, attributeId: 0x0c, value: 20 });
        bus.notify("$node:shape-changed", { nodeId: OTHER });
        bus.notify("$node:endpoints-changed", { nodeId: OTHER });
        bus.notify("$node:deleted", { nodeId: OTHER });
        bus.notify("$endpoint:shape-changed", { endpointId: light });
        bus.notify("$endpoint:attribute-changed", { endpointId: light, clusterId: 6, attributeId: 0, value: true });

        assert.equal(transactor.runs, 0);
        assert.deepEqual(bus.emitted, []);
    });

    test("turns a change of the connection of a stored node into node:connection-changed", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, sync } = setup();
        await sync.start();

        bus.notify("$node:connection-changed", { nodeId: NODE, connection: "reconnecting" });

        assert.deepEqual(bus.emitted, [
            {
                name: "node:connection-changed",
                payload: { nodeId: NODE, connection: "reconnecting", timestamp: 1_000 },
            },
        ]);
    });

    test("turns a change of an attribute of a stored node into node:attribute-changed", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, sync } = setup();
        await sync.start();
        const change = { nodeId: NODE, clusterId: 0x2f, attributeId: 0x0c, value: 20 };

        bus.notify("$node:attribute-changed", change);

        assert.deepEqual(bus.emitted, [{ name: "node:attribute-changed", payload: { ...change, timestamp: 1_000 } }]);
    });

    test("turns a change of the shape of a stored node into node:shape-changed, with the state the view composes", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, nodeGateway, sync } = setup();
        await sync.start();
        nodeGateway.connections.set(NODE, "connected");
        nodeGateway.clusters.set(NODE, [BATTERY]);

        bus.notify("$node:shape-changed", { nodeId: NODE });

        assert.deepEqual(bus.emitted, [
            {
                name: "node:shape-changed",
                payload: { node: { id: NODE, connection: "connected", clusters: [BATTERY] }, timestamp: 1_000 },
            },
        ]);
    });

    test("turns a change of an attribute of a stored endpoint into endpoint:attribute-changed", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, sync } = setup();
        await sync.start();
        const change = { endpointId: KEPT, clusterId: 6, attributeId: 0, value: false };

        bus.notify("$endpoint:attribute-changed", change);

        assert.deepEqual(bus.emitted, [
            { name: "endpoint:attribute-changed", payload: { ...change, timestamp: 1_000 } },
        ]);
    });

    test("turns a change of the shape of a stored endpoint into endpoint:shape-changed, with the state the view composes", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, endpointGateway, endpointRepository, sync } = setup();
        await sync.start();
        endpointGateway.shapes.set(KEPT, DIMMABLE_SHAPE);
        endpointRepository.setName(KEPT, "Desk");

        bus.notify("$endpoint:shape-changed", { endpointId: KEPT });

        assert.deepEqual(bus.emitted, [
            {
                name: "endpoint:shape-changed",
                payload: { endpoint: stateOf({ ...recordOf(KEPT), name: "Desk" }, DIMMABLE_SHAPE), timestamp: 1_000 },
            },
        ]);
    });

    test("deletes a stored node that the controller no longer has, and emits node:removed", async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { bus, nodeRepository, sync } = setup();
        await sync.start();

        bus.notify("$node:deleted", { nodeId: NODE });

        assert.equal(nodeRepository.records.has(NODE), false);
        assert.deepEqual(bus.emitted, [{ name: "node:removed", payload: { nodeId: NODE, timestamp: 1_000 } }]);
    });

    test("stop() removes every subscription", async () => {
        const { bus, sync } = setup();
        await sync.start();
        const subscribed = bus.handlerCount;

        await sync.stop();

        assert.ok(subscribed > 0);
        assert.equal(bus.handlerCount, 0);
    });

    test("stop() does nothing before start()", async () => {
        const { sync } = setup();

        await assert.doesNotReject(sync.stop());
    });
});
