import type { EndpointId } from "@nedalto/contract/common/ids.ts";
import { EndpointNotFoundError } from "@nedalto/contract/endpoint/errors.ts";
import type { EndpointGateway, EndpointRepository } from "@nedalto/contract/endpoint/ports.ts";
import type { EndpointRecord, EndpointShape, EndpointState } from "@nedalto/contract/endpoint/types.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";

export interface EndpointViewDeps {
    readonly logger: Logger;
    readonly endpointRepository: EndpointRepository;
    readonly endpointGateway: EndpointGateway;
}

/** What a client sees of the endpoints. */
export class EndpointView {
    readonly #logger: Logger;
    readonly #repository: EndpointRepository;
    readonly #gateway: EndpointGateway;

    constructor({ logger, endpointRepository, endpointGateway }: EndpointViewDeps) {
        this.#logger = logger;
        this.#repository = endpointRepository;
        this.#gateway = endpointGateway;
    }

    /** The stored endpoints, as `stateOf` composes them, leaving out those it cannot. */
    list(): EndpointState[] {
        return this.#repository.findAll().flatMap((record) => this.stateOf(record) ?? []);
    }

    /**
     * Throws `EndpointNotFoundError` if the endpoint is not stored or the controller does not expose it, and whatever
     * else the gateway throws: the client asked for this endpoint, and an answer that it does not exist would be false.
     */
    get(id: EndpointId): EndpointState {
        const record = this.#repository.findById(id);
        if (record === null) {
            throw new EndpointNotFoundError(id);
        }
        return this.#compose(record);
    }

    /**
     * What a client sees of the stored `record`, joined with the shape the gateway describes.
     * It is `null`, with a warning, when the controller does not expose the endpoint (`EndpointGateway` says when), and
     * `null` when the gateway fails in any other way, which is a bug and is written as an error.
     */
    stateOf(record: EndpointRecord): EndpointState | null {
        try {
            return this.#compose(record);
        } catch (error) {
            if (!(error instanceof EndpointNotFoundError)) {
                this.#logger.error("endpoint left out, it could not be described", record.id, error);
            }
            return null;
        }
    }

    // Warns of a stored endpoint that the controller does not expose: `hub.db` and the controller disagree, and neither
    // a list that leaves the endpoint out nor a `NOT_FOUND_ERROR`, which is not logged, tells the operator.
    #compose(record: EndpointRecord): EndpointState {
        let shape: EndpointShape;
        try {
            shape = this.#gateway.describe(record.id);
        } catch (error) {
            if (error instanceof EndpointNotFoundError) {
                this.#logger.warn("endpoint is stored but the controller does not expose it", record.id);
            }
            throw error;
        }
        const { id, nodeId, number, name, roomId } = record;
        const { deviceName, parentId, deviceType, clusters } = shape;
        return { id, nodeId, number, name, roomId, deviceName, parentId, deviceType, clusters };
    }
}
