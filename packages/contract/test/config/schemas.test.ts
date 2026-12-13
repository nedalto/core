import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { validateConfig } from "../../src/config/schemas.ts";
import { LogLevel } from "../../src/logger/types.ts";
import { issuesOf, rejectedPaths } from "../helpers/validation.ts";

const DEFAULTS = {
    server: { port: 8080 },
    logger: { level: "info", maxFileSize: "10M", maxFiles: 5, matterPayloads: false },
    matter: {},
};

describe("validateConfig", () => {
    test("returns the defaults for an empty object", () => {
        assert.deepEqual(validateConfig({}), DEFAULTS);
    });

    test("returns the defaults for sections that are empty objects", () => {
        assert.deepEqual(validateConfig({ server: {}, logger: {}, matter: {} }), DEFAULTS);
    });

    test("keeps the defaults of the fields that are absent", () => {
        const config = validateConfig({ server: { port: 9000 }, logger: { maxFiles: 2 } });

        assert.deepEqual(config, {
            server: { port: 9000 },
            logger: { ...DEFAULTS.logger, maxFiles: 2 },
            matter: DEFAULTS.matter,
        });
    });

    test("accepts the ends of the port range", () => {
        assert.equal(validateConfig({ server: { port: 1024 } }).server.port, 1024);
        assert.equal(validateConfig({ server: { port: 65535 } }).server.port, 65535);
    });

    test("rejects a port outside the range, fractional or not a number", () => {
        for (const port of [80, 1023, 65536, 8080.5, "8080", null]) {
            assert.deepEqual(rejectedPaths(validateConfig, { server: { port } }), ["server.port"], String(port));
        }
    });

    test("accepts a host", () => {
        assert.equal(validateConfig({ server: { host: "127.0.0.1" } }).server.host, "127.0.0.1");
    });

    test("rejects an empty host", () => {
        assert.deepEqual(rejectedPaths(validateConfig, { server: { host: "" } }), ["server.host"]);
    });

    test("accepts every log level", () => {
        for (const level of Object.values(LogLevel)) {
            assert.equal(validateConfig({ logger: { level } }).logger.level, level);
        }
    });

    test("rejects a log level that does not exist", () => {
        assert.deepEqual(rejectedPaths(validateConfig, { logger: { level: "verbose" } }), ["logger.level"]);
    });

    test("accepts a file size of a positive integer and each unit", () => {
        for (const maxFileSize of ["100B", "10K", "10M", "1G"]) {
            assert.equal(validateConfig({ logger: { maxFileSize } }).logger.maxFileSize, maxFileSize);
        }
    });

    test("rejects a file size without a number, without a unit, with another unit or not positive", () => {
        for (const maxFileSize of ["M", "10", "10T", "10m", "0M", "1.5M", "-1M", 10]) {
            assert.deepEqual(
                rejectedPaths(validateConfig, { logger: { maxFileSize } }),
                ["logger.maxFileSize"],
                String(maxFileSize),
            );
        }
    });

    test("rejects a number of files below one or fractional", () => {
        for (const maxFiles of [0, -1, 5.5]) {
            assert.deepEqual(
                rejectedPaths(validateConfig, { logger: { maxFiles } }),
                ["logger.maxFiles"],
                String(maxFiles),
            );
        }
    });

    test("accepts whether to log the payloads of Matter messages", () => {
        for (const matterPayloads of [true, false]) {
            assert.equal(validateConfig({ logger: { matterPayloads } }).logger.matterPayloads, matterPayloads);
        }
    });

    test("rejects a matterPayloads that is not a boolean", () => {
        for (const matterPayloads of ["true", 1, null]) {
            assert.deepEqual(
                rejectedPaths(validateConfig, { logger: { matterPayloads } }),
                ["logger.matterPayloads"],
                String(matterPayloads),
            );
        }
    });

    test("accepts a network interface name", () => {
        assert.equal(validateConfig({ matter: { networkInterface: "eth0" } }).matter.networkInterface, "eth0");
    });

    test("rejects an empty network interface name or null", () => {
        for (const networkInterface of ["", null]) {
            assert.deepEqual(
                rejectedPaths(validateConfig, { matter: { networkInterface } }),
                ["matter.networkInterface"],
                String(networkInterface),
            );
        }
    });

    test("rejects an unknown key, naming the keys the section admits", () => {
        assert.deepEqual(issuesOf(validateConfig, { logger: { maxsize: "10M" } }), [
            {
                path: "logger.maxsize",
                message: 'unknown key "maxsize", expected one of: level, maxFileSize, maxFiles, matterPayloads',
            },
        ]);
    });

    test("rejects an unknown key at the root and in every section", () => {
        assert.deepEqual(rejectedPaths(validateConfig, { serverr: {} }), ["serverr"]);
        assert.deepEqual(rejectedPaths(validateConfig, { server: { prot: 9000 } }), ["server.prot"]);
        assert.deepEqual(rejectedPaths(validateConfig, { matter: { interface: "eth0" } }), ["matter.interface"]);
    });

    test("lists every invalid field when several are invalid", () => {
        assert.deepEqual(rejectedPaths(validateConfig, { server: { port: 80 }, logger: { maxFiles: 0 } }), [
            "server.port",
            "logger.maxFiles",
        ]);
    });

    test("rejects input that is not a JSON object", () => {
        for (const input of ["text", 42, true, null, undefined, [], [{}]]) {
            assert.deepEqual(rejectedPaths(validateConfig, input), [null], JSON.stringify(input));
        }
    });

    test("rejects a section that is not an object", () => {
        for (const section of ["server", "logger", "matter"]) {
            for (const value of [[], [{}], null, "text"]) {
                assert.deepEqual(
                    rejectedPaths(validateConfig, { [section]: value }),
                    [section],
                    `${section}: ${JSON.stringify(value)}`,
                );
            }
        }
    });

    test("says that a section, or the whole input, must be an object when it is not one", () => {
        assert.deepEqual(issuesOf(validateConfig, { server: null }), [
            { path: "server", message: "must be an object, not null" },
        ]);
        assert.deepEqual(issuesOf(validateConfig, "text"), [{ path: null, message: 'must be an object, not "text"' }]);
    });
});
