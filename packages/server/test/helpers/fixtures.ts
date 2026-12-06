import type { NodeId } from "@nedalto/contract/common/ids.ts";
import type { DeviceEndpoint, EndpointRecord, EndpointShape, EndpointState } from "@nedalto/contract/endpoint/types.ts";

/** What the Matter network knows of a light that is on. */
export const LIGHT_SHAPE: EndpointShape = {
    parentId: null,
    deviceType: 0x0100,
    clusters: [{ id: 6, attributes: [{ id: 0, value: true }], acceptedCommands: [0, 1] }],
};

/** A light of the node as the device has it, with the name the hub gives it by default. */
export const lightOf = (nodeId: NodeId, number: number): DeviceEndpoint => ({
    nodeId,
    number,
    name: `Light ${number}`,
});

/** What a client sees of `record` when the network describes it as `shape`. */
export const stateOf = (record: EndpointRecord, shape: EndpointShape = LIGHT_SHAPE): EndpointState => ({
    id: record.id,
    nodeId: record.nodeId,
    number: record.number,
    name: record.name,
    roomId: record.roomId,
    parentId: shape.parentId,
    deviceType: shape.deviceType,
    clusters: shape.clusters,
});
