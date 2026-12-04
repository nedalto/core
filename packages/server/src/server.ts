import type { ClientEventBus } from "@nedalto/contract/client-events.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import type { RoomRepository } from "@nedalto/contract/room/ports.ts";

import { roomHandlers } from "./handlers/room.ts";
import { type Transport, WebSocketTransport, type WebSocketTransportOptions } from "./transport.ts";
import { RoomUseCase } from "./use-cases/room.ts";
import { RoomView } from "./views/room.ts";

export type { Transport, WebSocketTransportOptions } from "./transport.ts";

/** The ports the server reads, writes and reports through. */
export interface ServerDeps {
    readonly logger: Logger;
    readonly roomRepository: RoomRepository;
    readonly bus: ClientEventBus;
}

/** The client API over WebSocket, with its views, use cases and handlers over `deps`. */
export function createWebSocketTransport(
    { logger: rootLogger, roomRepository, bus }: ServerDeps,
    options: WebSocketTransportOptions,
): Transport {
    const logger = rootLogger.get("Server");
    const roomView = new RoomView(roomRepository);
    const roomUseCase = new RoomUseCase({ roomRepository, bus });
    return new WebSocketTransport(
        { logger, bus, roomView, handlers: roomHandlers({ roomView, roomUseCase }) },
        options,
    );
}
