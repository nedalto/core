import "../sdk-config.ts";
import { Bytes, Crypto, ObserverGroup } from "@matter/main";
import { BasicInformationClient } from "@matter/main/behaviors/basic-information";
import { BridgedDeviceBasicInformationClient } from "@matter/main/behaviors/bridged-device-basic-information";
import {
    ClientCacheBuffer,
    type ClientNode,
    type CommissioningClient,
    type Endpoint,
    EndpointLifecycle,
    NodeConnectionState,
    type ServerNode,
} from "@matter/main/node";
import { ManualPairingCodeCodec, NodeId as SdkNodeId, type QrCodeData, QrPairingCodeCodec } from "@matter/main/types";

import { ValidationError } from "@nedalto/contract/common/errors.ts";
import { type NodeId, parseNodeId, toNodeId } from "@nedalto/contract/common/ids.ts";
import { NAME_MAX_BYTES } from "@nedalto/contract/common/names.ts";
import type { DeviceEventBus } from "@nedalto/contract/device-events.ts";
import type { DeviceEndpoint } from "@nedalto/contract/endpoint/types.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";
import type { NodeGateway } from "@nedalto/contract/node/ports.ts";
import type { NodeConnection, NodeInfo } from "@nedalto/contract/node/types.ts";

import { endpointIdOf, isExposed, nodeIdOf, peerOf } from "../addressing.ts";
import { classifyCommissioningError, classifyDecommissioningError } from "../classify.ts";
import { normalizeInteger } from "../normalize.ts";

const QR_PREFIX = "MT:";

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

const nonBlank = (value: string | undefined): string | undefined => value?.trim() || undefined;

// The label of the nearest endpoint, from `endpoint` up, whose Bridged Device Basic Information gives one, so that the
// outlets of a bridged power strip take the name of the strip; otherwise that of the node.
function labelOf(peer: ClientNode, endpoint: Endpoint): string {
    for (
        let current: Endpoint | undefined = endpoint;
        current !== undefined && current !== peer;
        current = current.owner
    ) {
        if (current.behaviors.has(BridgedDeviceBasicInformationClient)) {
            const bridged = current.stateOf(BridgedDeviceBasicInformationClient);
            const name = nonBlank(bridged.nodeLabel) ?? nonBlank(bridged.productName);
            if (name !== undefined) {
                return name;
            }
        }
    }
    const basic = peer.stateOf(BasicInformationClient);
    return nonBlank(basic.nodeLabel) ?? nonBlank(basic.productName) ?? "Matter Device";
}

// The name that the hub gives the endpoint, until a client renames it: its label, cut to the bytes of UTF-8 that a name
// holds and without the white space that the cut can leave at its end.
// A label holds no more (Matter Core 1.6.1 §7.19.2.40 counts a character string in octets of UTF-8, and NodeLabel holds
// at most 32 in @matter/model 0.18.2), but a device can report a longer one: @matter/types 0.18.2 checks the length of
// a string it decodes only when it cuts it at a U+001F (`TlvString.js`), and @matter/node 0.18.2 keeps what a peer
// reports without checking it (`DatasourceCache.js`).
const defaultName = (peer: ClientNode, endpoint: Endpoint): string =>
    Bytes.truncateUtf8(labelOf(peer, endpoint), NAME_MAX_BYTES).trimEnd();

/** The `NodeGateway` over the peers of the controller node, which reports what it notices of them on `bus`. */
export class MatterNodeGateway implements NodeGateway {
    readonly #logger: Logger;
    readonly #bus: DeviceEventBus;
    readonly #controller: ServerNode;
    readonly #collectionObservers = new ObserverGroup();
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
        this.#collectionObservers.on(controller.peers.added, (peer) => {
            this.#observePeer(peer);
        });
        // @matter/node 0.18.2: a peer leaves this set when it is destroyed, also while the controller closes, which is
        // why `close()` comes first.
        this.#collectionObservers.on(controller.peers.deleted, (peer) => {
            const nodeId = this.#nodeIdOf(peer);
            this.#peers.get(peer)?.observers.close();
            this.#peers.delete(peer);
            if (nodeId !== undefined) {
                this.#logger.info("the controller no longer has", nodeId);
                this.#bus.emit("$node:deleted", { nodeId });
            }
        });
    }

    /** Stops reporting the nodes' connections and structure, and their deletion. */
    close(): void {
        this.#collectionObservers.close();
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
            label: basic.nodeLabel ?? "",
            vendorName: basic.vendorName,
            productName: basic.productName,
            vendorId: basic.vendorId,
            productId: basic.productId,
            hardwareVersion: basic.hardwareVersion,
            softwareVersion: basic.softwareVersion,
            softwareVersionString: basic.softwareVersionString,
        };
    }

    endpointsOf(nodeId: NodeId): readonly DeviceEndpoint[] | null {
        const peer = this.#peer(nodeId);
        if (!peer.lifecycle.isSeeded) {
            return null;
        }
        // @matter/node 0.18.2: `endpoints` indexes the whole tree, unlike `parts`, which holds only the direct children
        // and would miss what a bridge exposes.
        return peer.endpoints
            .filter(isExposed)
            .map((endpoint) => ({ nodeId, number: endpoint.number, name: defaultName(peer, endpoint) }));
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
            // The peer is endpoint 0, which is not exposed.
            if (endpoint === peer) {
                return;
            }
            if (change === EndpointLifecycle.Change.PartsReady || change === EndpointLifecycle.Change.Destroyed) {
                // @matter/node 0.18.2: what the devices report waits in this buffer to be stored. A change of the
                // endpoints does not wait, so that the Matter storage stays in step with the database of the hub: see
                // `docs/decisions/0008-hub-database-in-step-with-the-controller.md`.
                this.#controller.env.get(ClientCacheBuffer).initiateFlush();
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
                this.#bus.emit("$node:endpoints-changed", { nodeId });
            });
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
