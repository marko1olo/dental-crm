import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { collectLiveRepoFacts, scanDocsDrift } from "./docsDriftScanner.js";

const REPO_ROOT = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
	"..",
	"..",
	"..",
	"..",
);

describe("W73 / H-74: Docs Drift & Master Cards Truth Gate", () => {
	it("collects live facts from the real repository without missing core SSOT files", () => {
		const facts = collectLiveRepoFacts(REPO_ROOT);
		assert.ok(facts.ddlTopFiles.length > 0, "Expected top-level SQL migrations in apps/api/drizzle");
		assert.ok(facts.ddlMaxNumber !== null && /^\d{4}$/.test(facts.ddlMaxNumber));
		assert.ok(facts.schemaFileCount > 50, "Expected >50 Drizzle schema files");
		assert.ok(facts.pgTableCount > 200, "Expected >200 pgTable definitions");
		assert.equal(facts.appViews.length, 16, "Expected 16 AppView entries in routeUtils.ts");
		assert.equal(
			facts.primaryWorkspaceViews.length,
			15,
			"Expected 15 PrimaryWorkspaceView entries in workspaceRoutes.ts",
		);
	});

	it("passes drift verification against live .agents docs with 0 issues", () => {
		const report = scanDocsDrift(REPO_ROOT);
		assert.ok(report.checkedScriptRefs >= 1, "Expected script refs checked in COMMANDS_AND_TESTS/API_ROUTES_CATALOG");
		assert.ok(report.checkedWebRefs >= 20, "Expected >=20 frontend file refs checked in FRONTEND_VIEWS_MAP");
		assert.ok(report.checkedRelativeLinks >= 3, "Expected >=3 relative links checked in 07B cards");
		assert.deepEqual(
			report.issues,
			[],
			`Docs drift detected:\n${report.issues.map((i) => `- [${i.kind}] ${i.file}: ${i.detail}`).join("\n")}`,
		);
	});

	it("rejects synthetic broken fixtures: stale DDL head, broken script ref, missing web path, missing/duplicate H-card, broken relative link", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-docs-drift-neg-"));
		try {
			fs.mkdirSync(path.join(tmpRoot, ".agents", "architecture", "v2-horizon"), { recursive: true });
			fs.mkdirSync(path.join(tmpRoot, "apps", "api", "drizzle"), { recursive: true });
			fs.mkdirSync(path.join(tmpRoot, "apps", "api", "src", "db", "schema"), { recursive: true });
			fs.mkdirSync(path.join(tmpRoot, "apps", "web", "src", "utils"), { recursive: true });
			fs.mkdirSync(path.join(tmpRoot, "scripts"), { recursive: true });

			fs.writeFileSync(
				path.join(tmpRoot, "apps", "api", "drizzle", "0348_money_check_violations.sql"),
				"SELECT 1;\n",
			);
			fs.writeFileSync(
				path.join(tmpRoot, "apps", "api", "src", "db", "schema", "demo.ts"),
				'export const t = pgTable("t", {});\n',
			);
			fs.writeFileSync(
				path.join(tmpRoot, "apps", "web", "src", "utils", "routeUtils.ts"),
				'export const appViews = ["shift", "schedule"] as const;\n',
			);
			fs.writeFileSync(
				path.join(tmpRoot, ".agents", "DATABASE.md"),
				"<!-- DOCS_DRIFT_METRICS: measured_at=2026-01-01 schema_files=1 pg_tables=1 ddl_top_sql=1 ddl_max=0340 -->\nLatest: 0340\n",
			);
			fs.writeFileSync(
				path.join(tmpRoot, ".agents", "COMMANDS_AND_TESTS.md"),
				"Run `node scripts/check-nonexistent.mjs`.\n",
			);
			fs.writeFileSync(
				path.join(tmpRoot, ".agents", "API_ROUTES_CATALOG.md"),
				"See `scripts/check-also-missing.mjs`.\n",
			);
			fs.writeFileSync(
				path.join(tmpRoot, ".agents", "FRONTEND_VIEWS_MAP.md"),
				"<!-- DOCS_DRIFT_METRICS: measured_at=2026-01-01 app_views=9 -->\nOnly `shift` and `apps/web/src/GhostView.tsx`.\n",
			);
			fs.writeFileSync(
				path.join(
					tmpRoot,
					".agents",
					"architecture",
					"v2-horizon",
					"07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md",
				),
				[
					"## H-72 · First",
					"## H-72 · Duplicate",
					"Broken link: [ghost](./NO_SUCH_DOC.md)",
				].join("\n"),
			);

			const report = scanDocsDrift(tmpRoot, { requiredHCards: ["H-72", "H-73"] });
			const kinds = new Set(report.issues.map((i) => i.kind));

			assert.ok(kinds.has("ddl_head_missing"), "must flag stale ddl_max=0340 vs live 0348");
			assert.ok(kinds.has("missing_script_ref"), "must flag missing check-nonexistent.mjs");
			assert.ok(kinds.has("missing_web_path"), "must flag missing apps/web/src/GhostView.tsx");
			assert.ok(kinds.has("missing_app_view"), "must flag missing AppView 'schedule'");
			assert.ok(kinds.has("app_view_metrics_mismatch"), "must flag mismatched app_views=9 vs live 2");
			assert.ok(kinds.has("duplicate_h_card"), "must flag duplicate H-72");
			assert.ok(kinds.has("missing_h_card"), "must flag missing H-73");
			assert.ok(kinds.has("broken_relative_link"), "must flag broken relative link ./NO_SUCH_DOC.md");
			assert.equal(
				report.issues.filter((i) => i.kind === "missing_script_ref").length,
				2,
				"must report missing scripts from both COMMANDS_AND_TESTS.md and API_ROUTES_CATALOG.md",
			);
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});
});
