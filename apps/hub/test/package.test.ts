import assert from "node:assert/strict";
import { globSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

interface Manifest {
    readonly dependencies?: Record<string, string>;
}

const ROOT = join(import.meta.dirname, "..", "..", "..");

const readManifest = (path: string): Manifest => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

test("package.json depends on what the packages depend on outside the workspace, with the same ranges", () => {
    const expected = new Map<string, string>();
    // As npm 11.21.3 finds the workspaces of `packages/*`: the folders that hold a package.json.
    for (const path of globSync("packages/*/package.json", { cwd: ROOT })) {
        for (const [dependency, range] of Object.entries(readManifest(path).dependencies ?? {})) {
            if (dependency.startsWith("@nedalto/")) {
                continue;
            }
            assert.equal(expected.get(dependency) ?? range, range, `the packages ask for two ranges of ${dependency}`);
            expected.set(dependency, range);
        }
    }

    assert.deepEqual(readManifest(join("apps", "hub", "package.json")).dependencies, Object.fromEntries(expected));
});

test("LICENSE is a file with the text of the one at the root", () => {
    const copy = join(ROOT, "apps", "hub", "LICENSE");
    // npm 11.21.3 does not pack a symbolic link, and reading one would give the text it points to.
    assert.ok(lstatSync(copy).isFile());
    assert.equal(readFileSync(copy, "utf8"), readFileSync(join(ROOT, "LICENSE"), "utf8"));
});
