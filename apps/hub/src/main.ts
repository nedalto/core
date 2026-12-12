import { join } from "node:path";

import { loadConfig } from "@nedalto/config/config.ts";
import { resolveEnvironment } from "@nedalto/config/environment.ts";

import manifest from "../package.json" with { type: "json" };
import { createHub } from "./hub.ts";
import { run } from "./run.ts";

await run({
    create: () => {
        const environment = resolveEnvironment();
        return createHub(environment, loadConfig(join(environment.configPath, "hub.json")), manifest.version);
    },
    process,
});
