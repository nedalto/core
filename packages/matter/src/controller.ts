import "./sdk-config.ts";
import { type Environment, Minutes, VendorId } from "@matter/main";
import { ControllerBehavior, ServerNode } from "@matter/main/node";

import { InternalError } from "@nedalto/contract/common/errors.ts";
import type { Lifecycle } from "@nedalto/contract/common/lifecycle.ts";
import type { DeviceEventBus } from "@nedalto/contract/device-events.ts";
import type { EndpointGateway } from "@nedalto/contract/endpoint/ports.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import type { NodeGateway } from "@nedalto/contract/node/ports.ts";

import { MatterEndpointGateway } from "./gateways/endpoint.ts";
import { MatterNodeGateway } from "./gateways/node.ts";
import { type VersionAttributes, versionAttributesOf } from "./version.ts";

/**
 * The Matter controller of the hub.
 * `node` and `endpoint` are available between `start()` and `stop()`.
 */
export interface Controller extends Lifecycle {
    readonly node: NodeGateway;
    readonly endpoint: EndpointGateway;
}

/** What the controller writes its log to, and where it reports what it notices of the devices. */
export interface MatterControllerDeps {
    readonly logger: Logger;
    readonly bus: DeviceEventBus;
}

// @matter/node 0.18.1: the id of the SDK node is also the name of the directory where the SDK stores the fabric
// credentials, so changing it leaves an installed hub without them.
const NODE_ID = "hub";

// A test vendor id of the CSA (0xFFF1-0xFFF4). The hardware version is not zero because @matter/node 0.18.1 takes
// a zero as unset and warns that it uses development values.
const BASIC_INFORMATION = {
    vendorId: VendorId(0xfff1),
    vendorName: "Nedalto",
    productId: 0x8000,
    productName: "Hub",
    hardwareVersion: 1,
};

interface Open {
    readonly server: ServerNode;
    readonly node: MatterNodeGateway;
    readonly endpoint: MatterEndpointGateway;
}

export class MatterController implements Controller {
    readonly #environment: Environment;
    readonly #logger: Logger;
    readonly #bus: DeviceEventBus;
    readonly #version: VersionAttributes;
    #open: Open | undefined;

    /**
     * The controller runs on `environment`, which the caller has already configured, and announces itself on the
     * fabric as `version` of the hub.
     */
    constructor(environment: Environment, { logger, bus }: MatterControllerDeps, version: string) {
        this.#environment = environment;
        this.#logger = logger;
        this.#bus = bus;
        this.#version = versionAttributesOf(version);
    }

    get node(): NodeGateway {
        return this.#opened().node;
    }

    get endpoint(): EndpointGateway {
        return this.#opened().endpoint;
    }

    async start(): Promise<void> {
        // @matter/node 0.18.1: `ControllerBehavior` is what lets the node discover and commission devices, and the
        // root without Groupcast keeps the hub from offering itself as a device that receives group messages.
        // Commissioning is disabled so that the hub never advertises itself as a commissionable device; the
        // behavior only does it by itself while every fabric of the node is one it controls.
        // See `docs/decisions/0002-matter-controller-on-the-node-api.md`.
        const server = await ServerNode.create(ServerNode.RootEndpointWithoutGroupcast.with(ControllerBehavior), {
            environment: this.#environment,
            id: NODE_ID,
            basicInformation: { ...BASIC_INFORMATION, ...this.#version },
            commissioning: { enabled: false },
            // @matter/node 0.18.1: the label of our fabric on the devices, "matter.js" by default, which the SDK
            // sets on each peer once, after its first subscription.
            controller: { adminFabricLabel: BASIC_INFORMATION.vendorName },
            // The attributes that the devices report wait in memory to be stored together: a hub that dies loses those
            // that wait, and storing each report at once would write several times more. @matter/general 0.18.1 would
            // wait 20 minutes, as `StorageDriverHandle` does not pass on that SQLite asks for `Instant`.
            network: { clientCacheFlushInterval: Minutes(1) },
        });
        // @matter/node 0.18.1: the peers are read from storage on first access and start connecting when the server
        // goes online, so the gateway observes them before `start()`.
        const node = new MatterNodeGateway(this.#logger, this.#bus, server);
        const endpoint = new MatterEndpointGateway(this.#bus, server);
        // What the gateways report before this returns reaches no one: whoever subscribes later reconciles on its own.
        await server.start();
        this.#open = { server, node, endpoint };
        this.#logger.notice("controller ready");
    }

    async stop(): Promise<void> {
        const open = this.#open;
        if (open === undefined) {
            return;
        }
        this.#open = undefined;

        // @matter/node 0.18.1: closing the server takes every peer offline, destroys its endpoints and reports it
        // deleted, which the gateway would pass on as the deletion of every node, and the hub would forget them all.
        open.node.close();
        open.endpoint.close();
        await open.server.close();
        this.#logger.notice("controller closed");
    }

    #opened(): Open {
        if (this.#open === undefined) {
            throw new InternalError("Matter controller accessed outside its start()/stop() window");
        }
        return this.#open;
    }
}
