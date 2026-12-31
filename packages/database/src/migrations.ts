import type { DatabaseSync } from "node:sqlite";

export interface Migration {
    readonly version: number;
    readonly description: string;
    readonly up: (connection: DatabaseSync) => void;
}

export const MIGRATIONS: readonly Migration[] = [
    {
        version: 1,
        description: "rooms, nodes and endpoints",
        up: (connection) => {
            // Deleting a node or a room needs no further statement: the repositories rely on these
            // two actions, which fire because the connection enforces foreign keys.
            // AUTOINCREMENT keeps SQLite from giving a new room the id of the last one deleted.
            // A node id is text, in 16 hexadecimal digits: an INTEGER does not hold every uint64.
            // WITHOUT ROWID stores nodes and endpoints ordered by their key, with no hidden rowid or extra index.
            // An endpoint that its node no longer has keeps its row, for its name and its room to come back with it:
            // `deleted_at` says since when, in seconds since the epoch.
            connection.exec(`
                CREATE TABLE rooms (
                    id   INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL
                ) STRICT;

                CREATE TABLE nodes (
                    id TEXT PRIMARY KEY
                ) STRICT, WITHOUT ROWID;

                CREATE TABLE endpoints (
                    node_id    TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
                    number     INTEGER NOT NULL,
                    name       TEXT,
                    room_id    INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
                    deleted_at INTEGER,
                    PRIMARY KEY (node_id, number)
                ) STRICT, WITHOUT ROWID;
            `);
        },
    },
];
