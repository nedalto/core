import type { Transactor } from "@nedalto/contract/database/ports.ts";

/** A `Transactor` that runs the transaction as it is and tells a test how it was used. */
export class RecordingTransactor implements Transactor {
    runs = 0;

    /** Whether a transaction is running now. */
    active = false;

    /** What `run` throws, once, after the transaction runs, as a commit that fails. */
    commitFailure: Error | undefined;

    run<T>(transaction: () => T): T {
        this.runs += 1;
        this.active = true;
        try {
            const result = transaction();
            const failure = this.commitFailure;
            this.commitFailure = undefined;
            if (failure !== undefined) {
                throw failure;
            }
            return result;
        } finally {
            this.active = false;
        }
    }
}
