import "../../src/sdk-config.ts";
import assert from "node:assert/strict";
import { describe, type TestContext, test } from "node:test";

import { ObserverGroup, VendorId } from "@matter/main";
import { DescriptorServer } from "@matter/main/behaviors/descriptor";
import { ElectricalEnergyMeasurementServer } from "@matter/main/behaviors/electrical-energy-measurement";
import { ElectricalPowerMeasurementServer } from "@matter/main/behaviors/electrical-power-measurement";
import { LevelControlServer } from "@matter/main/behaviors/level-control";
import { PowerSourceBehavior } from "@matter/main/behaviors/power-source";
import { ElectricalEnergyMeasurement } from "@matter/main/clusters/electrical-energy-measurement";
import { ElectricalPowerMeasurement } from "@matter/main/clusters/electrical-power-measurement";
import { PowerSource } from "@matter/main/clusters/power-source";
import { type Endpoint, EndpointLifecycle, NodeConnectionState, type ServerNode } from "@matter/main/node";
import { FabricManager } from "@matter/main/protocol";
import {
    CommissioningFlowType,
    EndpointNumber,
    MeasurementType,
    NodeId as SdkNodeId,
    QrPairingCodeCodec,
} from "@matter/main/types";

import { ValidationError } from "@nedalto/contract/common/errors.ts";
import { type NodeId, parseEndpointId, parseNodeId, toEndpointId, toNodeId } from "@nedalto/contract/common/ids.ts";
import {
    DecommissioningRejectedError,
    NodeNotFoundError,
    NodeUnreachableError,
} from "@nedalto/contract/node/errors.ts";

import { MatterNodeGateway, toNodeConnection } from "../../src/gateways/node.ts";
import { normalizeInteger } from "../../src/normalize.ts";
import { RecordingBus } from "../helpers/bus.ts";
import { reportChange } from "../helpers/change.ts";
import { QuietLogger } from "../helpers/logger.ts";
import { type TestDevice, TestNetwork, untilConnected } from "../helpers/network.ts";
import { holdTime, passTime } from "../helpers/time.ts";

const UNKNOWN = toNodeId(0xdeadn);
const POWER_SOURCE = 0x2f;
const BAT_PERCENT_REMAINING = 0x0c;
const ELECTRICAL_POWER_MEASUREMENT = 0x90;
const ELECTRICAL_ENERGY_MEASUREMENT = 0x91;

// @matter/node 0.18.2: its server cannot be added to a device that has started.
const BatteryBehavior = PowerSourceBehavior.with("Battery");

const isNotFound =
    (nodeId: NodeId) =>
    (error: unknown): boolean => {
        assert.ok(error instanceof NodeNotFoundError);
        assert.equal(error.code, "NOT_FOUND_ERROR");
        assert.deepEqual(error.data, { nodeId });
        return true;
    };

const isInvalidSetupCode =
    (message: RegExp) =>
    (error: unknown): boolean => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.code, "VALIDATION_ERROR");
        const { issues } = error.data;
        assert.equal(issues.length, 1);
        const [issue] = issues;
        assert.ok(issue !== undefined);
        assert.equal(issue.path, "setupCode");
        assert.match(issue.message, message);
        return true;
    };

// Gives `endpoint` a battery at 42 %, as an update of its firmware would once it is commissioned.
function addBattery(endpoint: Endpoint): void {
    endpoint.behaviors.require(BatteryBehavior, {
        status: PowerSource.PowerSourceStatus.Active,
        order: 0,
        description: "Battery",
        batPercentRemaining: 84,
        batChargeLevel: PowerSource.BatChargeLevel.Ok,
        batReplacementNeeded: false,
        batReplaceability: PowerSource.BatReplaceability.UserReplaceable,
        endpointList: [],
    });
}

// A started light that runs on a battery, which it reports at its root.
async function startBatteryLight(network: TestNetwork): Promise<TestDevice> {
    const target = await network.startDevice();
    addBattery(target.device);
    return target;
}

