import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { connect, isRecord, nodeConnected } from "./helpers/client.ts";
import { startLight } from "./helpers/device.ts";
import { startHub } from "./helpers/hub.ts";

describe("decommissioning", () => {
    test("removes the node and its endpoints, and the device can be commissioned again", async (t) => {
        const light = await startLight(t);
        const hub = await startHub(t);
        const client = await connect(t, hub.url);
        await client.call("hub.subscribe");
        const id = await client.call("node.commission", { setupCode: light.manualPairingCode });

        await client.call("node.decommission", { id });

        await client.notification("node:removed", (params) => isRecord(params) && params.nodeId === id);
        assert.deepEqual(await client.call("node.list"), []);
        assert.deepEqual(await client.call("endpoint.list"), []);
        // @matter/node 0.18.1: a device that lost its last fabric resets and is commissionable again; one that kept
        // the hub's is not.
        const again = await client.call("node.commission", { setupCode: light.manualPairingCode });
        await nodeConnected(client, again);
    });
});
