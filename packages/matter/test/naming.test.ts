import "../src/sdk-config.ts";
import assert from "node:assert/strict";
import { describe, type TestContext, test } from "node:test";

import { BridgedDeviceBasicInformationServer } from "@matter/main/behaviors/bridged-device-basic-information";
import { OnOffLightDevice } from "@matter/main/devices/on-off-light";
import { type ClientNode, Endpoint } from "@matter/main/node";

import { deviceNameOf, renamedBy } from "../src/naming.ts";
import { changeOf } from "./helpers/change.ts";
import { TestNetwork } from "./helpers/network.ts";

const BRIDGED = "bridgedDeviceBasicInformation";

interface Names {
    readonly nodeLabel?: string;
    readonly productLabel?: string;
    readonly productName?: string;
}

// The names that `deviceNameOf` gives to bridged lights that report each of `lights`.
async function namesOf(t: TestContext, ...lights: Names[]): Promise<(string | null)[]> {
    const network = new TestNetwork(t);
    const bridge = await network.startBridge();
    const endpoints = await Promise.all(
        lights.map((names, index) => {
            const id = `named-${index}`;
            return bridge.add(
                new Endpoint(OnOffLightDevice.with(BridgedDeviceBasicInformationServer), {
                    id,
                    bridgedDeviceBasicInformation: { ...names, uniqueId: id, reachable: true },
                }),
            );
        }),
    );
    const peer = await network.peer(bridge.manualCode);
    return endpoints.map(({ number }) => deviceNameOf(peer, peer.endpoints.for(number)));
}

// A bridge with a light at 2, another at 3, and a strip at 60 whose outlets are at 50 and 51.
async function peerWithStrip(t: TestContext): Promise<ClientNode> {
    const network = new TestNetwork(t);
    const bridge = await network.startBridge();
    await bridge.addStrip("strip", [60, 50, 51]);
    return network.peer(bridge.manualCode);
}

describe("deviceNameOf", () => {
    test("gives the label of the device, or else its product label, its product name or null", async (t) => {
        const names = await namesOf(
            t,
            { nodeLabel: "Lamp", productLabel: "Color bulb", productName: "LCT001" },
            { productLabel: "Color bulb", productName: "LCT001" },
            { productName: "LCT001" },
            {},
        );

        assert.deepEqual(names, ["Lamp", "Color bulb", "LCT001", null]);
    });

    test("leaves out the white space at the ends of a name and its NULs, and a name that is nothing else", async (t) => {
        const names = await namesOf(
            t,
            { nodeLabel: " Lamp\n" },
            { nodeLabel: "\0\0", productName: "LCT001" },
            { nodeLabel: " " },
        );

        assert.deepEqual(names, ["Lamp", "LCT001", null]);
    });

    test("gives the parts of a bridged device its name, and those of the bridge itself that of the node", async (t) => {
        const peer = await peerWithStrip(t);

        assert.deepEqual(
            new Map([...peer.endpoints].map((endpoint) => [endpoint.number, deviceNameOf(peer, endpoint)])),
            new Map([
                [0, "Test Bridge"],
                [1, "Test Bridge"],
                [2, "light-1"],
                [3, "light-2"],
                [60, "strip"],
                [50, "strip"],
                [51, "strip"],
            ]),
        );
    });
});

describe("renamedBy", () => {
    test("gives the endpoints of the device that a change is about, and of no other", async (t) => {
        const peer = await peerWithStrip(t);
        const numbers = (endpoint: Endpoint, behaviorId: string): Set<number> =>
            new Set(renamedBy(peer, changeOf(endpoint, behaviorId, ["nodeLabel"])).map(({ number }) => number));

        assert.deepEqual(numbers(peer.endpoints.for(60), BRIDGED), new Set([60, 50, 51]));
        assert.deepEqual(numbers(peer, "basicInformation"), new Set([0, 1]));
    });

    test("gives them only for a change of one of its names, or for one that does not say what changed", async (t) => {
        const peer = await peerWithStrip(t);
        const light = peer.endpoints.for(2);
        const isRenamed = (behaviorId: string, properties?: string[]): boolean =>
            renamedBy(peer, changeOf(light, behaviorId, properties)).includes(light);

        for (const properties of [["nodeLabel"], ["productLabel"], ["productName"], undefined]) {
            assert.equal(isRenamed(BRIDGED, properties), true, String(properties));
        }
        assert.equal(isRenamed(BRIDGED, ["reachable"]), false);
        assert.equal(isRenamed("onOff"), false);
    });
});