const accuracyOf = (measurementType: MeasurementType) => ({
    measurementType,
    measured: true,
    minMeasuredValue: 0,
    maxMeasuredValue: 1_000_000,
    accuracyRanges: [{ rangeMin: 0, rangeMax: 1_000_000, fixedMax: 1 }],
});

// Gives the root of `device` a meter of its power and one of its energy.
function addMeters(device: ServerNode): void {
    device.behaviors.require(ElectricalPowerMeasurementServer.with("AlternatingCurrent"), {
        powerMode: ElectricalPowerMeasurement.PowerMode.Ac,
        numberOfMeasurementTypes: 1,
        accuracy: [accuracyOf(MeasurementType.ActivePower)],
        activePower: 5_000,
    });
    device.behaviors.require(ElectricalEnergyMeasurementServer.with("ImportedEnergy", "CumulativeEnergy"), {
        accuracy: accuracyOf(MeasurementType.ElectricalEnergy),
        cumulativeEnergyImported: new ElectricalEnergyMeasurement.EnergyMeasurement({ energy: 7_000 }),
    });
}

// A gateway built over a controller that has already commissioned the device and connected to it, as over the peers
// restored from storage.
async function gatewayOverPeer<T extends TestDevice>(t: TestContext, start: (network: TestNetwork) => Promise<T>) {
    const network = new TestNetwork(t);
    const target = await start(network);
    const peer = await network.peer(target.manualCode);
    // A device closed before the subscription is live leaves the peer retrying, which holds up the end of the test.
    if (peer.lifecycle.connectionState !== NodeConnectionState.Connected) {
        await new Promise<void>((resolve) => {
            function connected(state: NodeConnectionState): void {
                if (state === NodeConnectionState.Connected) {
                    peer.lifecycle.connectionStateChanged.off(connected);
                    resolve();
                }
            }
            peer.lifecycle.connectionStateChanged.on(connected);
        });
    }
    const bus = new RecordingBus();
    const gateway = new MatterNodeGateway(new QuietLogger(), bus, peer.owner);
    t.after(() => gateway.close());
    // Not `peer.peerAddress`, which @matter/node 0.18.2 keeps once read and would stand in for what the gateway keeps.
    const address = peer.state.commissioning.peerAddress;
    assert.ok(address !== undefined);
    // Observed after the gateway, so that when it resolves the gateway has already had its turn.
    const nextChange = (): Promise<void> =>
        new Promise((resolve) => {
            peer.lifecycle.connectionStateChanged.once(() => resolve());
        });
    return { target, peer, nodeId: toNodeId(address.nodeId), bus, gateway, nextChange };
}

// The peers of `server` with no address, which are devices it discovered and never commissioned.
const discovered = (server: ServerNode) => [...server.peers].filter((peer) => peer.peerAddress === undefined);
// The node of each event on `bus`, once each.
const nodeIdsOf = (bus: RecordingBus) =>
    new Set(
        bus.emitted.map(({ payload }) =>
            typeof payload === "object" && payload !== null && "nodeId" in payload ? payload.nodeId : payload,
        ),
    );

describe("toNodeConnection", () => {
    const cases = [
        { state: NodeConnectionState.Connected, connection: "connected" },
        { state: NodeConnectionState.Reconnecting, connection: "reconnecting" },
        { state: NodeConnectionState.WaitingForDeviceDiscovery, connection: "waiting-for-discovery" },
        { state: NodeConnectionState.Disconnected, connection: "disconnected" },
    ];
    for (const { state, connection } of cases) {
        test(`translates ${NodeConnectionState[state]} to ${connection}`, () => {
            assert.equal(toNodeConnection(state), connection);
        });
    }
});

