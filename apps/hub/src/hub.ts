import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { Environment } from "@nedalto/config/environment.ts";
import type { ClientEventMap } from "@nedalto/contract/client-events.ts";
import type { Lifecycle } from "@nedalto/contract/common/lifecycle.ts";
import type { Config } from "@nedalto/contract/config/schemas.ts";
import type { DeviceEventMap } from "@nedalto/contract/device-events.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import { createSqliteDatabase } from "@nedalto/database/database.ts";
import { createRotatingLogFile } from "@nedalto/logger/log-file.ts";
import { createPlainLogger } from "@nedalto/logger/logger.ts";
import { createMatterController } from "@nedalto/matter/matter.ts";
import { createDeviceSync } from "@nedalto/server/device-sync.ts";
import { createWebSocketTransport } from "@nedalto/server/server.ts";

import { createSyncEventBus } from "./bus.ts";
import { createStorageLock } from "./lock.ts";

class Hub implements Lifecycle {
    readonly #environment: Environment;
    readonly #config: Config;
    readonly #version: string;
    // Kept apart from the services, so that they close after everything else has logged.
    readonly #logFiles: Lifecycle[] = [];
    readonly #services: Lifecycle[] = [];
    #logger: Logger | undefined;

    constructor(environment: Environment, config: Config, version: string) {
        this.#environment = environment;
        this.#config = config;
        this.#version = version;
    }

    async start(): Promise<void> {
        try {
            await this.#boot();
        } catch (error) {
            this.#logger?.error("failed to start", error);
            await this.#shutdown();
            throw error;
        }
    }

    async stop(): Promise<void> {
        this.#logger?.notice("stopping");
        await this.#shutdown();
    }

    // The repositories and gateways exist only between `start()` and `stop()` of their owner, so each component is
    // built once the ones it reads from are running.
    async #boot(): Promise<void> {
        const { storagePath, logPath, authToken } = this.#environment;
        const { server: serverConfig, logger: loggerConfig, matter: matterConfig } = this.#config;

        // Only its user can open it: the Matter storage keeps the fabric's private keys (@matter/protocol 0.18.2).
        await mkdir(storagePath, { recursive: true, mode: 0o700 });

        // rotating-file-stream 4.0.0 creates the missing directories of the file it opens.
        const hubLog = await this.#launch(
            this.#logFiles,
            createRotatingLogFile(join(logPath, "hub.log"), loggerConfig),
        );
        // Right after its file opens, so that whatever fails from here on reaches it.
        const logger = createPlainLogger(hubLog.stream, loggerConfig.level, "Hub");
        this.#logger = logger;
        logger.notice("starting", this.#version);

        // First, so that a second hub ends without touching the storage, and so released last: `createMatterController`
        // needs a storage that no other process uses.
        await this.#launch(this.#services, createStorageLock(join(storagePath, "hub.lock")));

        const bus = createSyncEventBus<ClientEventMap & DeviceEventMap>(logger);
        const database = await this.#launch(this.#services, createSqliteDatabase(join(storagePath, "hub.db"), logger));
        const matterLog = await this.#launch(
            this.#logFiles,
            createRotatingLogFile(join(logPath, "matter", "hub.log"), loggerConfig),
        );
        const matter = await this.#launch(
            this.#services,
            createMatterController(
                join(storagePath, "matter"),
                { logger, bus, stream: matterLog.stream },
                {
                    ...matterConfig,
                    logLevel: loggerConfig.level,
                    logPayloads: loggerConfig.matterPayloads,
                    version: this.#version,
                },
            ),
        );
        const deps = {
            logger,
            transactor: database.transactor,
            nodeRepository: database.node,
            endpointRepository: database.endpoint,
            roomRepository: database.room,
            nodeGateway: matter.node,
            endpointGateway: matter.endpoint,
            bus,
        };
        // Before the transport, which commissions, as `createDeviceSync` asks, and so that a client that subscribes
        // finds `hub.db` in step with the controller.
        await this.#launch(this.#services, createDeviceSync(deps));
        await this.#launch(this.#services, createWebSocketTransport(deps, { ...serverConfig, authToken }));

        logger.notice("ready");
    }

    async #launch<T extends Lifecycle>(started: Lifecycle[], component: T): Promise<T> {
        await component.start();
        started.push(component);
        return component;
    }

    // In reverse, and the log files last, so that everything else can log while it stops.
    async #shutdown(): Promise<void> {
        await this.#stopEach(this.#services);
        this.#logger?.notice("stopped");
        await this.#stopEach(this.#logFiles);
        this.#logger = undefined;
    }

    async #stopEach(started: Lifecycle[]): Promise<void> {
        for (const component of started.splice(0).toReversed()) {
            try {
                // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: the order is the point
                await component.stop();
            } catch (error) {
                this.#logger?.error("component failed to stop", error);
            }
        }
    }
}

/**
 * The hub: builds the components, starts them in dependency order and stops them in reverse.
 * It runs with `environment` and `config`, and logs and announces on the fabric `version` as its own; nothing is
 * created until `start()`.
 */
export const createHub = (environment: Environment, config: Config, version: string): Lifecycle =>
    new Hub(environment, config, version);
