import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createOsControlBridge } from "../osControlBridge.cjs";

describe("osControlBridge cross-platform safety (darwin/linux)", () => {
	it("lists real processes from ps and protects postgres/dente by name on linux", async () => {
		const bridge = createOsControlBridge({
			platform: "linux",
			electronApi: null,
			execFileAsyncFn: async (cmd, args) => {
				assert.equal(cmd, "ps");
				assert.deepEqual(args, ["-axo", "pid=,rss=,pcpu=,comm="]);
				return {
					stdout: [
						"  412  81920  1.5 /usr/lib/postgresql/18/bin/postgres",
						"  987  16384  0.4 /usr/bin/romexis-helper",
					].join("\n"),
					stderr: "",
				};
			},
		});
		const res = await bridge.performProcessAction("list");
		assert.equal(res.ok, true);
		assert.equal(res.processes.length, 2);
		assert.equal(res.processes[0].name, "postgres");
		assert.equal(res.processes[0].protected, true);
		assert.equal(res.processes[1].name, "romexis-helper");
		assert.equal(res.processes[1].protected, false);
	});

	it("refuses to kill postgres by protected process name on macOS/linux", async () => {
		const bridge = createOsControlBridge({
			platform: "darwin",
			electronApi: null,
			execFileAsyncFn: async () => ({
				stdout: "  555  65536  0.8 /opt/homebrew/bin/postgres\n",
				stderr: "",
			}),
		});
		const res = await bridge.performProcessAction("kill", { pid: 555 });
		assert.equal(res.ok, false);
		assert.equal(res.code, "PROTECTED_PID");
	});

	it("uses cmd+v chord for Cyrillic clipboard paste on macOS", async () => {
		let seenKeys = null;
		const bridge = createOsControlBridge({
			platform: "darwin",
			electronApi: {
				clipboard: {
					readText: () => "",
					writeText: () => {},
					clear: () => {},
				},
			},
			worker: {
				call: async (op, params) => {
					if (op === "input.hotkey") seenKeys = params.keys;
					return { ok: true, data: {} };
				},
				dispose: async () => {},
			},
		});
		const res = await bridge.performInputAction("type_text", { text: "Привет врач" });
		assert.equal(res.ok, true);
		assert.deepEqual(seenKeys, ["cmd", "v"]);
	});
});
