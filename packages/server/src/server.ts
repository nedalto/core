import type { ClientEventBus } from "@nedalto/contract/client-events.ts";
import type { Transactor } from "@nedalto/contract/database/ports.ts";
import type { EndpointGateway, EndpointRepository } from "@nedalto/contract/endpoint/ports.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import type { NodeGateway, NodeRepository } from "@nedalto/contract/node/ports.ts";
import type { RoomRepository } from "@nedalto/contract/room/ports.ts";

import { endpointHandlers } from "./handlers/endpoint.ts";
import { nodeHandlers } from "./handlers/node.ts";
import { roomHandlers } from "./handlers/room.ts";
import { type Transport, WebSocketTransport, type WebSocketTransportOptions } from "./transport.ts";
import { EndpointUseCase } from "./use-cases/endpoint.ts";
import { NodeUseCase } from "./use-cases/node.ts";
import { RoomUseCase } from "./use-cases/room.ts";
import { EndpointView } from "./views/endpoint.ts";
import { NodeView } from "./views/node.ts";
import { RoomView } from "./views/room.ts";

export type { Transport, WebSocketTransportOptions } from "./transport.ts";

/** The ports the server reads, writes and reports through. */
export interface ServerDeps {
    readonly logger: Logger;
    readonly transactor: Transactor;
    readonly nodeRepository: NodeRepository;
    readonly endpointRepository: EndpointRepository;
    readonly roomRepository: RoomRepository;
    readonly nodeGateway: NodeGateway;
    readonly endpointGateway: EndpointGateway;
    readonly bus: ClientEventBus;
}

/** The client API over WebSocket, with its views, use cases and handlers over `deps`. */
export function createWebSocketTransport(
    {
        logger: rootLogger,
        transactor,
        nodeRepository,
        endpointRepository,
        roomRepository,
        nodeGateway,
        endpointGateway,
        bus,
    }: ServerDeps,
    options: WebSocketTransportOptions,
): Transport {
    const logger = rootLogger.get("Server");
    const nodeView = new NodeView({ logger, nodeRepository, nodeGateway });
    const endpointView = new EndpointView({ logger, endpointRepository, endpointGateway });
    const roomView = new RoomView(roomRepository);
    const nodeUseCase = new NodeUseCase({
        logger,
        transactor,
        nodeRepository,
        endpointRepository,
        nodeGateway,
        bus,
        nodeView,
        endpointView,
    });
    const endpointUseCase = new EndpointUseCase({ endpointRepository, roomRepository, bus });
    const roomUseCase = new RoomUseCase({ roomRepository, bus });
    return new WebSocketTransport(
        {
            logger,
            bus,
            nodeView,
            endpointView,
            roomView,
            handlers: {
                ...nodeHandlers({ nodeView, nodeUseCase }),
                ...endpointHandlers({ endpointGateway, endpointView, endpointUseCase }),
                ...roomHandlers({ roomView, roomUseCase }),
            },
        },
        options,
    );
}
