import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toRoomId } from "@nedalto/contract/common/ids.ts";
import { RoomNotFoundError } from "@nedalto/contract/room/errors.ts";

import { RoomUseCase } from "../../src/use-cases/room.ts";
import { RecordingBus } from "../helpers/bus.ts";
import { MemoryRoomRepository } from "../helpers/repository.ts";

function setup() {
    const roomRepository = new MemoryRoomRepository();
    const kitchen = roomRepository.create("Kitchen");
    const bus = new RecordingBus();
    return { roomRepository, kitchen, bus, useCase: new RoomUseCase({ roomRepository, bus }) };
}

describe("RoomUseCase", () => {
    test("create stores a room, returns its id and emits room:added with the room", (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { roomRepository, bus, useCase } = setup();

        const id = useCase.create("Bedroom");

        assert.deepEqual(roomRepository.records.get(id), { id, name: "Bedroom" });
        assert.deepEqual(bus.emitted, [
            { name: "room:added", payload: { room: { id, name: "Bedroom" }, timestamp: 1_000 } },
        ]);
    });

    test("rename stores the name and emits room:renamed", (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { roomRepository, kitchen, bus, useCase } = setup();

        useCase.rename(kitchen.id, "Dining room");

        assert.equal(roomRepository.records.get(kitchen.id)?.name, "Dining room");
        assert.deepEqual(bus.emitted, [
            { name: "room:renamed", payload: { roomId: kitchen.id, name: "Dining room", timestamp: 1_000 } },
        ]);
    });

    test("remove deletes the room and emits room:removed", (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { roomRepository, kitchen, bus, useCase } = setup();

        useCase.remove(kitchen.id);

        assert.equal(roomRepository.records.has(kitchen.id), false);
        assert.deepEqual(bus.emitted, [{ name: "room:removed", payload: { roomId: kitchen.id, timestamp: 1_000 } }]);
    });

    test("rename and remove throw RoomNotFoundError and emit nothing when the room does not exist", () => {
        const { bus, useCase } = setup();
        const missing = toRoomId(99n);

        for (const change of [() => useCase.rename(missing, "Hall"), () => useCase.remove(missing)]) {
            assert.throws(change, (error) => {
                assert.ok(error instanceof RoomNotFoundError);
                assert.equal(error.code, "NOT_FOUND_ERROR");
                assert.deepEqual(error.data, { roomId: missing });
                return true;
            });
        }
        assert.deepEqual(bus.emitted, []);
    });

    test("create propagates a failed write and emits nothing", () => {
        const { roomRepository, bus, useCase } = setup();
        const failure = new Error("disk I/O error");
        roomRepository.failure = failure;

        assert.throws(() => useCase.create("Bedroom"), failure);
        assert.deepEqual(bus.emitted, []);
    });

    test("rename propagates a failed write and emits nothing", () => {
        const { roomRepository, kitchen, bus, useCase } = setup();
        const failure = new Error("disk I/O error");
        roomRepository.failure = failure;

        assert.throws(() => useCase.rename(kitchen.id, "Hall"), failure);
        assert.deepEqual(bus.emitted, []);
    });

    test("remove propagates a failed write and emits nothing", () => {
        const { roomRepository, kitchen, bus, useCase } = setup();
        const failure = new Error("disk I/O error");
        roomRepository.failure = failure;

        assert.throws(() => useCase.remove(kitchen.id), failure);
        assert.deepEqual(bus.emitted, []);
    });
});
