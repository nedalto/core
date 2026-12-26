import "../src/sdk-config.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { MemoryStorageDriver } from "@matter/main";

import { isInternalError } from "./helpers/errors.ts";
import { TestNetwork, untilConnected } from "./helpers/network.ts";
import { holdTime, passTime } from "./helpers/time.ts";

describe("MatterController", () => {
    test("node and endpoint are available between start() and stop()", async (t) => {
        const network = new TestNetwork(t);
        const { controller } = network.controller();

        assert.throws(() => controller.node, isInternalError);
        assert.throws(() => controller.endpoint, isInternalError);
        await controller.start();
        assert.doesNotThrow(() => controller.node);
        assert.doesNotThrow(() => controller.endpoint);
        await controller.stop();
        assert.throws(() => controller.node, isInternalError);
        assert.throws(() => controller.endpoint, isInternalError);
    });

    test("stop() does nothing before start()", async (t) => {
        const network = new TestNetwork(t);
        const { controller } = network.controller();

        await assert.doesNotReject(controller.stop());
    });

    test("stores an endpoint that a bridge gains within a minute, without waiting for stop()", async (t) => {
        const network = new TestNetwork(t);
        const bridge = await network.startBridge();
        const storage = MemoryStorageDriver.create();
        const { nodeId, restarted } = await network.commissionAndRestart(
            bridge.manualCode,
            network.environment(storage),
        );
        holdTime(t);
        await passTime(t, restarted.controller.start());
        // @matter/node 0.18.1: what waits is stored as soon as a subscription starts too.
        await passTime(t, untilConnected(restarted, nodeId));
        const gained = restarted.bus.next("$node:endpoints-changed");
        await passTime(t, Promise.all([bridge.addLight("light-3", 51), gained]));

        await passTime(t, new Promise((resolve) => setTimeout(resolve, 60_000)));

        const { peers } = await network.controllerNode(network.environment(storage.clone()));
        assert.ok([...peers].some((peer) => peer.endpoints.has(51)));
    });

    test("stop() reports nothing of the nodes it takes offline", async (t) => {
        const network = new TestNetwork(t);
        const bridge = await network.startBridge();
        const started = await network.startController();
        const { controller, bus } = started;
        const nodeId = await controller.node.commission(bridge.manualCode);
        await untilConnected(started, nodeId);
        const before = bus.emitted.length;

        await controller.stop();

        assert.deepEqual(bus.emitted.slice(before), []);
    });
});
