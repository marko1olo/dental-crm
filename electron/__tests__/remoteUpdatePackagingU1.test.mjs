import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	REQUIRED_PACKAGED_UPDATER_FILES,
	matchesBuilderFilePattern,
	validateDesktopBuilderConfig,
} from "../scripts/package-desktop.mjs";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const electronDir = path.resolve(__dirname, "..");

function loadBuilderConfig() {
	return JSON.parse(fs.readFileSync(path.join(electronDir, "electron-builder.json"), "utf8"));
}

describe("RemoteUpdate U1 desktop packaging, updater files[], and sandbox preload version", () => {
	test("electron-builder.json passes validateDesktopBuilderConfig and includes updater + dente-migrate", () => {
		const cfg = loadBuilderConfig();
		const result = validateDesktopBuilderConfig(cfg, { electronDir, verifyFilesExist: true });
		assert.ok(result.winTargetNames.includes("nsis"));
		assert.ok(result.winTargetNames.includes("portable"));
		assert.equal(result.publishCount, 1);

		for (const reqFile of REQUIRED_PACKAGED_UPDATER_FILES) {
			assert.equal(
				cfg.files.some((pattern) => matchesBuilderFilePattern(pattern, reqFile)),
				true,
				`Expected electron-builder.json files[] to match ${reqFile}`,
			);
		}
		assert.equal(cfg.nsis.differentialPackage, true);
		assert.equal(cfg.win.verifyUpdateCodeSignature, true);
		assert.equal(cfg.publish.provider, "generic");
		assert.equal(cfg.publish.channel, "stable");
		assert.ok(cfg.publish.url.startsWith("https://"));
	});

	test("validateDesktopBuilderConfig fails closed when updater/**/*.cjs, publish, differentialPackage, or signature verification are removed", () => {
		const base = loadBuilderConfig();

		const withoutUpdater = {
			...base,
			files: base.files.filter((p) => !String(p).includes("updater")),
		};
		assert.throws(
			() => validateDesktopBuilderConfig(withoutUpdater, { electronDir, verifyFilesExist: true }),
			/updater\/abSlotManager\.cjs/,
		);

		const withoutMigrate = {
			...base,
			files: base.files.filter((p) => !String(p).includes("dente-migrate")),
		};
		assert.throws(
			() => validateDesktopBuilderConfig(withoutMigrate, { electronDir, verifyFilesExist: true }),
			/bin\/dente-migrate\.cjs/,
		);

		const withoutPublish = { ...base };
		delete withoutPublish.publish;
		assert.throws(
			() => validateDesktopBuilderConfig(withoutPublish, { electronDir, verifyFilesExist: true }),
			/publish feed/,
		);

		const httpPublish = {
			...base,
			publish: { ...base.publish, url: "http://updates.example.test/desktop/" },
		};
		assert.throws(
			() => validateDesktopBuilderConfig(httpPublish, { electronDir, verifyFilesExist: true }),
			/HTTPS/,
		);

		const badChannel = {
			...base,
			publish: { ...base.publish, channel: "beta" },
		};
		assert.throws(
			() => validateDesktopBuilderConfig(badChannel, { electronDir, verifyFilesExist: true }),
			/publish\.channel/,
		);

		const noDelta = {
			...base,
			nsis: { ...base.nsis, differentialPackage: false },
		};
		assert.throws(
			() => validateDesktopBuilderConfig(noDelta, { electronDir, verifyFilesExist: true }),
			/differentialPackage/,
		);

		const noSigVerify = {
			...base,
			win: { ...base.win, verifyUpdateCodeSignature: false },
		};
		assert.throws(
			() => validateDesktopBuilderConfig(noSigVerify, { electronDir, verifyFilesExist: true }),
			/verifyUpdateCodeSignature/,
		);
	});

	test("preload.cjs reads sandbox-safe --dente-app-version argv instead of hardcoded 0.1.0", () => {
		const preloadPath = require.resolve("../preload.cjs");
		const origLoad = Module._load;
		const origArgv = process.argv;
		const origEnvVersion = process.env.DENTE_APP_VERSION;
		let exposed = null;

		const runPreloadWith = (argv, envVersion) => {
			exposed = null;
			delete require.cache[preloadPath];
			process.argv = argv;
			if (envVersion === undefined) delete process.env.DENTE_APP_VERSION;
			else process.env.DENTE_APP_VERSION = envVersion;

			Module._load = function patchedLoad(request, parent, isMain) {
				if (request === "electron") {
					return {
						contextBridge: {
							exposeInMainWorld(_key, api) {
								exposed = api;
							},
						},
						ipcRenderer: {
							invoke: async () => null,
							on() {},
							removeListener() {},
						},
					};
				}
				return origLoad.call(this, request, parent, isMain);
			};
			try {
				const loaded = require("../preload.cjs");
				return { exposed, loaded };
			} finally {
				Module._load = origLoad;
				delete require.cache[preloadPath];
			}
		};

		try {
			const withArg = runPreloadWith(["electron", "--dente-app-version=3.9.1"], undefined);
			assert.equal(withArg.exposed.version, "3.9.1");
			assert.equal(withArg.loaded.resolveDesktopVersion(["node", "--dente-app-version=5.0.0"], {}), "5.0.0");

			const withEnv = runPreloadWith(["electron"], "4.2.0");
			assert.equal(withEnv.exposed.version, "4.2.0");

			const missing = runPreloadWith(["electron"], undefined);
			assert.equal(missing.exposed.version, "unknown");
		} finally {
			process.argv = origArgv;
			if (origEnvVersion === undefined) delete process.env.DENTE_APP_VERSION;
			else process.env.DENTE_APP_VERSION = origEnvVersion;
		}
	});
});
