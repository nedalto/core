import "./sdk-config.ts";
import type { ClusterBehavior, Endpoint } from "@matter/main/node";

import type { AttributeState, ClusterState } from "@nedalto/contract/endpoint/types.ts";

import { normalizeValue } from "./normalize.ts";

/**
 * Whether the device has the attribute: @matter/node 0.18.2 gives the state of a peer a value for a mandatory attribute
 * that its AttributeList leaves out, and a read of it fails as unsupported. An empty list says nothing: some devices
 * report one, or none, with their attributes, and the SDK then takes those it received (`ClientStructure`).
 */
export const isListed = (attributeList: readonly number[], attributeId: number): boolean =>
    attributeList.length === 0 || attributeList.includes(attributeId);

/**
 * The attributes that `endpoint` has in the cluster of `behavior`, each with the value that the SDK last had of it.
 * `names` are the `properties` of a change that the SDK reports, which without them is about every attribute.
 */
export function attributesOf(
    endpoint: Endpoint,
    behavior: ClusterBehavior.Type,
    names?: readonly string[],
): AttributeState[] {
    // @matter/types 0.18.2: `ClusterType.attributes()` leaves the global attributes out of the cluster.
    const attributes = behavior.cluster.attributes ?? {};
    const state = endpoint.stateOf(behavior.id);
    const { attributeList } = endpoint.globalsOf(behavior.id);
    // @matter/node 0.18.2: a change can name what is not in the cluster, such as a global attribute, or an optional
    // attribute left without a value when the peer drops it.
    return (names ?? Object.keys(attributes)).flatMap((name) => {
        const attribute = attributes[name];
        const value = state[name];
        return attribute !== undefined && value !== undefined && isListed(attributeList, attribute.id)
            ? { id: attribute.id, value: normalizeValue(value) }
            : [];
    });
}

/** The cluster of `behavior` as a client sees it on `endpoint`. */
export const clusterStateOf = (endpoint: Endpoint, behavior: ClusterBehavior.Type): ClusterState => ({
    id: behavior.cluster.id,
    attributes: attributesOf(endpoint, behavior),
    acceptedCommands: [...endpoint.globalsOf(behavior.id).acceptedCommandList],
});
