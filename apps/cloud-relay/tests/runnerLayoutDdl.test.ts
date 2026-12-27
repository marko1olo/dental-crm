import { execFileSync } from "node:child_process";
import { cp, mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

/**
 * S5-P0: cloud-relay runner crash-loop on the control-plane DDL import.
 *
 * The production runner image copies only `package.json` + `dist` for
 * `@dental/cloud-relay` and `@dental/control-plane`. The DDL SSOT
 * (`apps/control-plane/drizzle/0001_control_plane_baseline.sql`) is NOT part
 * of that layout, and `controlPlaneSchema.ts` executed `readFileSync` of the
 * DDL at module load: any import of the schema module inside the runner
 * container died with ENOENT before the process could serve a single request
 * (crash-loop, prod node never comes up).
 *
 * These tests rebuild the EXACT runner layout in a temp dir — dist copies
 * without `drizzle/`, a self-contained `node_modules` — and assert:
 *   1. importing `controlPlaneSchema.js` does NOT throw at module load
 *      (lazy DDL initialization);
 *   2. reading the DDL through the lazy getter fails CLOSED with a
 *      descriptive error when the file is absent from the runner layout;
 *   3. when `drizzle/` IS copied into the layout (the Dockerfile fix),
 *      the lazy getter returns the full baseline DDL.
 */

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..", "..", "..");

async function buildRunnerLayout(withDrizzle: boolean): Promise<string> {
	const tmpRoot = await mkdtemp(path.join(tmpdir(), "relay-runner-"));
	const appDir = path.join(tmpRoot, "app");
	await mkdir(path.join(appDir, "apps", "cloud-relay"), { recursive: true });
	await mkdir(path.join(appDir, "apps", "control-plane"), { recursive: true });
	await mkdir(path.join(appDir, "packages", "shared"), { recursive: true });

	// Same COPY set as the Dockerfile runner stage: package.json + dist (+ shared).
	await cp(
		path.join(repoRoot, "apps", "cloud-relay", "dist"),
		path.join(appDir, "apps", "cloud-relay", "dist"),
		{ recursive: true },
	);
	await cp(
		path.join(repoRoot, "apps", "cloud-relay", "package.json"),
		path.join(appDir, "apps", "cloud-relay", "package.json"),
	);
	await cp(
		path.join(repoRoot, "apps", "control-plane", "dist"),
		path.join(appDir, "apps", "control-plane", "dist"),
		{ recursive: true },
	);
	await cp(
		path.join(repoRoot, "apps", "control-plane", "package.json"),
		path.join(appDir, "apps", "control-plane", "package.json"),
	);
	await cp(
		path.join(repoRoot, "packages", "shared", "dist"),
		path.join(appDir, "packages", "shared", "dist"),
		{ recursive: true },
	);
	await cp(
		path.join(repoRoot, "packages", "shared", "package.json"),
		path.join(appDir, "packages", "shared", "package.json"),
	);
	if (withDrizzle) {
		// The Dockerfile fix: ship the DDL SSOT into the runner layout.
		await cp(
			path.join(repoRoot, "apps", "control-plane", "drizzle"),
			path.join(appDir, "apps", "control-plane", "drizzle"),
			{ recursive: true },
		);
	}

	// Self-contained node_modules: the workspace package points at the temp
	// copy (so the DDL resolves INSIDE the temp layout), runtime deps point
	// at the real root node_modules.
	const nm = path.join(appDir, "node_modules");
	await mkdir(path.join(nm, "@dental"), { recursive: true });
	await symlink(
		path.join(appDir, "apps", "control-plane"),
		path.join(nm, "@dental", "control-plane"),
	);
	await symlink(
		path.join(appDir, "packages", "shared"),
		path.join(nm, "@dental", "shared"),
	);
	for (const dep of ["pg", "zod"]) {
		await symlink(
			path.join(repoRoot, "node_modules", dep),
			path.join(nm, dep),
		);
	}
	return tmpRoot;
}

describe("cloud-relay runner layout: control-plane DDL (S5-P0)", () => {
	let withoutDrizzle: string;
	let withDrizzle: string;

	before(async () => {
		withoutDrizzle = await buildRunnerLayout(false);
		withDrizzle = await buildRunnerLayout(true);
	});

	after(async () => {
		await rm(withoutDrizzle, { recursive: true, force: true });
		await rm(withDrizzle, { recursive: true, force: true });
	});

	it("imports cleanly without drizzle/ present and fails closed on the lazy read", () => {
		const schemaPath = path.join(
			withoutDrizzle,
			"app",
			"apps",
			"cloud-relay",
			"dist",
			"controlPlane",
			"controlPlaneSchema.js",
		);
		const schemaUrl = pathToFileURL(schemaPath).href;
		const script = `
			// Module load is the crash-loop vector: it must succeed even when the
			// DDL file is missing from the runner layout.
			const { getControlPlaneDdlSql } = await import(${JSON.stringify(schemaUrl)});
			try {
				const ddl = getControlPlaneDdlSql();
				console.log(JSON.stringify({ moduleLoaded: true, threw: false, ddlLength: ddl.length }));
			} catch (err) {
				console.log(JSON.stringify({
					moduleLoaded: true,
					threw: true,
					message: err instanceof Error ? err.message : String(err),
				}));
			}
		`;
		const stdout = execFileSync(
			process.execPath,
			["--input-type=module", "-e", script],
			{ cwd: withoutDrizzle, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } },
		);
		const verdict = JSON.parse(stdout) as {
			moduleLoaded: boolean;
			threw: boolean;
			message: string;
		};
		assert.equal(
			verdict.moduleLoaded,
			true,
			"module import must not throw at load time (crash-loop vector)",
		);
		assert.equal(verdict.threw, true, "missing DDL must fail closed, not return ''");
		assert.match(verdict.message, /0001_control_plane_baseline\.sql/);
		assert.match(verdict.message, /runner image must copy/);
	});

	it("returns the full baseline DDL when drizzle/ ships in the runner layout", () => {
		const schemaUrl = pathToFileURL(
			path.join(withDrizzle, "app", "apps", "cloud-relay", "dist", "controlPlane", "controlPlaneSchema.js"),
		).href;
		const script = `
			const { getControlPlaneDdlSql } = await import(
				${JSON.stringify(schemaUrl)}
			);
			const ddl = getControlPlaneDdlSql();
			console.log(JSON.stringify({
				hasTenants: ddl.includes("control_plane_tenants"),
				hasUuidv7: ddl.includes("DEFAULT uuidv7()"),
			}));
		`;
		const stdout = execFileSync(
			process.execPath,
			["--input-type=module", "-e", script],
			{ cwd: withDrizzle, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } },
		);
		const verdict = JSON.parse(stdout) as { hasTenants: boolean; hasUuidv7: boolean };
		assert.equal(verdict.hasTenants, true);
		assert.equal(verdict.hasUuidv7, true);
	});
});
