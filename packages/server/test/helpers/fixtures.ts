import { type EndpointId, parseEndpointId } from "@nedalto/contract/common/ids.ts";
import type { ClusterState, EndpointRecord, EndpointShape, EndpointState } from "@nedalto/contract/endpoint/types.ts";

/** What the Matter network knows of a light that is on. */
export const LIGHT_SHAPE: EndpointShape = {
    deviceName: "Light",
    parentId: null,
    deviceType: 0x0100,
    clusters: [{ id: 6, attributes: [{ id: 0, value: true }], acceptedCommands: [0, 1] }],
};

/** The Power Source cluster of a device with a battery at 42 %. */
export const BATTERY: ClusterState = { id: 0x2f, attributes: [{ id: 0x0c, value: 84 }], acceptedCommands: [] };

/** The record of an endpoint as the repository creates it, with no name and in no room. */
export const recordOf = (id: EndpointId): EndpointRecord => ({ id, ...parseEndpointId(id), name: null, roomId: null });

/** What a client sees of `record` when the network describes it as `shape`. */
export const stateOf = (record: EndpointRecord, shape: EndpointShape = LIGHT_SHAPE): EndpointState => ({
    id: record.id,
    nodeId: record.nodeId,
    number: record.number,
    name: record.name,
    roomId: record.roomId,
    deviceName: shape.deviceName,
    parentId: shape.parentId,
    deviceType: shape.deviceType,
    clusters: shape.clusters,
});
