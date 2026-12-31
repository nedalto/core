import "./sdk-config.ts";
import { BasicInformationClient } from "@matter/main/behaviors/basic-information";
import { BridgedDeviceBasicInformationClient } from "@matter/main/behaviors/bridged-device-basic-information";
import type { ChangeNotificationService, ClientNode, Endpoint } from "@matter/main/node";

// The clusters that describe a device.
const INFORMATION = new Set<string>([BasicInformationClient.id, BridgedDeviceBasicInformationClient.id]);

// Their attributes that name it, by preference. @matter/model 0.18.2: ProductLabel can be friendlier than ProductName,
// which can be a model number, but it is optional.
const NAMES = ["nodeLabel", "productLabel", "productName"] as const;

// The endpoint that stands for the device that `endpoint` belongs to: the nearest bridged device, from the endpoint up,
// as the strip for the outlets of a bridged power strip, or else the root of the node.
const deviceOf = (peer: ClientNode, endpoint: Endpoint): Endpoint =>
    endpoint === peer || endpoint.behaviors.has(BridgedDeviceBasicInformationClient)
        ? endpoint
        : deviceOf(peer, endpoint.owner ?? peer);

/** The name of the device that `endpoint` belongs to, or `null` when the device gives none. */
export function deviceNameOf(peer: ClientNode, endpoint: Endpoint): string | null {
    const device = deviceOf(peer, endpoint);
    const information =
        device.maybeStateOf(BridgedDeviceBasicInformationClient) ?? device.maybeStateOf(BasicInformationClient);
    // A device can fill an empty label with NULs, as the Eberle UTE 3000:
    // https://github.com/home-assistant/core/blob/2026.12.4/tests/components/matter/fixtures/nodes/eberle_ute3000.json
    return NAMES.map((key) => information?.[key]?.replaceAll("\0", "").trim()).find((name) => name) ?? null;
}

/** The endpoints of `peer` that a change can give another device name: those of the device that it is about. */
export const renamedBy = (
    peer: ClientNode,
    { endpoint, behavior, properties }: ChangeNotificationService.PropertyUpdate,
): Endpoint[] =>
    INFORMATION.has(behavior.id) && (properties === undefined || NAMES.some((name) => properties.includes(name)))
        ? peer.endpoints.filter((candidate) => deviceOf(peer, candidate) === endpoint)
        : [];
