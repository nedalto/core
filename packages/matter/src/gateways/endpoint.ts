import "../sdk-config.ts";
import { type Duration, ObserverGroup, Seconds } from "@matter/main";
import { DescriptorClient } from "@matter/main/behaviors/descriptor";
import { DeviceClassification } from "@matter/main/model";
import {
    ChangeNotificationService,
    ClientNode,
    ClusterBehavior,
    type Endpoint,
    EndpointType,
    type ServerNode,
} from "@matter/main/node";
import type { ClientRequest, Invoke, ResultStatus, Write, WriteResult } from "@matter/main/protocol";
import { AttributeId, ClusterId, CommandId, Status } from "@matter/main/types";

import { IntegrationError, ValidationError, type ValidationIssue } from "@nedalto/contract/common/errors.ts";
import type { EndpointId } from "@nedalto/contract/common/ids.ts";
import type { DeviceEventBus } from "@nedalto/contract/device-events.ts";
import {
    AttributeNotFoundError,
    CommandNotFoundError,
    EndpointNotFoundError,
    type InteractionTarget,
} from "@nedalto/contract/endpoint/errors.ts";
import type { EndpointGateway } from "@nedalto/contract/endpoint/ports.ts";
import type { AttributeState, AttributeValue, ClusterState, EndpointShape } from "@nedalto/contract/endpoint/types.ts";

import { endpointIdOf, endpointOf, isExposed, nodeIdOf, type PeerEndpoint } from "../addressing.ts";
import { atomically, type CommandOutcome } from "../atomic-write.ts";
import { classifyAttributeStatus, classifyCommandStatus, classifyInteractionError } from "../classify.ts";
import { deviceNameOf, renamedBy } from "../naming.ts";
import { normalizeValue } from "../normalize.ts";
import { invokeRequest, readRequest, writeRequest } from "../request.ts";

type AttributeOutcome = { readonly value: unknown } | ResultStatus;

type Limited = Pick<ClientRequest, "abort" | "icdAwaitTimeout">;

type Issue = ValidationIssue & { readonly path: "clusterId" | "attributeId" | "commandId" };

// An id that Matter has no way to address is a ValidationError, with an issue for each, before anything else:
// @matter/types 0.18.2 throws for it in `ClusterId()`, which the gateway calls before it builds the request.
function assertAddressable(clusterId: number, element: { path: "attributeId" | "commandId"; id: number }): void {
    const issues: Issue[] = [];
    if (!ClusterId.isValid(clusterId)) {
        issues.push({ path: "clusterId", message: "clusterId is not a Matter cluster id" });
    }
    const valid = element.path === "attributeId" ? AttributeId.isValid(element.id) : CommandId.isValid(element.id);
    if (!valid) {
        issues.push({ path: element.path, message: `${element.path} is not a Matter ${element.path.slice(0, -2)} id` });
    }
    if (issues.length > 0) {
        throw new ValidationError("Invalid input", { issues });
    }
}

// @matter/node 0.18.2 (`ClientStructure`): an endpoint takes the first application device type of the list it reports
// that the SDK knows; with none, it keeps the type it had, or takes the first of the list if it had none. The SDK sets
// it only after it reports the change of the list, so this works it out the same way from the list and the old type.
// An endpoint that a list of parts names before any of its data arrives has no Descriptor: it keeps the unknown type.
function deviceTypeOf(peer: ClientNode, endpoint: Endpoint): number | null {
    let deviceType = endpoint.type.deviceType;
    for (const entry of endpoint.maybeStateOf(DescriptorClient)?.deviceTypeList ?? []) {
        // Skipped, as @matter/node 0.18.2 does: @matter/protocol 0.18.2 does not check a report against its schema
        // (`decodeTlv`), so an entry can lack its device type.
        if (typeof entry.deviceType !== "number") {
            continue;
        }
        const model = peer.matter.deviceTypes(entry.deviceType);
        const isApplication = model !== undefined && DeviceClassification.isApplication(model.classification);
        if (deviceType !== EndpointType.UNKNOWN_DEVICE_TYPE && !isApplication) {
            continue;
        }
        deviceType = entry.deviceType;
        if (isApplication) {
            break;
        }
    }
    return deviceType === EndpointType.UNKNOWN_DEVICE_TYPE ? null : deviceType;
}

