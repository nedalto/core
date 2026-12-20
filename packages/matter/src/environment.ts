import "./sdk-config.ts";
import type { Writable } from "node:stream";

import { Environment, LogDestination, LogFormat, Logger } from "@matter/main";

import type { MatterConfig } from "@nedalto/contract/config/schemas.ts";
import type { LogLevel } from "@nedalto/contract/logger/types.ts";

/** What the SDK environment is configured with. */
export interface EnvironmentOptions extends MatterConfig {
    readonly logLevel: LogLevel;

    /** Whether the SDK logs the decrypted payload of each message. */
    readonly logPayloads: boolean;
}

/**
 * Points the SDK at `storagePath` and sends its log to `stream`, and returns `Environment.default`.
 * It changes state that @matter/general 0.18.1 keeps for the whole process, so only the production factory calls it.
 */
export function configureEnvironment(storagePath: string, stream: Writable, options: EnvironmentOptions): Environment {
    const environment = Environment.default;
    environment.vars.set("storage.path", storagePath);

    Logger.destinations.default = LogDestination({
        write: (text) => {
            stream.write(`${text}\n`);
        },
    });
    Logger.format = LogFormat.PLAIN;
    // @matter/general 0.18.1: `Logger.level` accepts debug, info, notice, warn, error and fatal, in increasing
    // severity; our `LogLevel` has the same values but fatal, in the same order.
    Logger.level = options.logLevel;
    // @matter/general 0.18.1: with it, the log of each message carries its decrypted payload, with secrets that the
    // redaction cannot reach there, such as the identity protection key at each commissioning or the PIN that a client
    // sets on a lock.
    Logger.logPayloads = options.logPayloads;

    // @matter/protocol 0.18.1: without this variable mDNS uses every network interface.
    if (options.networkInterface !== undefined) {
        environment.vars.set("mdns.networkInterface", options.networkInterface);
    }
    return environment;
}
