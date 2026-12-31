import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toEndpointId, toNodeId, toRoomId } from "@nedalto/contract/common/ids.ts";
import { EndpointNotFoundError } from "@nedalto/contract/endpoint/errors.ts";
import { RoomNotFoundError } from "@nedalto/contract/room/errors.ts";

import { EndpointUseCase } from "../../src/use-cases/endpoint.ts";
import { RecordingBus } from "../helpers/bus.ts";
import { MemoryEndpointRepository, MemoryRoomRepository } from "../helpers/repository.ts";

const NODE = toNodeId(10n);

function setup() {
    const endpointRepository = new MemoryEndpointRepository();
    const light = endpointRepository.create(toEndpointId(NODE, 1));
    const roomRepository = new MemoryRoomRepository();
    const kitchen = roomRepository.create("Kitchen");
    const bus = new RecordingBus();
    return {
        endpointRepository,
        roomRepository,
        light,
        kitchen,
        bus,
        useCase: new EndpointUseCase({ endpointRepository, roomRepository, bus }),
    };
}

describe("EndpointUseCase", () => {
    test("rename stores the name, or clears it with null, and emits endpoint:renamed", (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { endpointRepository, light, bus, useCase } = setup();

        useCase.rename(light.id, "Lamp");
        assert.equal(endpointRepository.records.get(light.id)?.name, "Lamp");

        useCase.rename(light.id, null);
        assert.equal(endpointRepository.records.get(light.id)?.name, null);

        assert.deepEqual(bus.emitted, [
            { name: "endpoint:renamed", payload: { endpointId: light.id, name: "Lamp", timestamp: 1_000 } },
            { name: "endpoint:renamed", payload: { endpointId: light.id, name: null, timestamp: 1_000 } },
        ]);
    });

    test("assignRoom stores the room and emits endpoint:room-changed", (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { endpointRepository, light, kitchen, bus, useCase } = setup();

        useCase.assignRoom(light.id, kitchen.id);

        assert.equal(endpointRepository.records.get(light.id)?.roomId, kitchen.id);
        assert.deepEqual(bus.emitted, [
            { name: "endpoint:room-changed", payload: { endpointId: light.id, roomId: kitchen.id, timestamp: 1_000 } },
        ]);
    });

    test("assignRoom clears the room with null, and emits it, without looking for a room", (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { endpointRepository, roomRepository, light, kitchen, bus, useCase } = setup();
        useCase.assignRoom(light.id, kitchen.id);
        roomRepository.failure = new Error("a room was looked for");

        useCase.assignRoom(light.id, null);

        assert.equal(endpointRepository.records.get(light.id)?.roomId, null);
        assert.deepEqual(bus.emitted[1], {
            name: "endpoint:room-changed",
            payload: { endpointId: light.id, roomId: null, timestamp: 1_000 },
        });
    });

    test("assignRoom throws RoomNotFoundError, before writing, and emits nothing when the room does not exist", () => {
        const { endpointRepository, light, bus, useCase } = setup();
        const missing = toRoomId(99);
        // The foreign key of the database would fail the write; the fake would take it.

        assert.throws(
            () => useCase.assignRoom(light.id, missing),
            (error) => {
                assert.ok(error instanceof RoomNotFoundError);
                assert.equal(error.code, "NOT_FOUND_ERROR");
                assert.deepEqual(error.data, { roomId: missing });
                return true;
            },
        );

        assert.equal(endpointRepository.records.get(light.id)?.roomId, null);
        assert.deepEqual(bus.emitted, []);
    });

    test("rename and assignRoom throw EndpointNotFoundError and emit nothing when the endpoint does not exist", () => {
        const { kitchen, bus, useCase } = setup();
        const missing = toEndpointId(NODE, 2);

        for (const change of [() => useCase.rename(missing, "Lamp"), () => useCase.assignRoom(missing, kitchen.id)]) {
            assert.throws(change, (error) => {
                assert.ok(error instanceof EndpointNotFoundError);
                assert.equal(error.code, "NOT_FOUND_ERROR");
                assert.deepEqual(error.data, { endpointId: missing });
                return true;
            });
        }
        assert.deepEqual(bus.emitted, []);
    });

    test("rename and assignRoom throw a failed write and emit nothing", () => {
        const { endpointRepository, light, kitchen, bus, useCase } = setup();
        const failure = new Error("disk I/O error");

        endpointRepository.failures.arm("setName", failure);
        assert.throws(() => useCase.rename(light.id, "Lamp"), failure);
        endpointRepository.failures.arm("setRoom", failure);
        assert.throws(() => useCase.assignRoom(light.id, kitchen.id), failure);
        assert.deepEqual(bus.emitted, []);
    });
});