// @matter/node 0.18.2: the state of a peer has a value for a mandatory attribute that its AttributeList leaves out,
// although the device does not have it: a read of it fails as unsupported. An empty list says nothing: some devices
// report one, or none, with their attributes, and the SDK then takes those it received (`ClientStructure`).
const isListed = (attributeList: readonly number[], attributeId: number): boolean =>
    attributeList.length === 0 || attributeList.includes(attributeId);

// These two give back what the device refuses, instead of throwing it: they run inside `#limited`, which takes an error
// for one of the SDK.
async function sendWrite(peer: ClientNode, request: Write & Limited): Promise<ResultStatus | undefined> {
    const statuses: WriteResult.AttributeStatus[] = await peer.interaction.write(request);
    return statuses.find(({ status }) => status !== Status.Success);
}

async function sendCommand(peer: ClientNode, request: Invoke & Limited): Promise<CommandOutcome> {
    let refused: ResultStatus | undefined;
    let response: unknown;
    for await (const chunk of peer.interaction.invoke(request)) {
        for (const result of chunk) {
            if (result.kind === "cmd-status" && result.status !== Status.Success) {
                refused ??= result;
            } else if (result.kind === "cmd-response") {
                response = result.data;
            }
        }
    }
    return { refused, response };
}

/**
 * The `EndpointGateway` over the peers of the controller node, which reports on `bus` the changes of attributes, and of
 * the device type of an endpoint and the name of its device.
 */
export class MatterEndpointGateway implements EndpointGateway {
    readonly #bus: DeviceEventBus;
    readonly #controller: ServerNode;
    readonly #limit: Duration;
    readonly #observers = new ObserverGroup();

