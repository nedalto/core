import { WebSocket } from "ws";

import type { ClientEventMap } from "@nedalto/contract/client-events.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import { type JsonRpcRequest, validateSubscribeParams } from "@nedalto/contract/server/schemas.ts";
import type { MethodMap } from "@nedalto/contract/server/types.ts";

import { errorResponse, logRequestFailure, notification, successResponse, toJsonRpcError } from "./json-rpc.ts";
import type { SUBSCRIBE_METHOD } from "./methods.ts";
import type { EndpointView } from "./views/endpoint.ts";
import type { NodeView } from "./views/node.ts";
import type { RoomView } from "./views/room.ts";

export interface SubscriptionsDeps {
    readonly logger: Logger;
    readonly nodeView: NodeView;
    readonly endpointView: EndpointView;
    readonly roomView: RoomView;
}

/** The connections that receive every client event. */
export class Subscriptions {
    readonly #logger: Logger;
    readonly #nodeView: NodeView;
    readonly #endpointView: EndpointView;
    readonly #roomView: RoomView;
    readonly #subscribers = new Set<WebSocket>();

    constructor({ logger, nodeView, endpointView, roomView }: SubscriptionsDeps) {
        this.#logger = logger;
        this.#nodeView = nodeView;
        this.#endpointView = endpointView;
        this.#roomView = roomView;
    }

    /** Answers `hub.subscribe` with the snapshot and adds the connection, with no `await` in between. */
    subscribe(ws: WebSocket, request: JsonRpcRequest): void {
        try {
            validateSubscribeParams(request.params);
            const snapshot: MethodMap[typeof SUBSCRIBE_METHOD]["result"] = {
                nodes: this.#nodeView.list(),
                endpoints: this.#endpointView.list(),
                rooms: this.#roomView.list(),
            };
            ws.send(JSON.stringify(successResponse(request.id, snapshot)));
            this.#subscribers.add(ws);
        } catch (error) {
            logRequestFailure(this.#logger, request.method, error);
            ws.send(JSON.stringify(errorResponse(request.id, toJsonRpcError(error))));
        }
    }

    forward<K extends keyof ClientEventMap>(eventName: K, payload: ClientEventMap[K]): void {
        const frame = JSON.stringify(notification(eventName, payload));
        for (const ws of this.#subscribers) {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(frame);
            }
        }
    }

    remove(ws: WebSocket): void {
        this.#subscribers.delete(ws);
    }
}
