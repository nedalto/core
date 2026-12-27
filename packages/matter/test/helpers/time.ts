import type { TestContext } from "node:test";

import { defer } from "./cleanup.ts";

const STEP = 100;
// In real time: what a test awaits can depend on a timer set before the time was held.
const PATIENCE = 10_000;

/**
 * From now until the test ends, what is scheduled waits for `passTime`.
 * Returns a function that says how many milliseconds have passed since.
 */
export function holdTime(context: TestContext): () => number {
    const { clearTimeout } = globalThis;
    context.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const { clearTimeout: clearHeld } = globalThis;
    // Node 26.15.1: the mock does not stop what was scheduled before it, which would keep the process waiting. Either
    // function stops a timer of the other.
    globalThis.clearTimeout = globalThis.clearInterval = (timer) => {
        clearTimeout(timer);
        clearHeld(timer);
    };
    // Node 26.15.1: its own mock of `AbortSignal.timeout` aborts with an AbortError, and the real one with a
    // TimeoutError. @matter/general 0.18.2 turns only the first into an error of its own.
    context.mock.method(AbortSignal, "timeout", (delay: number) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), delay);
        return controller.signal;
    });
    // Before the nodes are closed, which waits for timers.
    defer(context, () => context.mock.timers.reset());
    let passed = 0;
    setInterval(() => {
        passed += STEP;
    }, STEP);
    return () => passed;
}

/** Lets time pass at once until `awaited` settles, and gives up after 10 s of real time. */
export async function passTime<T>(context: TestContext, awaited: Promise<T>): Promise<T> {
    const tooLong = Promise.withResolvers<never>();
    const started = performance.now();
    let turn: NodeJS.Immediate;
    function pass(): void {
        context.mock.timers.tick(STEP);
        if (performance.now() - started < PATIENCE) {
            turn = setImmediate(pass);
        } else {
            tooLong.reject(new Error("Nothing after 10 s"));
        }
    }
    turn = setImmediate(pass);
    try {
        return await Promise.race([awaited, tooLong.promise]);
    } finally {
        clearImmediate(turn);
    }
}
