import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { FastifyBaseLogger } from "fastify";
import { bindServerLogger } from "../../../observability/logger.js";
import { organizeLocalImagingSources } from "../localImagingOrganizer.js";

function createCapturingLogger(records: Array<{ level: string; args: unknown[] }>): FastifyBaseLogger {
	const makeLogger = (): FastifyBaseLogger => {
		const logger: FastifyBaseLogger = {
			level: "debug",
			silent: () => {},
			trace: (...args: unknown[]) => { records.push({ level: "trace", args }); },
			debug: (...args: unknown[]) => { records.push({ level: "debug", args }); },
			info: (...args: unknown[]) => { records.push({ level: "info", args }); },
			warn: (...args: unknown[]) => { records.push({ level: "warn", args }); },
			error: (...args: unknown[]) => { records.push({ level: "error", args }); },
			fatal: (...args: unknown[]) => { records.push({ level: "fatal", args }); },
			child: () => makeLogger(),
		};
		return logger;
	};
	return makeLogger();
}

describe("localImagingOrganizer stat failure logging", () => {
	it("logs stat failures via warn with original error instead of swallowing silently", async () => {
		const tempRoot = await mkdtemp(path.join(os.tmpdir(), "dente-org-warn-"));
		const sampleFile = path.join(tempRoot, "upper_jaw.stl");
		await writeFile(sampleFile, "solid test\nendsolid test\n", "utf8");

		const records: Array<{ level: string; args: unknown[] }> = [];
		bindServerLogger(createCapturingLogger(records));
		try {
			const res = await organizeLocalImagingSources(
				{
					rootPaths: [tempRoot],
					maxFolders: 5,
					maxDepth: 2,
					maxFilesPerFolder: 10,
					maxCandidates: 5,
					includeDicom: true,
					includeDentalModels: true,
				},
				{
					statFn: async () => {
						throw new Error("EACCES stat failed");
					},
				},
			);

			assert.ok(Array.isArray(res.cases));
			const warnRecord = records.find(
				(r) =>
					r.level === "warn" &&
					r.args.some(
						(a) => typeof a === "string" && a.includes("Local imaging organizer failed to stat file"),
					),
			);
			assert.ok(warnRecord, "Expected warn log when stat fails during local imaging scan");
			const payloadJson = JSON.stringify(warnRecord.args);
			assert.ok(payloadJson.includes("EACCES stat failed"), "Warn payload must preserve original error");
			assert.ok(payloadJson.includes("upper_jaw.stl"), "Warn payload must include failing file path");
		} finally {
			bindServerLogger(null);
			await rm(tempRoot, { recursive: true, force: true });
		}
	});
});
