import "../../src/sdk-config.ts";
import assert from "node:assert/strict";

import { ChangeNotificationService, type Endpoint } from "@matter/main/node";

/** What the SDK reports when the attributes of a cluster change: those in `properties`, or any of them without it. */
export function changeOf(
    endpoint: Endpoint,
    behaviorId: string,
    properties?: string[],
): ChangeNotificationService.PropertyUpdate {
    const behavior = endpoint.behaviors.supported[behaviorId];
    assert.ok(behavior !== undefined);
    return { kind: "update", endpoint, behavior, version: 1, properties };
}

/** What the SDK reports the changes of the node of `endpoint` through. */
export function serviceOf(endpoint: Endpoint): ChangeNotificationService {
    let root = endpoint;
    while (root.owner !== undefined) {
        root = root.owner;
    }
    return root.env.get(ChangeNotificationService);
}

/** Reports a change of `endpoint` as @matter/node 0.18.2 would. */
export function reportChange(endpoint: Endpoint, behaviorId: string, properties?: string[]): void {
    serviceOf(endpoint).change.emit(changeOf(endpoint, behaviorId, properties));
}