    /**
     * `limit` is how long a request to a sleeping device waits for it to wake, before it fails as `asleep`; a request
     * still unanswered 5 s after it fails as `no-response`. Tests pass a shorter one.
     */
    constructor(bus: DeviceEventBus, controller: ServerNode, limit = Seconds(10)) {
        this.#bus = bus;
        this.#controller = controller;
        this.#limit = limit;
        // @matter/node 0.18.2: the service of the controller reports the changes of its peers, and of its own
        // endpoints too. It logs an observer that throws and goes on, so a throw loses only the rest of that change.
        this.#observers.on(controller.env.get(ChangeNotificationService).change, (change) => {
            this.#report(change);
        });
    }

    /** Stops reporting the changes of attributes, device types and names. */
    close(): void {
        this.#observers.close();
    }

    async read(endpointId: EndpointId, clusterId: number, attributeId: number): Promise<AttributeValue> {
        assertAddressable(clusterId, { path: "attributeId", id: attributeId });
        const { peer, endpoint } = this.#resolve(endpointId);
        if (endpoint.behaviors.forCluster(ClusterId(clusterId)) === undefined) {
            throw new AttributeNotFoundError(endpointId, clusterId, attributeId);
        }
        const request = readRequest(endpoint.number, clusterId, attributeId);

        const outcome = await this.#limited(
            endpointId,
            clusterId,
            { attributeId },
            async (limits): Promise<AttributeOutcome | undefined> => {
                for await (const chunk of peer.interaction.read({ ...request, ...limits })) {
                    for await (const report of chunk) {
                        if (report.kind === "attr-value") {
                            return { value: report.value };
                        }
                        if (report.kind === "attr-status") {
                            return report;
                        }
                    }
                }
                return undefined;
            },
        );
        if (outcome === undefined) {
            throw new IntegrationError("The device answered without reporting the attribute", {
                data: { endpointId, clusterId, attributeId },
            });
        }
        if ("status" in outcome) {
            throw classifyAttributeStatus(endpointId, clusterId, attributeId, outcome);
        }
        return normalizeValue(outcome.value);
    }

    async write(endpointId: EndpointId, clusterId: number, attributeId: number, value: AttributeValue): Promise<void> {
        assertAddressable(clusterId, { path: "attributeId", id: attributeId });
        const { peer, endpoint } = this.#resolve(endpointId);
        const behavior = endpoint.behaviors.forCluster(ClusterId(clusterId));
        const attribute =
            behavior === undefined
                ? undefined
                : Object.values(behavior.cluster.attributes ?? {}).find((candidate) => candidate.id === attributeId);
        if (behavior === undefined || attribute === undefined) {
            throw new AttributeNotFoundError(endpointId, clusterId, attributeId);
        }
        const { cluster } = behavior;

        // @matter/node 0.18.2: not `peerAddress.fabricIndex`, which is the index that the hub gave its own fabric.
        const request = writeRequest(endpoint.number, cluster, attribute, value, peer.fabricIndexOnPeer);

        // Matter Core 1.4.1 § 7.15: a device takes an attribute of this quality only in an atomic write, which this
        // command of the cluster begins and ends. One that the device does not list goes on its own, for the device to
        // say that it does not have it.
        const { attributeList } = endpoint.globalsOf(behavior.id);
        const isAtomic = attribute.schema.effectiveQuality.atomic && isListed(attributeList, attributeId);
        const atomicRequest = isAtomic ? cluster.commands?.["atomicRequest"] : undefined;

        const refused = await this.#limited(endpointId, clusterId, { attributeId }, (limits) => {
            const write = (): Promise<ResultStatus | undefined> => sendWrite(peer, { ...request, ...limits });
            return atomicRequest === undefined
                ? write()
                : atomically(attributeId, write, (args) =>
                      sendCommand(peer, { ...invokeRequest(endpoint.number, cluster, atomicRequest, args), ...limits }),
                  );
        });
        if (refused !== undefined) {
            throw classifyAttributeStatus(endpointId, clusterId, attributeId, refused);
        }
    }

    async invoke(
        endpointId: EndpointId,
        clusterId: number,
        commandId: number,
        args?: AttributeValue,
    ): Promise<AttributeValue | null> {
        assertAddressable(clusterId, { path: "commandId", id: commandId });
        const { peer, endpoint } = this.#resolve(endpointId);
        const cluster = endpoint.behaviors.forCluster(ClusterId(clusterId))?.cluster;
        const command =
            cluster === undefined
                ? undefined
                : Object.values(cluster.commands ?? {}).find((candidate) => candidate.id === commandId);
        if (cluster === undefined || command === undefined) {
            throw new CommandNotFoundError(endpointId, clusterId, commandId);
        }

        const request = invokeRequest(endpoint.number, cluster, command, args);

        const { refused, response } = await this.#limited(endpointId, clusterId, { commandId }, (limits) =>
            sendCommand(peer, { ...request, ...limits }),
        );
        if (refused !== undefined) {
            throw classifyCommandStatus(endpointId, clusterId, commandId, refused);
        }
        return response === undefined ? null : normalizeValue(response);
    }

    describe(endpointId: EndpointId): EndpointShape {
        const { nodeId, peer, endpoint } = this.#resolve(endpointId);
        const behaviors = Object.values(endpoint.behaviors.supported).filter(ClusterBehavior.is);
        const clusters = behaviors.map((behavior): ClusterState => {
            const state = endpoint.stateOf(behavior.id);
            const { attributeList, acceptedCommandList } = endpoint.globalsOf(behavior.id);
            const attributes: AttributeState[] = [];
            // @matter/types 0.18.2: `ClusterType.attributes()` leaves the global attributes out of the cluster.
            for (const [name, attribute] of Object.entries(behavior.cluster.attributes ?? {})) {
                const value = state[name];
                if (value !== undefined && isListed(attributeList, attribute.id)) {
                    attributes.push({ id: attribute.id, value: normalizeValue(value) });
                }
            }
            return {
                id: behavior.cluster.id,
                attributes,
                acceptedCommands: [...acceptedCommandList],
            };
        });
        const parent = endpoint.owner;
        return {
            deviceName: deviceNameOf(peer, endpoint),
            // The root of the node is not exposed, so what hangs from it has no parent to name. @matter/node 0.18.2
            // never reparents an endpoint, so one that a device moves without removing it keeps its old parent.
            parentId: parent === undefined || parent === peer ? null : endpointIdOf(nodeId, parent),
            deviceType: deviceTypeOf(peer, endpoint),
            clusters,
        };
    }

    // Each rule is read from the SDK as the change arrives.
    #report(change: ChangeNotificationService.Change): void {
        // Matter events are not reported: the contract has no place for them yet.
        if (change.kind !== "update" || !ClusterBehavior.is(change.behavior)) {
            return;
        }
        const { endpoint, behavior, properties } = change;
        // @matter/node 0.18.2: `ownerOfType` compares only the device type, which the root of the controller shares
        // with that of a peer.
        const peer = endpoint.ownerOfType(ClientNode.RootEndpoint);
        if (!(peer instanceof ClientNode) || peer.lifecycle.isGone) {
            return;
        }
        const nodeId = nodeIdOf(peer);
        if (nodeId === undefined) {
            return;
        }
        // The root of the node is not exposed, but it names the endpoints that are not of a bridged device.
        for (const renamed of renamedBy(peer, change).filter(isExposed)) {
            this.#bus.emit("$endpoint:shape-changed", { endpointId: endpointIdOf(nodeId, renamed) });
        }
        if (!isExposed(endpoint)) {
            return;
        }
        const endpointId = endpointIdOf(nodeId, endpoint);
        const attributes = behavior.cluster.attributes ?? {};
        const state = endpoint.stateOf(behavior.id);
        const { attributeList } = endpoint.globalsOf(behavior.id);
        // @matter/node 0.18.2: a change without `properties` is about all of them, and one can name what is not in the
        // cluster, such as a global attribute, or an optional attribute left without a value when the peer drops it.
        for (const name of properties ?? Object.keys(attributes)) {
            const attribute = attributes[name];
            const value = state[name];
            if (attribute !== undefined && value !== undefined && isListed(attributeList, attribute.id)) {
                this.#bus.emit("$endpoint:attribute-changed", {
                    endpointId,
                    clusterId: behavior.cluster.id,
                    attributeId: attribute.id,
                    value: normalizeValue(value),
                });
            }
        }
        // @matter/node 0.18.2: the SDK changes the device type of the endpoint with no change of its lifecycle, so the
        // node gateway does not report it as a change of the shape.
        if (behavior.cluster.id === DescriptorClient.cluster.id && (properties?.includes("deviceTypeList") ?? true)) {
            this.#bus.emit("$endpoint:shape-changed", { endpointId });
        }
    }

    // The requests of `run` share one abort, and only it tells that they timed out: @matter/main 0.18.2 throws it in
    // several shapes. It comes 5 s after the limit, which leaves time to answer to a sleeping device that wakes at the
    // end of its wait; at the limit itself, it would fire first and the device would never fail as asleep (ADR 0003).
    async #limited<T>(
        endpointId: EndpointId,
        clusterId: number,
        target: InteractionTarget,
        run: (limits: Limited) => Promise<T>,
    ): Promise<T> {
        const abort = AbortSignal.timeout(this.#limit + Seconds(5));
        try {
            return await run({ abort, icdAwaitTimeout: this.#limit });
        } catch (error) {
            throw classifyInteractionError(endpointId, clusterId, target, error, abort.aborted);
        }
    }

    #resolve(endpointId: EndpointId): PeerEndpoint {
        const resolved = endpointOf(this.#controller, endpointId);
        if (resolved === undefined) {
            throw new EndpointNotFoundError(endpointId);
        }
        return resolved;
    }
}
