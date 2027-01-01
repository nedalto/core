import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toNodeId } from "@nedalto/contract/common/ids.ts";

import { nodeHandlers } from "../../src/handlers/node.ts";
import { NodeUseCase } from "../../src/use-cases/node.ts";
import { EndpointView } from "../../src/views/endpoint.ts";
import { NodeView } from "../../src/views/node.ts";
import { RecordingBus } from "../helpers/bus.ts";
import { isValidationError } from "../helpers/errors.ts";
import { FakeEndpointGateway, FakeNodeGateway } from "../helpers/gateway.ts";
import { RecordingLogger } from "../helpers/logger.ts";
import { MemoryEndpointRepository, MemoryNodeRepository } from "../helpers/repository.ts";
import { RecordingTransactor } from "../helpers/transactor.ts";

const NODE = toNodeId(10n);

function setup() {
    const logger = new RecordingLogger();
    const nodeRepository = new MemoryNodeRepository();
    const endpointRepository = new MemoryEndpointRepository();
    const nodeGateway = new FakeNodeGateway();
    const endpointGateway = new FakeEndpointGateway();
    const bus = new RecordingBus();
    const nodeView = new NodeView({ logger, nodeRepository, nodeGateway });
    const handlers = nodeHandlers({
        nodeView,
        nodeUseCase: new NodeUseCase({
            logger,
            transactor: new RecordingTransactor(),
            nodeRepository,
            endpointRepository,
            nodeGateway,
            bus,
            nodeView,
            endpointView: new EndpointView({ logger, endpointRepository, endpointGateway }),
        }),
    });
    return { nodeRepository, nodeGateway, bus, handlers };
}

describe("nodeHandlers", () => {
    test("every handler throws a ValidationError, reaching no port, when the params are invalid", async () => {
        const { nodeRepository, nodeGateway, bus, handlers } = setup();
        // A failure armed on the repository would be thrown by the first read that reached it.
        const unreachable = new Error("The repository was reached");
        nodeRepository.failures.arm("findById", unreachable);
        nodeRepository.failures.arm("findAll", unreachable);

        const invalid: [keyof typeof handlers, unknown, string][] = [
            ["node.list", { id: NODE }, "id"],
            ["node.get", {}, "id"],
            ["node.getInfo", { id: "room_10" }, "id"],
            ["node.commission", { setupCode: "" }, "setupCode"],
            ["node.decommission", { id: NODE, force: "yes" }, "force"],
        ];
        await Promise.all(
            invalid.map(([method, params, path]) =>
                assert.rejects(async () => handlers[method](params), isValidationError(path), method),
            ),
        );
        // Still armed: no handler reached the repository.
        assert.throws(() => nodeRepository.findById(NODE), unreachable);
        assert.throws(() => nodeRepository.findAll(), unreachable);
        assert.deepEqual(nodeGateway.commissionCalls, []);
        assert.deepEqual(nodeGateway.decommissionCalls, []);
        assert.deepEqual(bus.emitted, []);
    });

    test("node.commission commissions the setup code it is given and returns the id of the node", async () => {
        const { nodeGateway, handlers } = setup();
        nodeGateway.commissioned = NODE;
        nodeGateway.endpoints.set(NODE, []);

        assert.equal(await handlers["node.commission"]({ setupCode: "MT:Y.K90AFN00KA0648G00" }), NODE);
        assert.deepEqual(nodeGateway.commissionCalls, ["MT:Y.K90AFN00KA0648G00"]);
    });

    test("node.decommission removes the node it is given, passing force on", async () => {
        const { nodeRepository, nodeGateway, handlers } = setup();
        nodeRepository.create(NODE);

        await handlers["node.decommission"]({ id: NODE, force: true });
        assert.deepEqual(nodeGateway.decommissionCalls, [{ nodeId: NODE, force: true }]);
        assert.equal(nodeRepository.records.size, 0);
    });
});
