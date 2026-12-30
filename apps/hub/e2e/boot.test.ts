import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { scratchDirectory } from "./helpers/cleanup.ts";
import { runHubWithoutToken, startHub } from "./helpers/hub.ts";

describe("hub boot", () => {
    test("creates its log files, database and Matter storage under the paths of the environment", async (t) => {
        const { logPath, storagePath } = await startHub(t);

        assert.equal(existsSync(join(logPath, "hub.log")), true);
        assert.equal(existsSync(join(logPath, "matter", "hub.log")), true);
        assert.equal(existsSync(join(storagePath, "hub.db")), true);
        assert.equal(existsSync(join(storagePath, "matter")), true);
    });

    test("starts again on the same directory after a clean stop", async (t) => {
        const root = await scratchDirectory(t, "nedalto-e2e-hub-");
        const first = await startHub(t, { root });
        await first.stop();

        await startHub(t, { root });

        // Both starts appended to the one file, so the second did not replace it.
        assert.equal(readFileSync(join(first.logPath, "hub.log"), "utf8").match(/NOTICE Hub ready/g)?.length, 2);
    });

    test("starts again after it was killed, while another process has its pid", async (t) => {
        const root = await scratchDirectory(t, "nedalto-e2e-hub-");
        const first = await startHub(t, { root });
        await first.kill();
        // @matter/nodejs 0.18.2: the file holds the pid of the hub, which after a power cut any other process may have.
        const pidFile = join(first.storagePath, "matter", "hub", "matter.pid");
        writeFileSync(pidFile, readFileSync(pidFile, "utf8").replace(/^\d+/, String(process.pid)));

        await assert.doesNotReject(startHub(t, { root }));
    });

    test("exits with 1 and says why on stderr when another hub uses the storage", async (t) => {
        const root = await scratchDirectory(t, "nedalto-e2e-hub-");
        await startHub(t, { root });

        await assert.rejects(startHub(t, { root }), /exited with code 1 [^]*stderr:\n[^]*is another hub running\?/);
    });

    test("exits with 1 and says why on stderr when NEDALTO_AUTH_TOKEN is not set", async (t) => {
        const exit = await runHubWithoutToken(t);

        assert.equal(exit.code, 1);
        assert.match(exit.stderr, /Auth token must not be empty/);
    });
});
