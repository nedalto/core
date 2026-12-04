import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toRoomId } from "@nedalto/contract/common/ids.ts";
import { RoomNotFoundError } from "@nedalto/contract/room/errors.ts";

import { RoomView } from "../../src/views/room.ts";
import { MemoryRoomRepository } from "../helpers/repository.ts";

function setup() {
    const repository = new MemoryRoomRepository();
    const kitchen = repository.create("Kitchen");
    const bedroom = repository.create("Bedroom");
    return { kitchen, bedroom, view: new RoomView(repository) };
}

describe("RoomView", () => {
    test("lists the rooms of the repository", () => {
        const { kitchen, bedroom, view } = setup();

        assert.deepEqual(view.list(), [kitchen, bedroom]);
    });

    test("returns the room with the id", () => {
        const { bedroom, view } = setup();

        assert.deepEqual(view.get(bedroom.id), bedroom);
    });

    test("throws RoomNotFoundError, naming the room, when the room does not exist", () => {
        const missing = toRoomId(99n);

        assert.throws(
            () => setup().view.get(missing),
            (error) => {
                assert.ok(error instanceof RoomNotFoundError);
                assert.equal(error.code, "NOT_FOUND_ERROR");
                assert.deepEqual(error.data, { roomId: missing });
                return true;
            },
        );
    });
});
