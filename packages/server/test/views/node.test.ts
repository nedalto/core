import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { IntegrationError } from "@nedalto/contract/common/errors.ts";
import { toNodeId } from "@nedalto/contract/common/ids.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";
import type { NodeInfo } from "@nedalto/contract/node/types.ts";

import { NodeView } from "../../src/views/node.ts";
import { FakeNodeGateway } from "../helpers/gateway.ts";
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
    return { nodeGateway, view: new NodeView({ nodeRepository, nodeGateway }) };
}

describe("NodeView", () => {
    test("lists the stored nodes, each with the connection the gateway says", () => {
        assert.deepEqual(setup().view.list(), [
            { id: ONLINE, connection: "connected" },
            { id: OFFLINE, connection: "disconnected" },
        ]);
    });

    test("get returns the node with the connection the gateway says", () => {
        const { view } = setup();

        assert.deepEqual(view.get(ONLINE), { id: ONLINE, connection: "connected" });
        assert.deepEqual(view.get(OFFLINE), { id: OFFLINE, connection: "disconnected" });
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