describe("MatterNodeGateway", () => {
    test("commission joins the device of a manual pairing code and returns its node once its structure is read", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const { controller } = await network.startController();

        const nodeId = await controller.node.commission(manualCode);

        // Endpoint 0 holds the administration of the node, so the light is never it.
        assert.deepEqual(controller.node.endpointsOf(nodeId), [toEndpointId(nodeId, 1)]);
        assert.equal(controller.node.getInfo(nodeId)?.id, nodeId);
    });

    test("commission gives a node an id that a controller with a new storage does not give again", async (t) => {
        const network = new TestNetwork(t);
        const { qrCode } = await network.startDevice();
        const { controller } = await network.startController();
        const { qrCode: otherCode } = await network.startDevice();
        const { controller: renewed } = await network.startController();

        const nodeId = await controller.node.commission(qrCode);
        const otherId = await renewed.node.commission(otherCode);

        assert.notEqual(otherId, nodeId);
    });

    test("commission keeps a device that stops answering as it joins, whose endpoints come once it answers", async (t) => {
        const network = new TestNetwork(t);
        const { qrCode, device } = await network.startDevice();
        const server = await network.controllerNode();
        const bus = new RecordingBus();
        const warnings: unknown[][] = [];
        function warn(...values: unknown[]): void {
            warnings.push(values);
        }
        const gateway = new MatterNodeGateway(Object.assign(new QuietLogger(), { warn }), bus, server);
        t.after(() => gateway.close());
        await server.start();
        const joined = new Promise<() => void>((resolve) => {
            server.peers.added.on((peer) => {
                // @matter/node 0.18.2: emitted between the end of the commissioning and the first read.
                peer.lifecycle.commissioned.once(() => {
                    holdTime(t);
                    resolve(network.unplug(device));
                });
            });
        });

        const commissioning = gateway.commission(qrCode);
        const plugIn = await joined;
        const nodeId = await passTime(t, commissioning);

        assert.deepEqual(gateway.list(), [nodeId]);
        assert.deepEqual(gateway.endpointsOf(nodeId), []);
        assert.deepEqual(
            warnings.map(([, id]) => id),
            [nodeId],
        );

        const connected = bus.next("$node:connection-changed", ({ connection }) => connection === "connected");
        plugIn();
        await passTime(t, connected);

        assert.equal(gateway.endpointsOf(nodeId).length, 1);
    });

    test("commission joins the device of a QR payload", async (t) => {
        const network = new TestNetwork(t);
        const { qrCode } = await network.startDevice();
        const { controller } = await network.startController();

        const nodeId = await controller.node.commission(qrCode);

        assert.equal(controller.node.endpointsOf(nodeId).length, 1);
    });

    test("commission throws ValidationError for a manual pairing code with a wrong check digit", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const { controller } = await network.startController();
        const lastDigit = Number(manualCode.at(-1));
        const mistyped = `${manualCode.slice(0, -1)}${(lastDigit + 1) % 10}`;

        await assert.rejects(controller.node.commission(mistyped), isInvalidSetupCode(/manual pairing code/));
    });

    test("commission throws ValidationError for a QR payload that names several devices", async (t) => {
        const network = new TestNetwork(t);
        const { controller } = await network.startController();
        const device = {
            version: 0,
            vendorId: VendorId(0xfff1),
            flowType: CommissioningFlowType.Standard,
            discoveryCapabilities: 4,
        };
        const qrCode = QrPairingCodeCodec.encode([
            { ...device, productId: 0x8000, discriminator: 3841, passcode: 20202022 },
            { ...device, productId: 0x8001, discriminator: 3842, passcode: 20202023 },
        ]);

        await assert.rejects(controller.node.commission(qrCode), isInvalidSetupCode(/names 2 devices/));
    });

    test("commission throws ValidationError for a QR payload that cannot be read", async (t) => {
        const network = new TestNetwork(t);
        const { controller } = await network.startController();

        await assert.rejects(controller.node.commission("MT:NOTAVALIDPAYLOAD"), isInvalidSetupCode(/QR payload/));
    });

    const decommissionCases = [
        {
            force: false,
            title: "removes the fabric from the device",
            // @matter/node 0.18.2: removing the fabric drops the connection before the peer starts going.
            emitted: (nodeId: unknown) => [
                { name: "$node:connection-changed", payload: { nodeId, connection: "reconnecting" } },
                { name: "$node:deleted", payload: { nodeId } },
            ],
        },
        {
            force: true,
            title: "when forced leaves the fabric on the device",
            emitted: (nodeId: unknown) => [{ name: "$node:deleted", payload: { nodeId } }],
        },
    ];
    for (const { force, title, emitted } of decommissionCases) {
        test(`decommission ${title}, and reports the node deleted before it returns and no change of its endpoints`, async (t) => {
            const network = new TestNetwork(t);
            const bridge = await network.startBridge();
            const started = await network.startController();
            const { controller, bus } = started;
            const nodeId = await controller.node.commission(bridge.manualCode);
            await untilConnected(started, nodeId);
            const before = bus.emitted.length;

            await controller.node.decommission(nodeId, force);

            assert.deepEqual(bus.emitted.slice(before), emitted(nodeId));
            assert.throws(() => controller.node.getInfo(nodeId), isNotFound(nodeId));
            assert.equal(bridge.device.lifecycle.isCommissioned, force);
        });
    }

    test("decommission throws NodeNotFoundError for an unknown node", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const { controller } = await network.startController();
        await controller.node.commission(manualCode);

        await assert.rejects(controller.node.decommission(UNKNOWN), isNotFound(UNKNOWN));
    });

    test("decommission rejects a second call for a node that is being decommissioned", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode, device } = await network.startDevice();
        const started = await network.startController();
        const { controller } = started;
        const nodeId = await controller.node.commission(manualCode);
        await untilConnected(started, nodeId);

        const [first, second] = await Promise.allSettled([
            controller.node.decommission(nodeId),
            controller.node.decommission(nodeId),
        ]);

        assert.equal(first.status, "fulfilled");
        assert.equal(second.status, "rejected");
        const error = second.reason;
        assert.ok(error instanceof DecommissioningRejectedError);
        assert.equal(error.code, "CONFLICT_ERROR");
        assert.deepEqual(error.data, { nodeId, reason: "in-progress" });
        assert.equal(device.lifecycle.isCommissioned, false);
    });

    test("decommission throws NodeUnreachableError and keeps the node when the device does not answer", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode, device } = await network.startDevice();
        const started = await network.startController();
        const { controller, bus } = started;
        const nodeId = await controller.node.commission(manualCode);
        await untilConnected(started, nodeId);
        await device.close();
        // @matter/protocol 0.18.2: the controller gives up after 90 s on a device that does not answer.
        holdTime(t);

        await assert.rejects(passTime(t, controller.node.decommission(nodeId)), (error: unknown) => {
            assert.ok(error instanceof NodeUnreachableError);
            assert.equal(error.code, "UNREACHABLE_ERROR");
            assert.deepEqual(error.data, { nodeId, reason: "no-response" });
            return true;
        });
        assert.equal(controller.node.getInfo(nodeId)?.id, nodeId);
        assert.deepEqual(
            bus.emitted.filter(({ name }) => name === "$node:deleted"),
            [],
        );
    });

    test("getInfo returns what the device reports about itself, and its name as deviceNameOf gives it", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice({ nodeLabel: "Kitchen light \0" });
        const { controller } = await network.startController();
        const before = Date.now();
        const nodeId = await controller.node.commission(manualCode);
        const after = Date.now();

        const reported = controller.node.getInfo(nodeId);

        assert.ok(reported !== null);
        const { commissionedAt, ...info } = reported;

        assert.deepEqual(info, {
            id: nodeId,
            matterId: normalizeInteger(parseNodeId(nodeId)),
            deviceName: "Kitchen light",
            vendorName: "Nedalto Test",
            productName: "Test Light",
            vendorId: 0xfff1,
            productId: 0x8000,
            hardwareVersion: 2,
            softwareVersion: 3,
            softwareVersionString: "3.0.0",
        });
        assert.ok(commissionedAt !== null && commissionedAt >= before && commissionedAt <= after);
    });

    test("getInfo tags a Matter node id beyond the safe range", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const peer = await network.peer(manualCode, { nodeId: SdkNodeId(2n ** 60n + 1n) });
        assert.ok(peer.owner !== undefined);
        const gateway = new MatterNodeGateway(new QuietLogger(), new RecordingBus(), peer.owner);
        t.after(() => gateway.close());

        assert.deepEqual(gateway.getInfo(toNodeId(2n ** 60n + 1n))?.matterId, { $integer: "1152921504606846977" });
    });

    test("getInfo throws NodeNotFoundError on a controller that has commissioned nothing", async (t) => {
        const network = new TestNetwork(t);
        const { controller } = await network.startController();

        assert.throws(() => controller.node.getInfo(UNKNOWN), isNotFound(UNKNOWN));
    });

    test("getInfo throws NodeNotFoundError for a node the controller does not have", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const { controller } = await network.startController();
        await controller.node.commission(manualCode);

        assert.throws(() => controller.node.getInfo(UNKNOWN), isNotFound(UNKNOWN));
    });

    test("connectionOf is disconnected for an unknown node", async (t) => {
        const network = new TestNetwork(t);
        const { controller } = await network.startController();

        assert.equal(controller.node.connectionOf(UNKNOWN), "disconnected");
    });

    test("reports the connection of a node of the storage up to connected when the controller restarts", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const { nodeId, restarted } = await network.commissionAndRestart(manualCode);
        const changes: unknown[] = [];
        restarted.bus.on("$node:connection-changed", ({ nodeId: id, connection }) => changes.push([id, connection]));
        const connected = restarted.bus.next(
            "$node:connection-changed",
            ({ connection }) => connection === "connected",
        );

        await restarted.controller.start();
        await connected;

        assert.deepEqual(changes, [
            [nodeId, "reconnecting"],
            [nodeId, "connected"],
        ]);
        assert.equal(restarted.controller.node.connectionOf(nodeId), "connected");
    });

    test("reports the connection of a node commissioned after the gateway was built", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const { controller, bus } = await network.startController();
        const connected = bus.next("$node:connection-changed", ({ connection }) => connection === "connected");

        const nodeId = await controller.node.commission(manualCode);

        // @matter/node 0.18.2: `commission()` returns after the initial read, before the subscription is live.
        assert.equal(controller.node.connectionOf(nodeId), "reconnecting");
        assert.equal((await connected).nodeId, nodeId);
    });

    test("reports a value other than connected, the same that connectionOf gives, when the device stops", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode, device } = await network.startDevice();
        const started = await network.startController();
        const { controller, bus } = started;
        const nodeId = await controller.node.commission(manualCode);
        await untilConnected(started, nodeId);
        const stopped = bus.next("$node:connection-changed", ({ connection }) => connection !== "connected");

        await device.close();

        const { nodeId: id, connection } = await stopped;
        assert.equal(id, nodeId);
        assert.equal(controller.node.connectionOf(nodeId), connection);
    });

    test("reports nothing after close()", async (t) => {
        const { target, peer, bus, gateway, nextChange } = await gatewayOverPeer(t, startBatteryLight);
        const changed = nextChange();

        gateway.close();
        reportChange(peer, "powerSource");
        await target.device.close();
        await changed;

        assert.deepEqual(bus.emitted, []);
    });

    test("reports a node of the storage that the SDK deletes, and no change of its endpoints", async (t) => {
        const { peer, nodeId, bus } = await gatewayOverPeer(t, (network) => network.startBridge());

        await peer.delete();

        assert.deepEqual(bus.emitted, [{ name: "$node:deleted", payload: { nodeId } }]);
    });

    test("reports a node deleted when its device leaves the fabric of the hub", async (t) => {
        const network = new TestNetwork(t);
        const { device, manualCode } = await network.startDevice();
        const started = await network.startController();
        const nodeId = await started.controller.node.commission(manualCode);
        await untilConnected(started, nodeId);
        const deleted = started.bus.next("$node:deleted");
        const [fabric] = device.env.get(FabricManager);
        assert.ok(fabric !== undefined);

        // @matter/node 0.18.2: as a device does when another administrator removes the hub with `RemoveFabric`, which
        // the controller learns from the Leave event, over its subscription (`#onLeave` in `Peers.js`).
        await fabric.leave();

        assert.deepEqual(await deleted, { nodeId });
    });

    test("stops observing a peer that the SDK deletes", async (t) => {
        const { peer } = await gatewayOverPeer(t, (network) => network.startDevice());
        assert.equal(peer.lifecycle.connectionStateChanged.isObserved, true);

        await peer.delete();

        assert.equal(peer.lifecycle.connectionStateChanged.isObserved, false);
    });

    test("reports nothing of a device that the controller discovered and did not commission, also after a restart", async (t) => {
        const network = new TestNetwork(t);
        // Commissionable while the other one is commissioned: @matter/node 0.18.2 discovers it then and keeps it as a
        // peer.
        await network.startDevice();
        const { manualCode } = await network.startDevice();
        const environment = network.environment();
        const first = await network.controllerNode(environment);
        const firstBus = new RecordingBus();
        const firstGateway = new MatterNodeGateway(new QuietLogger(), firstBus, first);
        await first.start();
        const [nodeId] = await Promise.all([
            firstGateway.commission(manualCode),
            // @matter/node 0.18.2: until then the device still has something to send, and takes up to 5 s to close.
            firstBus.next("$node:connection-changed", ({ connection }) => connection === "connected"),
        ]);
        const endpoints = firstGateway.endpointsOf(nodeId);
        const discoveredBefore = discovered(first).length;
        firstGateway.close();
        await first.close();
        const second = await network.controllerNode(environment);
        const secondBus = new RecordingBus();
        const secondGateway = new MatterNodeGateway(new QuietLogger(), secondBus, second);
        t.after(() => secondGateway.close());
        const connected = secondBus.next("$node:connection-changed", ({ connection }) => connection === "connected");
        await second.start();
        await connected;

        assert.equal(discoveredBefore, 1);
        assert.equal(discovered(second).length, 1);
        assert.deepEqual(new Set(endpoints.map((id) => parseEndpointId(id).nodeId)), new Set([nodeId]));
        assert.deepEqual(nodeIdsOf(firstBus), new Set([nodeId]));
        assert.deepEqual(nodeIdsOf(secondBus), new Set([nodeId]));
        assert.throws(() => secondGateway.getInfo(UNKNOWN), isNotFound(UNKNOWN));
        assert.equal(secondGateway.connectionOf(UNKNOWN), "disconnected");
    });

    test("list gives the nodes that the controller commissioned, and not a device that it only discovered", async (t) => {
        const network = new TestNetwork(t);
        // Commissionable while the other one is commissioned: @matter/node 0.18.2 discovers it then and keeps it as a
        // peer.
        await network.startDevice();
        const { manualCode } = await network.startDevice();
        const server = await network.controllerNode();
        const gateway = new MatterNodeGateway(new QuietLogger(), new RecordingBus(), server);
        t.after(() => gateway.close());
        await server.start();

        const nodeId = await gateway.commission(manualCode);

        assert.equal(discovered(server).length, 1);
        assert.deepEqual(gateway.list(), [nodeId]);
    });

    test("reports a change of the endpoints when the bridge gains a light, which endpointsOf then has", async (t) => {
        const network = new TestNetwork(t);
        const bridge = await network.startBridge();
        const { controller, bus } = await network.startController();
        const nodeId = await controller.node.commission(bridge.manualCode);
        const endpoints = controller.node.endpointsOf(nodeId);
        // Within the notice, before anything else could run.
        const listed = new Promise((resolve) => {
            const unsubscribe = bus.on("$node:endpoints-changed", ({ nodeId: id }) => {
                const now = controller.node.endpointsOf(id);
                if (now.length > endpoints.length) {
                    unsubscribe();
                    resolve(now);
                }
            });
        });

        const light = await bridge.addLight("light-3");

        assert.deepEqual(await listed, [...endpoints, toEndpointId(nodeId, light.number)]);
    });

    test("reports a change of the endpoints when the bridge loses a light, which endpointsOf then leaves out", async (t) => {
        const network = new TestNetwork(t);
        const bridge = await network.startBridge();
        const { controller, bus } = await network.startController();
        const nodeId = await controller.node.commission(bridge.manualCode);
        const endpoints = controller.node.endpointsOf(nodeId);
        const light = await bridge.addLight("light-3");
        await bus.next("$node:endpoints-changed", () => controller.node.endpointsOf(nodeId).length === 4);
        const listed = new Promise((resolve) => {
            const unsubscribe = bus.on("$node:endpoints-changed", ({ nodeId: id }) => {
                const now = controller.node.endpointsOf(id);
                if (now.length === endpoints.length) {
                    unsubscribe();
                    resolve(now);
                }
            });
        });

        await light.delete();

        assert.deepEqual(await listed, endpoints);
    });

    test("endpointsOf leaves out an endpoint that is installed and not ready yet", async (t) => {
        const { target, peer, nodeId, gateway, bus } = await gatewayOverPeer(t, (network) => network.startBridge());
        const whileInstalling: unknown[] = [];
        const observers = new ObserverGroup();
        t.after(() => observers.close());
        observers.on(peer.lifecycle.changed, (change, endpoint) => {
            if (change === EndpointLifecycle.Change.Installed) {
                assert.equal(peer.endpoints.has(endpoint.number), true);
                whileInstalling.push(gateway.endpointsOf(nodeId).length);
            }
        });
        const gained = bus.next("$node:endpoints-changed", () => gateway.endpointsOf(nodeId).length === 4);

        await target.addLight("light-3");
        await gained;

        assert.deepEqual(whileInstalling, [3]);
    });

    test("endpointsOf gives none and getInfo null until the node is seeded, and the notice of seeded reports a change", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const peer = await network.peer(manualCode, { autoStateInitialize: false, autoSubscribe: false });
        assert.equal(peer.lifecycle.isSeeded, false);
        const bus = new RecordingBus();
        const gateway = new MatterNodeGateway(new QuietLogger(), bus, peer.owner);
        t.after(() => gateway.close());
        const address = peer.peerAddress;
        assert.ok(address !== undefined);
        const nodeId = toNodeId(address.nodeId);

        assert.deepEqual(gateway.endpointsOf(nodeId), []);
        assert.equal(gateway.getInfo(nodeId), null);

        const seeded = bus.next("$node:endpoints-changed", ({ nodeId: id }) => gateway.endpointsOf(id).length > 0);
        await peer.set({ network: { autoSubscribe: true } });

        assert.deepEqual(await seeded, { nodeId });
        assert.equal(gateway.endpointsOf(nodeId).length, 1);
        assert.equal(gateway.getInfo(nodeId)?.id, nodeId);
    });

    test("clustersOf gives the battery and the meters that the device reports at its root, and nothing else of it", async (t) => {
        const network = new TestNetwork(t);
        const { device, manualCode } = await startBatteryLight(network);
        addMeters(device);
        const { controller } = await network.startController();
        const nodeId = await controller.node.commission(manualCode);

        const clusters = controller.node.clustersOf(nodeId);

        assert.deepEqual(
            clusters.map(({ id }) => id),
            [POWER_SOURCE, ELECTRICAL_POWER_MEASUREMENT, ELECTRICAL_ENERGY_MEASUREMENT],
        );
        assert.deepEqual(
            clusters[0]?.attributes.find(({ id }) => id === BAT_PERCENT_REMAINING),
            { id: BAT_PERCENT_REMAINING, value: 84 },
        );
    });

    test("clustersOf gives none for an unknown node", async (t) => {
        const network = new TestNetwork(t);
        const { controller } = await network.startController();

        assert.deepEqual(controller.node.clustersOf(UNKNOWN), []);
    });

    test("reports one change of the shape of a node when it is seeded, with the connection as it was", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await startBatteryLight(network);
        const peer = await network.peer(manualCode, { autoStateInitialize: false, autoSubscribe: false });
        const bus = new RecordingBus();
        const gateway = new MatterNodeGateway(new QuietLogger(), bus, peer.owner);
        t.after(() => gateway.close());
        const address = peer.peerAddress;
        assert.ok(address !== undefined);
        const nodeId = toNodeId(address.nodeId);
        const changes: unknown[] = [];
        bus.on("$node:connection-changed", ({ connection }) => changes.push(connection));
        bus.on("$node:shape-changed", ({ nodeId: id }) =>
            changes.push([id, gateway.connectionOf(id), gateway.clustersOf(id).map((cluster) => cluster.id)]),
        );
        const connected = bus.next("$node:connection-changed", ({ connection }) => connection === "connected");

        await peer.set({ network: { autoSubscribe: true } });
        await connected;

        assert.deepEqual(changes, [[nodeId, "reconnecting", [POWER_SOURCE]], "connected"]);
    });

    test("clustersOf gives none, and no change of one is reported, while the node is not seeded", async (t) => {
        const { peer, nodeId, bus, gateway } = await gatewayOverPeer(t, async (network) => {
            const target = await startBatteryLight(network);
            // @matter/node 0.18.2: a node is not seeded while its root names an endpoint of which nothing has come.
            await target.device.setStateOf(DescriptorServer, { partsList: [EndpointNumber(1), EndpointNumber(9)] });
            return target;
        });
        assert.ok(peer.behaviors.has("powerSource"));

        reportChange(peer, "powerSource");

        assert.deepEqual(gateway.clustersOf(nodeId), []);
        assert.deepEqual(bus.emitted, []);
    });

    test("reports a change of the shape of a node whose device gains a battery, which clustersOf then has", async (t) => {
        const { target, nodeId, bus, gateway } = await gatewayOverPeer(t, (network) => network.startDevice());
        const changed = bus.next("$node:shape-changed", () => gateway.clustersOf(nodeId).length > 0);

        addBattery(target.device);

        assert.deepEqual(await changed, { nodeId });
    });

    test("reports the change of an attribute of the battery of a node", async (t) => {
        const { target, nodeId, bus } = await gatewayOverPeer(t, startBatteryLight);
        const changed = bus.next("$node:attribute-changed");

        await target.device.setStateOf(BatteryBehavior, { batPercentRemaining: 20 });
        await changed;

        const payload = { nodeId, clusterId: POWER_SOURCE, attributeId: BAT_PERCENT_REMAINING, value: 20 };
        assert.deepEqual(bus.emitted, [{ name: "$node:attribute-changed", payload }]);
    });

    test("reports no change of the battery of an endpoint as one of its node", async (t) => {
        const { target, peer, bus } = await gatewayOverPeer(t, async (network) => {
            const bridge = await network.startBridge();
            const light = await bridge.addLight("battery");
            addBattery(light);
            return { ...bridge, number: light.number };
        });

        reportChange(peer.endpoints.for(target.number), "powerSource");

        assert.deepEqual(bus.emitted, []);
    });

    test("reports no change of an attribute that administers the node", async (t) => {
        const { peer, bus } = await gatewayOverPeer(t, startBatteryLight);

        reportChange(peer, "basicInformation");

        assert.deepEqual(bus.emitted, []);
    });

    test("endpointsOf throws NodeNotFoundError for an unknown node", async (t) => {
        const network = new TestNetwork(t);
        const { controller } = await network.startController();

        assert.throws(() => controller.node.endpointsOf(UNKNOWN), isNotFound(UNKNOWN));
    });

    test("reports nothing of endpoint 0 while the device is commissioned", async (t) => {
        const network = new TestNetwork(t);
        const { manualCode } = await network.startDevice();
        const { controller, bus } = await network.startController();

        // @matter/node 0.18.2: the SDK reports the clusters of endpoint 0 changed several times meanwhile.
        const nodeId = await controller.node.commission(manualCode);

        assert.deepEqual(
            bus.emitted.filter(
                ({ name, payload }) =>
                    name === "$endpoint:shape-changed" &&
                    typeof payload === "object" &&
                    payload !== null &&
                    "endpointId" in payload &&
                    payload.endpointId === toEndpointId(nodeId, 0),
            ),
            [],
        );
    });

    test("reports a change of the shape of a bridged light when it gains a cluster", async (t) => {
        const network = new TestNetwork(t);
        const bridge = await network.startBridge();
        const { controller, bus } = await network.startController();
        const nodeId = await controller.node.commission(bridge.manualCode);
        const light = await bridge.addLight("light-3");
        await bus.next("$node:endpoints-changed", () => controller.node.endpointsOf(nodeId).length === 4);
        const changed = bus.next("$endpoint:shape-changed");

        light.behaviors.require(LevelControlServer);

        assert.deepEqual(await changed, { endpointId: toEndpointId(nodeId, light.number) });
    });
});
