import { DatabaseSync } from "node:sqlite";

import type { Lifecycle } from "@nedalto/contract/common/lifecycle.ts";

class StorageLock implements Lifecycle {
    readonly #filePath: string;
    readonly #connection: DatabaseSync;

    constructor(filePath: string) {
        this.#filePath = filePath;
        this.#connection = new DatabaseSync(filePath, { open: false });
    }

    async start(): Promise<void> {
        try {
            this.#connection.open();
            // Node 26.15 has no file locks of its own; a SQLite transaction that stays open holds one of the operating
            // system. IMMEDIATE, because with EXCLUSIVE two hubs that start at once can both fail (SQLite 3.54). The
            // journal in memory leaves no second file.
            this.#connection.exec("PRAGMA journal_mode = MEMORY; BEGIN IMMEDIATE;");
        } catch (error) {
            throw new Error(`Cannot lock ${this.#filePath}: is another hub running?`, { cause: error });
        }
    }

    async stop(): Promise<void> {
        if (this.#connection.isOpen) {
            this.#connection.close();
        }
    }
}

/**
 * Keeps any other hub off the storage: `start()` rejects while another process holds `filePath`.
 * The operating system frees it when the process ends, however it ends; the file, always empty, stays and means
 * nothing by itself.
 */
export const createStorageLock = (filePath: string): Lifecycle => new StorageLock(filePath);
