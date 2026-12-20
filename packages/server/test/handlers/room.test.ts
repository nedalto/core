import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { roomHandlers } from "../../src/handlers/room.ts";
import { RoomUseCase } from "../../src/use-cases/room.ts";
import { RoomView } from "../../src/views/room.ts";
import { RecordingBus } from "../helpers/bus.ts";
import { isValidationError } from "../helpers/errors.ts";
import { MemoryRoomRepository } from "../helpers/repository.ts";

function setup() {
    const roomRepository = new MemoryRoomRepository();
    const kitchen = roomRepository.create("Kitchen");
    const bus = new RecordingBus();
    const handlers = roomHandlers({
        roomView: new RoomView(roomRepository),
        roomUseCase: new RoomUseCase({ roomRepository, bus }),
    });
    return { roomRepository, kitchen, bus, handlers };
}

describe("roomHandlers", () => {
    test("every handler throws a ValidationError, before reading or writing, when the params are invalid", () => {
        const { roomRepository, kitchen, bus, handlers } = setup();
        // A failure armed on the repository would be thrown by the first call that reached it.
        const unreachable = new Error("The repository was reached");
        roomRepository.failure = unreachable;

        const invalid: [keyof typeof handlers, unknown, string][] = [
            ["room.list", { id: kitchen.id }, "id"],
            ["room.get", {}, "id"],
            ["room.add", { name: "" }, "name"],
            ["room.setName", { id: kitchen.id }, "name"],
            ["room.remove", { id: "kitchen" }, "id"],
        ];
        for (const [method, params, path] of invalid) {
            assert.throws(() => handlers[method](params), isValidationError(path), method);
        }
        assert.equal(roomRepository.failure, unreachable);
        assert.deepEqual(bus.emitted, []);
    });

    test("room.add creates a room with the name it is given", () => {
        const { roomRepository, handlers } = setup();

        const id = handlers["room.add"]({ name: "Hall" });

        assert.equal(roomRepository.records.get(id)?.name, "Hall");
    });

    test("room.setName renames the room it is given", () => {
        const { roomRepository, kitchen, handlers } = setup();

        handlers["room.setName"]({ id: kitchen.id, name: "Hall" });

        assert.equal(roomRepository.records.get(kitchen.id)?.name, "Hall");
    });

    test("room.remove removes the room it is given", () => {
        const { roomRepository, kitchen, handlers } = setup();

        handlers["room.remove"]({ id: kitchen.id });

        assert.equal(roomRepository.records.has(kitchen.id), false);
    });
});
