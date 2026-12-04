import type { ClientEventBus } from "@nedalto/contract/client-events.ts";
import type { RoomId } from "@nedalto/contract/common/ids.ts";
import type { RoomRepository } from "@nedalto/contract/room/ports.ts";

export interface RoomUseCaseDeps {
    readonly roomRepository: RoomRepository;
    readonly bus: ClientEventBus;
}

/** Writes rooms and announces each write once it is stored. */
export class RoomUseCase {
    readonly #roomRepository: RoomRepository;
    readonly #bus: ClientEventBus;

    constructor({ roomRepository, bus }: RoomUseCaseDeps) {
        this.#roomRepository = roomRepository;
        this.#bus = bus;
    }

    create(name: string): RoomId {
        const room = this.#roomRepository.create(name);
        this.#bus.emit("room:added", { room, timestamp: Date.now() });
        return room.id;
    }

    /** Throws `RoomNotFoundError` if the room does not exist. */
    rename(id: RoomId, name: string): void {
        this.#roomRepository.setName(id, name);
        this.#bus.emit("room:renamed", { roomId: id, name, timestamp: Date.now() });
    }

    /** Throws `RoomNotFoundError` if the room does not exist. */
    remove(id: RoomId): void {
        this.#roomRepository.delete(id);
        this.#bus.emit("room:removed", { roomId: id, timestamp: Date.now() });
    }
}
