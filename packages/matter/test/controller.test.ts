import "../src/sdk-config.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { MemoryStorageDriver } from "@matter/main";
import { OnOffClient, OnOffServer } from "@matter/main/behaviors/on-off";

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

    test("stores the value that a device reports within a minute, without waiting for stop()", async (t) => {
        const network = new TestNetwork(t);
        const { device, manualCode } = await network.startDevice();
        const storage = MemoryStorageDriver.create();
        const { nodeId, restarted } = await network.commissionAndRestart(manualCode, network.environment(storage));
        holdTime(t);
        await passTime(t, restarted.controller.start());
        // @matter/node 0.18.2: what waits is stored as soon as a subscription starts too.
        await passTime(t, untilConnected(restarted, nodeId));
        const reported = restarted.bus.next("$endpoint:attribute-changed");
        const turnedOn = device.endpoints.for(1).act((agent) => {
            agent.get(OnOffServer).state.onOff = true;
        });
        await passTime(t, Promise.all([turnedOn, reported]));

        await passTime(t, new Promise((resolve) => setTimeout(resolve, 60_000)));

        const { peers } = await network.controllerNode(network.environment(storage.clone()));
        assert.ok([...peers].some((peer) => peer.endpoints.for(1).stateOf(OnOffClient).onOff));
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
