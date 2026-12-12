/**
 * A component that owns long-lived resources, started and stopped by the hub.
 *
 * `start()` is called once. If it throws, the instance is unusable and the hub ends the
 * process, which is what releases anything the failed start had acquired.
 * `stop()` is not called while `start()` runs; before `start()` or after a failed one, it
 * does nothing. It may reject; the hub logs the error and goes on.
 * A stopped instance is not started again.
 * See `docs/decisions/0009-component-lifecycle.md`.
 */
export interface Lifecycle {
    start(): Promise<void>;
    stop(): Promise<void>;
}
