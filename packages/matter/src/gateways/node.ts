import "../sdk-config.ts";
import { Crypto, ObserverGroup } from "@matter/main";
import { BasicInformationClient } from "@matter/main/behaviors/basic-information";
import { ElectricalEnergyMeasurement } from "@matter/main/clusters/electrical-energy-measurement";
import { ElectricalPowerMeasurement } from "@matter/main/clusters/electrical-power-measurement";
import { PowerSource } from "@matter/main/clusters/power-source";
import {
    ChangeNotificationService,
    ClientNode,
    ClusterBehavior,
    type CommissioningClient,
    EndpointLifecycle,
    NodeConnectionState,
    type ServerNode,
} from "@matter/main/node";
import {
    type ClusterId,
    ManualPairingCodeCodec,
    NodeId as SdkNodeId,
    type QrCodeData,
    QrPairingCodeCodec,
} from "@matter/main/types";

import { ValidationError } from "@nedalto/contract/common/errors.ts";
import { type EndpointId, type NodeId, parseNodeId, toNodeId } from "@nedalto/contract/common/ids.ts";
import type { DeviceEventBus } from "@nedalto/contract/device-events.ts";
import type { ClusterState } from "@nedalto/contract/endpoint/types.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";
import type { NodeGateway } from "@nedalto/contract/node/ports.ts";
import type { NodeConnection, NodeInfo } from "@nedalto/contract/node/types.ts";

import { endpointIdOf, isExposed, nodeIdOf, peerOf } from "../addressing.ts";
import { classifyCommissioningError, classifyDecommissioningError } from "../classify.ts";
import { attributesOf, clusterStateOf } from "../clusters.ts";
import { deviceNameOf } from "../naming.ts";
import { normalizeInteger } from "../normalize.ts";

const QR_PREFIX = "MT:";

// The clusters of endpoint 0 that hold the state of the device. Any other counts as its administration, which clients
// do not get: see `docs/decisions/0012-administration-and-state-of-a-node.md`.
const NODE_CLUSTERS: readonly ClusterId[] = [
    PowerSource.id,
    ElectricalPowerMeasurement.id,
    ElectricalEnergyMeasurement.id,
];

interface ObservedPeer {
    readonly observers: ObserverGroup;

    // Kept because @matter/node 0.18.2 no longer gives the address of a peer it deletes.
    nodeId: NodeId | undefined;
}

/** What a client calls each state of the connection to a peer, one to one. */
export function toNodeConnection(state: NodeConnectionState): NodeConnection {
    switch (state) {
        case NodeConnectionState.Connected:
            return "connected";
        case NodeConnectionState.Disconnected:
            return "disconnected";
        case NodeConnectionState.Reconnecting:
            return "reconnecting";
        case NodeConnectionState.WaitingForDeviceDiscovery:
            return "waiting-for-discovery";
        default:
            return state satisfies never;
    }
}

const invalidSetupCode = (message: string, cause?: unknown): ValidationError =>
    new ValidationError(`Setup code ${message}`, {
        cause,
        issues: [{ path: "setupCode", message: `setupCode ${message}` }],
    });

/** The `NodeGateway` over the peers of the controller node, which reports what it notices of them on `bus`. */
export class MatterNodeGateway implements NodeGateway {
    readonly #logger: Logger;
    readonly #bus: DeviceEventBus;
    readonly #controller: ServerNode;
    readonly #observers = new ObserverGroup();
    readonly #peers = new Map<ClientNode, ObservedPeer>();

