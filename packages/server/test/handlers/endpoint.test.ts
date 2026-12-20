import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toNodeId } from "@nedalto/contract/common/ids.ts";

import { endpointHandlers } from "../../src/handlers/endpoint.ts";
import { EndpointUseCase } from "../../src/use-cases/endpoint.ts";
import { EndpointView } from "../../src/views/endpoint.ts";
import { RecordingBus } from "../helpers/bus.ts";
import { isValidationError } from "../helpers/errors.ts";
import { lightOf } from "../helpers/fixtures.ts";
import { FakeEndpointGateway } from "../helpers/gateway.ts";
import { RecordingLogger } from "../helpers/logger.ts";
import { MemoryEndpointRepository, MemoryRoomRepository } from "../helpers/repository.ts";

function setup() {
    const endpointRepository = new MemoryEndpointRepository();
    const light = endpointRepository.create(lightOf(toNodeId(10n), 1));
    const roomRepository = new MemoryRoomRepository();
    const kitchen = roomRepository.create("Kitchen");
    const endpointGateway = new FakeEndpointGateway();
    const bus = new RecordingBus();
    const handlers = endpointHandlers({
        endpointView: new EndpointView({ logger: new RecordingLogger(), endpointRepository, endpointGateway }),
        endpointUseCase: new EndpointUseCase({ endpointRepository, roomRepository, bus }),
        endpointGateway,
    });
    return { endpointRepository, light, kitchen, endpointGateway, bus, handlers };
}

describe("endpointHandlers", () => {
    test("every handler throws a ValidationError, reaching no port, when the params are invalid", async () => {
        const { endpointRepository, light, endpointGateway, bus, handlers } = setup();
        // A failure armed on the repository would be thrown by the first read that reached it.
        const unreachable = new Error("The repository was reached");
        endpointRepository.failures.arm("findById", unreachable);
        endpointRepository.failures.arm("findAll", unreachable);
        const id = light.id;

        const invalid: [keyof typeof handlers, unknown, string][] = [
            ["endpoint.list", { id }, "id"],
            ["endpoint.get", {}, "id"],
            ["endpoint.read", { id, clusterId: "6", attributeId: 0 }, "clusterId"],
            ["endpoint.write", { id, clusterId: 6, attributeId: 0 }, "value"],
            ["endpoint.invoke", { id, clusterId: 6, commandId: 0, extra: 1 }, "extra"],
            ["endpoint.setName", { id, name: "" }, "name"],
            ["endpoint.setRoom", { id }, "roomId"],
        ];
        await Promise.all(
            invalid.map(([method, params, path]) =>
                assert.rejects(async () => handlers[method](params), isValidationError(path), method),
            ),
        );
        // Still armed: no handler reached the repository.
        assert.throws(() => endpointRepository.findById(id), unreachable);
        assert.throws(() => endpointRepository.findAll(), unreachable);
        assert.deepEqual(endpointGateway.reads, []);
        assert.deepEqual(endpointGateway.writes, []);
        assert.deepEqual(endpointGateway.invocations, []);
        assert.deepEqual(bus.emitted, []);
    });

    test("endpoint.read reads the attribute it is given and returns what the gateway reads", async () => {
        const { light, endpointGateway, handlers } = setup();
        endpointGateway.readValue = { $integer: "18446744073709551615" };

        assert.deepEqual(await handlers["endpoint.read"]({ id: light.id, clusterId: 0x28, attributeId: 0 }), {
            $integer: "18446744073709551615",
        });
        assert.deepEqual(endpointGateway.reads, [{ endpointId: light.id, clusterId: 0x28, attributeId: 0 }]);
    });

    test("endpoint.write hands the value to the gateway as it is", async () => {
        const { light, endpointGateway, handlers } = setup();
        const value = [{ node: { $integer: "18446744073709551615" }, endpoint: 1, cluster: 6 }];

        await handlers["endpoint.write"]({ id: light.id, clusterId: 0x1e, attributeId: 0, value });
        assert.deepEqual(endpointGateway.writes, [{ endpointId: light.id, clusterId: 0x1e, attributeId: 0, value }]);
    });

    test("endpoint.invoke hands the command and its arguments to the gateway, and returns its response", async () => {
        const { light, endpointGateway, handlers } = setup();
        const args = { groupId: 1, groupName: "Hall" };

        await handlers["endpoint.invoke"]({ id: light.id, clusterId: 6, commandId: 1 });
        endpointGateway.invokeResult = { status: 0, groupId: 1 };
        assert.deepEqual(await handlers["endpoint.invoke"]({ id: light.id, clusterId: 4, commandId: 0, args }), {
            status: 0,
            groupId: 1,
        });
        assert.deepEqual(endpointGateway.invocations, [
            { endpointId: light.id, clusterId: 6, commandId: 1, args: undefined },
            { endpointId: light.id, clusterId: 4, commandId: 0, args },
        ]);
    });

    test("endpoint.setName renames the endpoint it is given", () => {
        const { endpointRepository, light, handlers } = setup();

        handlers["endpoint.setName"]({ id: light.id, name: "Lamp" });
        assert.equal(endpointRepository.records.get(light.id)?.name, "Lamp");
    });

    test("endpoint.setRoom assigns the room it is given, or clears it with null", () => {
        const { endpointRepository, light, kitchen, handlers } = setup();

        handlers["endpoint.setRoom"]({ id: light.id, roomId: kitchen.id });
        assert.equal(endpointRepository.records.get(light.id)?.roomId, kitchen.id);
        handlers["endpoint.setRoom"]({ id: light.id, roomId: null });
        assert.equal(endpointRepository.records.get(light.id)?.roomId, null);
    });
});
