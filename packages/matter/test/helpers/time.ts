import type { TestContext } from "node:test";

import { defer } from "./cleanup.ts";

const STEP = 100;
const DAY = 24 * 60 * 60 * 1_000;

/** From now until the test ends, what is scheduled waits for `passTime`. */
export function holdTime(context: TestContext): void {
    const { clearTimeout } = globalThis;
    context.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const { clearTimeout: clearHeld } = globalThis;
    // Node 26.15.1: the mock does not stop what was scheduled before it, which would keep the process waiting.
    globalThis.clearTimeout = (timer) => {
        clearTimeout(timer);
        clearHeld(timer);
    };
    // Before the nodes are closed, which waits for timers.
    defer(context, () => context.mock.timers.reset());
}

/** Lets time pass at once until `awaited` settles, a day of it at most. */
export async function passTime<T>(context: TestContext, awaited: Promise<T>): Promise<T> {
    const day = Promise.withResolvers<never>();
    let passed = 0;
    let turn: NodeJS.Immediate;
    function pass(): void {
        context.mock.timers.tick(STEP);
        passed += STEP;
        if (passed < DAY) {
            turn = setImmediate(pass);
        } else {
            day.reject(new Error("Nothing after a day"));
        }
    }
    turn = setImmediate(pass);
    try {
        return await Promise.race([awaited, day.promise]);
    } finally {
        clearImmediate(turn);
    }
}