    constructor(logger: Logger, bus: DeviceEventBus, controller: ServerNode) {
        this.#logger = logger;
        this.#bus = bus;
        this.#controller = controller;
        // @matter/node 0.18.2: the peers restored from storage join the collection as it is created, before it can be
        // observed. It also holds the devices discovered and not commissioned, which have no address.
        for (const peer of controller.peers) {
            this.#observePeer(peer);
            this.#nodeIdOf(peer);
        }
        // Not resolved here: the address of a peer cannot be read inside `peers.added`.
        this.#observers.on(controller.peers.added, (peer) => {
            this.#observePeer(peer);
        });
        // @matter/node 0.18.2: a peer leaves this set when it is destroyed, also while the controller closes, which is
        // why `close()` comes first.
        this.#observers.on(controller.peers.deleted, (peer) => {
            const nodeId = this.#nodeIdOf(peer);
            this.#peers.get(peer)?.observers.close();
            this.#peers.delete(peer);
            if (nodeId !== undefined) {
                this.#logger.info("the controller no longer has", nodeId);
                this.#bus.emit("$node:deleted", { nodeId });
            }
        });
        this.#observers.on(controller.env.get(ChangeNotificationService).change, (change) => {
            this.#reportAttributes(change);
        });
    }

    /** Stops reporting the nodes' connections, clusters and structure, and their deletion. */
    close(): void {
        this.#observers.close();
        for (const { observers } of this.#peers.values()) {
            observers.close();
        }
        this.#peers.clear();
    }

    async commission(setupCode: string): Promise<NodeId> {
        const options = this.#commissioningOptions(setupCode);
        // Random, so that no device gets the id of another, even after the Matter storage is lost: see
        // `docs/decisions/0001-identity-of-nodes-endpoints-and-rooms.md`.
        const matterId = SdkNodeId.randomOperationalNodeId(this.#controller.env.get(Crypto));
        const nodeId = toNodeId(matterId);
        try {
            await this.#controller.peers.commission({ ...options, nodeId: matterId });
        } catch (error) {
            const peer = peerOf(this.#controller, nodeId);
            if (peer === undefined) {
                throw classifyCommissioningError(error);
            }
            // @matter/node 0.18.2: a peer with an address has joined, and only the first read of its structure failed,
            // which leaves it without a subscription. Started again, it gets one, which reads the structure once the
            // device answers.
            this.#logger.warn("joined, but its structure could not be read yet", nodeId, error);
            await peer.start();
        }
        this.#logger.info("commissioned", nodeId);
        return nodeId;
    }

    async decommission(nodeId: NodeId, force = false): Promise<void> {
        const peer = this.#peer(nodeId);
        try {
            // `delete()` forgets the node without contacting the device; `decommission()` removes our fabric from it.
            // @matter/node 0.18.2: both delete the peer, and with it report it deleted, before they return.
            await (force ? peer.delete() : peer.decommission());
        } catch (error) {
            throw classifyDecommissioningError(nodeId, error);
        }
        this.#logger.info("decommissioned", nodeId, force ? "forced" : "from the fabric");
    }

    list(): readonly NodeId[] {
        // The address that `peerOf` reads too, so that every node listed resolves. @matter/node 0.18.2 sets it when it
        // commissions a device (`CommissioningClient`): one that was discovered and never commissioned has none.
        return [...this.#controller.peers].flatMap((peer) => nodeIdOf(peer) ?? []);
    }

    connectionOf(nodeId: NodeId): NodeConnection {
        const peer = peerOf(this.#controller, nodeId);
        return peer === undefined ? "disconnected" : toNodeConnection(peer.lifecycle.connectionState);
    }

    clustersOf(nodeId: NodeId): readonly ClusterState[] {
        const peer = peerOf(this.#controller, nodeId);
        if (!peer?.lifecycle.isSeeded) {
            return [];
        }
        return NODE_CLUSTERS.flatMap((clusterId) => {
            const behavior = peer.behaviors.forCluster(clusterId);
            return behavior === undefined ? [] : clusterStateOf(peer, behavior);
        });
    }

    getInfo(nodeId: NodeId): NodeInfo | null {
        const peer = this.#peer(nodeId);
        // @matter/node 0.18.2: until then the node has no Basic Information to read.
        if (!peer.lifecycle.isSeeded) {
            return null;
        }
        const basic = peer.stateOf(BasicInformationClient);
        return {
            id: nodeId,
            matterId: normalizeInteger(parseNodeId(nodeId)),
            commissionedAt: peer.state.commissioning.commissionedAt ?? null,
            deviceName: deviceNameOf(peer, peer),
            vendorName: basic.vendorName,
            productName: basic.productName,
            vendorId: basic.vendorId,
            productId: basic.productId,
            hardwareVersion: basic.hardwareVersion,
            softwareVersion: basic.softwareVersion,
            softwareVersionString: basic.softwareVersionString,
        };
    }

    endpointsOf(nodeId: NodeId): readonly EndpointId[] {
        const peer = this.#peer(nodeId);
        if (!peer.lifecycle.isSeeded) {
            return [];
        }
        // @matter/node 0.18.2: `endpoints` indexes the whole tree, unlike `parts`, which holds only the direct children
        // and would miss what a bridge exposes.
        return peer.endpoints.filter(isExposed).map((endpoint) => endpointIdOf(nodeId, endpoint));
    }

    #observePeer(peer: ClientNode): void {
        // @matter/general 0.18.2: a group holds on to what it observes until it is closed, so each peer has its own,
        // which goes when the peer does.
        const observers = new ObserverGroup();
        this.#peers.set(peer, { observers, nodeId: undefined });
        observers.on(peer.lifecycle.connectionStateChanged, (state) => {
            this.#report(peer, (nodeId) => {
                this.#bus.emit("$node:connection-changed", { nodeId, connection: toNodeConnection(state) });
            });
        });
        observers.on(peer.lifecycle.changed, (change, endpoint) => {
            // The peer is endpoint 0, which is not exposed but gives the node its clusters. @matter/node 0.18.2: the
            // first read of the structure reports each one as it is installed, and `seeded` then stands for them all.
            if (endpoint === peer) {
                if (change === EndpointLifecycle.Change.ServersChanged && peer.lifecycle.isSeeded) {
                    this.#report(peer, (nodeId) => {
                        this.#bus.emit("$node:shape-changed", { nodeId });
                    });
                }
                return;
            }
            if (change === EndpointLifecycle.Change.PartsReady || change === EndpointLifecycle.Change.Destroyed) {
                this.#report(peer, (nodeId) => {
                    this.#bus.emit("$node:endpoints-changed", { nodeId });
                });
            } else if (change === EndpointLifecycle.Change.ServersChanged) {
                this.#report(peer, (nodeId) => {
                    this.#bus.emit("$endpoint:shape-changed", { endpointId: endpointIdOf(nodeId, endpoint) });
                });
            }
        });
        observers.on(peer.lifecycle.seeded, () => {
            this.#report(peer, (nodeId) => {
                this.#bus.emit("$node:shape-changed", { nodeId });
                this.#bus.emit("$node:endpoints-changed", { nodeId });
            });
        });
    }

    // @matter/node 0.18.2: the service reports the changes of every endpoint, those of the controller too, and only the
    // root of a peer is a `ClientNode`. Until it is seeded, `clustersOf` gives no cluster that could change.
    #reportAttributes(change: ChangeNotificationService.Change): void {
        if (change.kind !== "update" || !ClusterBehavior.is(change.behavior)) {
            return;
        }
        const { endpoint, behavior, properties } = change;
        const clusterId = behavior.cluster.id;
        if (!(endpoint instanceof ClientNode) || !endpoint.lifecycle.isSeeded || !NODE_CLUSTERS.includes(clusterId)) {
            return;
        }
        this.#report(endpoint, (nodeId) => {
            for (const { id, value } of attributesOf(endpoint, behavior, properties)) {
                this.#bus.emit("$node:attribute-changed", { nodeId, clusterId, attributeId: id, value });
            }
        });
    }

    // Nothing is reported of a peer with no address yet, nor of one being deleted: its deletion destroys each of its
    // endpoints, which is not a change of its structure, and `peers.deleted` reports it.
    #report(peer: ClientNode, emit: (nodeId: NodeId) => void): void {
        if (peer.lifecycle.isGone) {
            return;
        }
        const nodeId = this.#nodeIdOf(peer);
        if (nodeId !== undefined) {
            emit(nodeId);
        }
    }

    // The id is read once the peer has an address and kept from then on.
    #nodeIdOf(peer: ClientNode): NodeId | undefined {
        const observed = this.#peers.get(peer);
        if (observed?.nodeId !== undefined) {
            return observed.nodeId;
        }
        const nodeId = nodeIdOf(peer);
        if (observed !== undefined) {
            observed.nodeId = nodeId;
        }
        return nodeId;
    }

    #commissioningOptions(setupCode: string): CommissioningClient.CommissioningOptions {
        // @matter/node 0.18.2: `pairingCode` is read as a manual pairing code, so a QR payload is decoded here.
        // The manual code is decoded too, so that a mistyped one is refused before the SDK is reached.
        if (!setupCode.startsWith(QR_PREFIX)) {
            try {
                ManualPairingCodeCodec.decode(setupCode);
            } catch (error) {
                throw invalidSetupCode("is not a valid manual pairing code", error);
            }
            return { pairingCode: setupCode };
        }
        let payloads: QrCodeData[];
        try {
            payloads = QrPairingCodeCodec.decode(setupCode);
        } catch (error) {
            throw invalidSetupCode("is not a readable QR payload", error);
        }
        const payload = payloads.length === 1 ? payloads[0] : undefined;
        if (payload === undefined) {
            throw invalidSetupCode(`names ${payloads.length} devices; provide the code of a single device`);
        }
        return { passcode: payload.passcode, discriminator: payload.discriminator };
    }

    #peer(nodeId: NodeId): ClientNode {
        const peer = peerOf(this.#controller, nodeId);
        if (peer === undefined) {
            throw new NodeNotFoundError(nodeId);
        }
        return peer;
    }
}
