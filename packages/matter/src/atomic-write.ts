import "./sdk-config.ts";
import type { Thermostat } from "@matter/main/clusters/thermostat";
import type { ResultStatus } from "@matter/main/protocol";
import { AtomicRequestType, Status } from "@matter/main/types";

import type { AttributeValue } from "@nedalto/contract/endpoint/types.ts";

/** What a device answers to a command: its refusal, or the fields of its response, if it has any. */
export interface CommandOutcome {
    readonly refused?: ResultStatus;
    readonly response?: unknown;
}

// How long the device keeps an atomic write open, in milliseconds, unless it grants less: under the 15 s after which a
// write without an answer fails, so that one left open does not have the device refuse the next.
const TIMEOUT = 10_000;

// The Thermostat is the only cluster with atomic writes in @matter/types 0.18.1, and has the type of the response.
const isAtomicResponse = (response: unknown): response is Thermostat.AtomicResponse =>
    typeof response === "object" && response !== null && "statusCode" in response && "attributeStatus" in response;

// Matter Core 1.4.1 § 7.15.6.4: a response that refuses tells why in the status of an attribute, and its own is often
// no more than a failure.
function refusalIn({ refused, response }: CommandOutcome): ResultStatus | undefined {
    if (refused !== undefined || !isAtomicResponse(response)) {
        return refused;
    }
    const failed = response.attributeStatus.find(({ statusCode }) => statusCode !== Status.Success);
    const status = failed?.statusCode ?? response.statusCode;
    return status === Status.Success ? undefined : { status };
}

/**
 * Writes an attribute inside an atomic write (Matter Core 1.4.1 § 7.15), which the device applies whole or not at all,
 * and returns what the device refuses, if anything.
 * `write` sends the value, and `request` the command of the cluster that begins and ends an atomic write.
 */
export async function atomically(
    attributeId: number,
    write: () => Promise<ResultStatus | undefined>,
    request: (args: AttributeValue) => Promise<CommandOutcome>,
): Promise<ResultStatus | undefined> {
    const begun = await request({
        requestType: AtomicRequestType.BeginWrite,
        attributeRequests: [attributeId],
        timeout: TIMEOUT,
    });
    let refused = refusalIn(begun);
    if (refused !== undefined) {
        return refused;
    }
    // The device can add attributes to the atomic write, and its end has to name those of the response (§ 7.15.6.4).
    const attributeRequests = isAtomicResponse(begun.response)
        ? begun.response.attributeStatus.map((attribute) => attribute.attributeId)
        : [attributeId];
    refused = await write();
    if (refused === undefined) {
        return refusalIn(await request({ requestType: AtomicRequestType.CommitWrite, attributeRequests }));
    }
    // Left open, it would have the device refuse the next one until it gives up on it.
    await request({ requestType: AtomicRequestType.RollbackWrite, attributeRequests }).catch(() => {});
    return refused;
}
