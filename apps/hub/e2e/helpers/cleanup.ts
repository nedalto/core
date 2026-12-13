import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

const stacks = new WeakMap<TestContext, AsyncDisposableStack>();

// The tests that a cleanup failed, which fails them even when their body passed.
const failedCleanups = new WeakSet<TestContext>();

/**
 * Runs `cleanup` when the test ends, last in first out, so what uses a resource is released before
 * the resource. Node 26.13: `context.after` runs its hooks in the order they were registered.
 */
export function defer(context: TestContext, cleanup: () => void | PromiseLike<void>): void {
    let stack = stacks.get(context);
    if (stack === undefined) {
        const created = new AsyncDisposableStack();
        stacks.set(context, created);
        context.after(() => created.disposeAsync());
        stack = created;
    }
    stack.defer(async () => {
        try {
            await cleanup();
        } catch (error) {
            failedCleanups.add(context);
            throw error;
        }
    });
}

/**
 * A new directory under the system's temporary one, removed when the test ends.
 * A test that fails keeps it, with the logs that say why, and names it in a diagnostic.
 */
export async function scratchDirectory(context: TestContext, prefix: string): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), prefix));
    defer(context, () => {
        // Node 26.15: whether the test passed is known by the time the hooks of `context.after` run, but not whether
        // a cleanup that ran before this one, such as the stop of the hub, failed it.
        if (context.passed && !failedCleanups.has(context)) {
            return rm(directory, { recursive: true, force: true });
        }
        context.diagnostic(`kept ${directory}`);
        return undefined;
    });
    return directory;
}
