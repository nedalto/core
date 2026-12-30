import "./sdk-config.ts";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Writable } from "node:stream";

import { type Controller, MatterController, type MatterControllerDeps, NODE_ID } from "./controller.ts";
import { configureEnvironment, type EnvironmentOptions } from "./environment.ts";

export type { Controller } from "./controller.ts";

/** The configuration of the SDK, and the version of the hub that the controller announces on the fabric. */
export interface MatterOptions extends EnvironmentOptions {
    readonly version: string;
}

/** The logger and bus the controller works with, and the stream where the SDK writes its log. */
export interface MatterDeps extends MatterControllerDeps {
    readonly stream: Writable;
}

/**
 * A `Controller` on the SDK's default environment, which keeps its state under `storagePath`.
 * The caller makes sure that no other process uses `storagePath`: a lock that the SDK left there is removed.
 * There is one per process, because @matter/general 0.18.2 keeps the default environment for the whole process.
 */
export function createMatterController(
    storagePath: string,
    { stream, logger: rootLogger, ...deps }: MatterDeps,
    { version, ...options }: MatterOptions,
): Controller {
    const logger = rootLogger.get("Matter");
    // @matter/nodejs 0.18.2: a process that dies leaves its lock, which keeps the next one from starting while any
    // other process has the pid of the dead one.
    rmSync(join(storagePath, NODE_ID, "matter.lock"), { force: true });
    const environment = configureEnvironment(storagePath, stream, options);
    return new MatterController(environment, { logger, ...deps }, version);
}
