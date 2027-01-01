import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { IntegrationError } from "@nedalto/contract/common/errors.ts";
import { toNodeId } from "@nedalto/contract/common/ids.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";
import type { NodeInfo } from "@nedalto/contract/node/types.ts";

import { NodeView } from "../../src/views/node.ts";
import { BATTERY } from "../helpers/fixtures.ts";
import { FakeNodeGateway } from "../helpers/gateway.ts";
import { RecordingLogger } from "../helpers/logger.ts";
import { MemoryNodeRepository } from "../helpers/repository.ts";

const ONLINE = toNodeId(10n);
const OFFLINE = toNodeId(11n);
const MISSING = toNodeId(99n);

const INFO: NodeInfo = {
    id: ONLINE,
    matterId: 10,
    commissionedAt: null,
    deviceName: "Lamp",
    vendorName: "Acme",
    productName: "Lamp",
    vendorId: 0xfff1,
    productId: 0x8000,
    hardwareVersion: 1,
    softwareVersion: 1,
    softwareVersionString: "1.0",
};

function setup(nodeGateway = new FakeNodeGateway()) {
    const nodeRepository = new MemoryNodeRepository();
    nodeRepository.create(ONLINE);
    nodeRepository.create(OFFLINE);
    nodeGateway.connections.set(ONLINE, "connected");
    nodeGateway.clusters.set(ONLINE, [BATTERY]);
    const logger = new RecordingLogger();
    return { logger, nodeGateway, view: new NodeView({ logger, nodeRepository, nodeGateway }) };
}

describe("NodeView", () => {
    test("lists the stored nodes, each with the connection and the clusters the gateway says", () => {
        assert.deepEqual(setup().view.list(), [
            { id: ONLINE, connection: "connected", clusters: [BATTERY] },
            { id: OFFLINE, connection: "disconnected", clusters: [] },
        ]);
    });

    test("get returns the node with the connection and the clusters the gateway says", () => {
        const { view } = setup();

        assert.deepEqual(view.get(ONLINE), { id: ONLINE, connection: "connected", clusters: [BATTERY] });
        assert.deepEqual(view.get(OFFLINE), { id: OFFLINE, connection: "disconnected", clusters: [] });
    });

    test("stateOf gives the node no clusters and writes the error when the gateway fails to give them", () => {
        const failure = new TypeError("bug");
        class FailingGateway extends FakeNodeGateway {
            override clustersOf(): never {
                throw failure;
            }
        }
        const { logger, view } = setup(new FailingGateway());

        assert.deepEqual(view.stateOf({ id: ONLINE }), { id: ONLINE, connection: "connected", clusters: [] });
        assert.deepEqual(logger.calls, [
            { level: "error", values: ["node left without clusters, they could not be read", ONLINE, failure] },
        ]);
    });

    test("get and getInfo throw NodeNotFoundError, naming the node, when the node is not stored", () => {
        const { nodeGateway, view } = setup();
        // The controller may still have a node that the hub does not store: it is not the hub's.
        nodeGateway.infos.set(MISSING, INFO);

        for (const read of [() => view.get(MISSING), () => view.getInfo(MISSING)]) {
            assert.throws(read, (error) => {
                assert.ok(error instanceof NodeNotFoundError);
                assert.equal(error.code, "NOT_FOUND_ERROR");
                assert.deepEqual(error.data, { nodeId: MISSING });
                return true;
            });
        }
    });

    test("getInfo returns what the node reports, and null before the controller has read it", () => {
        const { nodeGateway, view } = setup();
        nodeGateway.infos.set(ONLINE, INFO);
        nodeGateway.infos.set(OFFLINE, null);

        assert.deepEqual(view.getInfo(ONLINE), INFO);
        assert.equal(view.getInfo(OFFLINE), null);
    });

    test("getInfo returns null for a stored node that the controller does not have", () => {
        assert.equal(setup().view.getInfo(OFFLINE), null);
    });

    test("getInfo throws any other error of the gateway", () => {
        const failure = new IntegrationError("broken");
        class FailingGateway extends FakeNodeGateway {
            override getInfo(): never {
                throw failure;
            }
        }

        assert.throws(() => setup(new FailingGateway()).view.getInfo(ONLINE), failure);
    });
});
