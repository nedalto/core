import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, type TestContext, test } from "node:test";

import { createStorageLock } from "../src/lock.ts";

function temporaryFile(context: TestContext): string {
    const directory = mkdtempSync(join(tmpdir(), "nedalto-lock-"));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    return join(directory, "hub.lock");
}

describe("createStorageLock", () => {
    test("stop() before start() does nothing", async (context) => {
        const lock = createStorageLock(temporaryFile(context));

        await assert.doesNotReject(lock.stop());
    });

    test("start() rejects with the path of the file while another holds it", async (context) => {
        const filePath = temporaryFile(context);
        const holder = createStorageLock(filePath);
        await holder.start();
        const lock = createStorageLock(filePath);

        await assert.rejects(lock.start(), { message: `Cannot lock ${filePath}: is another hub running?` });

        await lock.stop();
        await holder.stop();
    });

    test("start() takes the file while another only reads it", async (context) => {
        const filePath = temporaryFile(context);
        const reader = new DatabaseSync(filePath);
        reader.exec("BEGIN; SELECT * FROM sqlite_schema;");
        const lock = createStorageLock(filePath);

        await assert.doesNotReject(lock.start());

        await lock.stop();
        reader.close();
    });

    test("stop() lets another take the file", async (context) => {
        const filePath = temporaryFile(context);
        const first = createStorageLock(filePath);
        await first.start();
        await first.stop();
        const second = createStorageLock(filePath);

        await assert.doesNotReject(second.start());

        await second.stop();
    });

    test("start() creates no file besides its own", async (context) => {
        const filePath = temporaryFile(context);
        const lock = createStorageLock(filePath);

        await lock.start();

        assert.deepEqual(readdirSync(dirname(filePath)), ["hub.lock"]);
        await lock.stop();
    });
});
