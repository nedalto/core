import assert from "node:assert/strict";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext, test } from "node:test";

import type { Environment } from "@nedalto/config/environment.ts";
import { validateConfig } from "@nedalto/contract/config/schemas.ts";

import { createHub } from "../src/hub.ts";
import { createStorageLock } from "../src/lock.ts";

const VERSION = "0.0.1";

function temporaryEnvironment(context: TestContext): Environment {
    const directory = mkdtempSync(join(tmpdir(), "nedalto-hub-"));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    return {
        configPath: directory,
        storagePath: join(directory, "storage"),
        logPath: join(directory, "log"),
        authToken: "test-token",
    };
}

// Linux lists the descriptors of the process in /dev/fd.
const openDescriptors = (): number => readdirSync("/dev/fd").length;

describe("createHub", () => {
    test("stop() before start() does nothing", async (context) => {
        const hub = createHub(temporaryEnvironment(context), validateConfig({}), VERSION);

        await assert.doesNotReject(hub.stop());
    });

    test("start() rejects when a directory cannot be created", async (context) => {
        const environment = temporaryEnvironment(context);
        writeFileSync(join(environment.configPath, "blocker"), "");
        const hub = createHub(
            { ...environment, storagePath: join(environment.configPath, "blocker", "storage") },
            validateConfig({}),
            VERSION,
        );

        await assert.rejects(hub.start(), { code: "ENOTDIR" });
    });

    test("start() creates a missing storage directory that only its user can open", async (context) => {
        const environment = temporaryEnvironment(context);
        // A file where the log directory goes fails the start right after the storage directory exists.
        writeFileSync(environment.logPath, "");
        const hub = createHub(environment, validateConfig({}), VERSION);

        await assert.rejects(hub.start(), { code: "ENOTDIR" });

        assert.equal(statSync(environment.storagePath).mode & 0o777, 0o700);
    });

    test("start() rejects without opening the database while another hub uses the storage", async (context) => {
        const environment = temporaryEnvironment(context);
        mkdirSync(environment.storagePath);
        const lock = createStorageLock(join(environment.storagePath, "hub.lock"));
        await lock.start();
        context.after(() => lock.stop());
        const hub = createHub(environment, validateConfig({}), VERSION);

        await assert.rejects(hub.start(), /is another hub running\?$/);

        assert.equal(existsSync(join(environment.storagePath, "hub.db")), false);
    });

    test("start() logs its version, the error and the stop of what had started, and closes hub.log last, when matter/hub.log cannot be opened", async (context) => {
        const environment = temporaryEnvironment(context);
        mkdirSync(environment.logPath);
        writeFileSync(join(environment.logPath, "matter"), "");
        const hub = createHub(environment, validateConfig({}), VERSION);
        const descriptors = openDescriptors();

        await assert.rejects(hub.start(), { code: "ENOTDIR" });

        const log = readFileSync(join(environment.logPath, "hub.log"), "utf8");
        assert.match(log, /^\S+ \S+ NOTICE Hub starting 0\.0\.1\n/);
        assert.match(log, / ERROR Hub failed to start /);
        // The database logs its stop before hub.log closes, and the hub's line is the last.
        assert.match(log, / NOTICE Database closed\n[^\n]* NOTICE Hub stopped\n$/);
        assert.equal(openDescriptors(), descriptors);
    });
});
