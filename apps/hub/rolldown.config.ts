import { join } from "node:path";

import { defineConfig, type Plugin } from "rolldown";

// Matches the module by path, so that renaming or moving it fails `verifySdkIsolation` instead of passing unnoticed.
const SDK_CONFIG_MODULE = /packages\/matter\/src\/sdk-config\.ts$/;
const SDK_CONFIG_CHUNK = "sdk-config";

// Fails the build unless `sdk-config.ts` came out as a chunk of its own, the only way that it runs before the SDK.
const verifySdkIsolation = (): Plugin => ({
    name: "nedalto-verify-sdk-isolation",
    generateBundle(_options, bundle) {
        const chunk = Object.values(bundle).find(
            (output) => output.type === "chunk" && output.name === SDK_CONFIG_CHUNK,
        );
        if (chunk?.type !== "chunk") {
            this.error(`no ${SDK_CONFIG_CHUNK} chunk was emitted: ${SDK_CONFIG_MODULE} matched no module`);
        }
        const [only, ...others] = chunk.moduleIds;
        if (only === undefined || !SDK_CONFIG_MODULE.test(only) || others.length > 0) {
            this.error(
                `the ${SDK_CONFIG_CHUNK} chunk must hold that module alone, and holds: ${chunk.moduleIds.join(", ")}`,
            );
        }
    },
});

export default defineConfig({
    input: join(import.meta.dirname, "src", "main.ts"),
    platform: "node",
    plugins: [verifySdkIsolation()],
    // Bundles the workspace packages; any other import, of Node or of a dependency in package.json, stays an import.
    external: (id) => !(id.startsWith("@nedalto/") || id.startsWith(".") || id.startsWith("/")),
    output: {
        format: "esm",
        dir: join(import.meta.dirname, "dist"),
        cleanDir: true,
        entryFileNames: "main.js",
        chunkFileNames: "[name].js",
        banner: (chunk) => (chunk.isEntry ? "#!/usr/bin/env node" : ""),
        comments: false,
        // Inside main.js, the assignments of sdk-config.ts would run after the SDK has loaded, when @matter/nodejs
        // 0.18.1 rejects them; as a chunk, main.js imports it before the SDK.
        // See `docs/decisions/0011-running-and-distributing-the-hub.md`.
        codeSplitting: { groups: [{ name: SDK_CONFIG_CHUNK, test: SDK_CONFIG_MODULE }] },
    },
});
