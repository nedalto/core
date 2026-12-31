import "../../src/sdk-config.ts";
import assert from "node:assert/strict";

import type { ChangeNotificationService, Endpoint } from "@matter/main/node";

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
