import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	MAX_INITIAL_ENTRY_GZIP_BYTES,
	evaluateBundleBudget,
	extractStaticJsImports,
	findForbiddenEntryDependencies,
	parseEntryAssetsFromHtml,
} from "../check-bundle-budget.mjs";
import { SOAK_THRESHOLDS, evaluateSoakThresholds } from "../soak-shift-memory.mjs";

const tempDirs = [];

function createTempDist(files) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-bundle-budget-"));
	tempDirs.push(dir);
	for (const [rel, content] of Object.entries(files)) {
		const full = path.join(dir, rel);
		fs.mkdirSync(path.dirname(full), { recursive: true });
		fs.writeFileSync(full, content);
	}
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}
});

describe("check-bundle-budget & soak-shift-memory helpers", () => {
	it("parses script, modulepreload, and stylesheet tags from index.html", () => {
		const parsed = parseEntryAssetsFromHtml(`
			<html><head>
				<script type="module" crossorigin src="/assets/index-abc.js"></script>
				<link rel="modulepreload" crossorigin href="/assets/vendor-react-123.js">
				<link rel="stylesheet" crossorigin href="/assets/index-css.css">
			</head></html>
		`);
		assert.deepEqual(parsed.scripts, ["assets/index-abc.js"]);
		assert.deepEqual(parsed.modulePreloads, ["assets/vendor-react-123.js"]);
		assert.deepEqual(parsed.stylesheets, ["assets/index-css.css"]);
	});

	it("extracts static relative JS imports while ignoring dynamic import()", () => {
		const deps = extractStaticJsImports(
			`import{a as b}from"./vendor-react-1.js";import"./vendor-icons-2.js";const m=()=>import("./chunk-imaging-3d.js");`,
			"assets/index-abc.js",
		);
		assert.deepEqual(deps, ["assets/vendor-react-1.js", "assets/vendor-icons-2.js"]);
	});

	it("rejects forbidden heavy libraries in initial entry closure", () => {
		assert.ok(
			findForbiddenEntryDependencies("assets/vendor-chart.js", "export const X = ResponsiveContainer;").includes(
				"recharts",
			),
		);
		assert.ok(
			findForbiddenEntryDependencies("assets/chunk-imaging-3d-x.js", "").includes("@cornerstonejs"),
		);
		assert.ok(
			findForbiddenEntryDependencies("assets/doc.js", "const doc = new jsPDF();").includes("jspdf"),
		);
		assert.ok(
			findForbiddenEntryDependencies("assets/pdf.js", "pdfjsWorker.setup();").includes("pdfjs"),
		);
		assert.ok(
			findForbiddenEntryDependencies("assets/three-view.js", "new THREE.WebGLRenderer();").includes("three"),
		);
	});

	it("fails when initial entry closure exceeds 250 KB gzip or pulls forbidden chunk", () => {
		// Incompressible random-like hex/base64 buffer exceeds 250 KB gzip
		const randomPayload = Array.from({ length: 12000 }, (_, i) => ((i * 2654435761) >>> 0).toString(36)).join("|");
		const bigJs = `export const data = "${randomPayload.repeat(6)}";`;
		const overBudgetDir = createTempDist({
			"index.html": `<script type="module" src="/assets/index-1.js"></script>`,
			"assets/index-1.js": `import "./heavy-1.js"; console.log("boot");`,
			"assets/heavy-1.js": bigJs,
		});
		const overReport = evaluateBundleBudget(overBudgetDir, 1024);
		assert.equal(overReport.ok, false);
		assert.equal(overReport.budgetExceeded, true);

		const cleanDir = createTempDist({
			"index.html": `<script type="module" src="/assets/index-1.js"></script><link rel="modulepreload" href="/assets/vendor-1.js">`,
			"assets/index-1.js": `import { x } from "./vendor-1.js"; console.log(x);`,
			"assets/vendor-1.js": `export const x = "ok";`,
		});
		const cleanReport = evaluateBundleBudget(cleanDir, MAX_INITIAL_ENTRY_GZIP_BYTES);
		assert.equal(cleanReport.ok, true);
		assert.equal(cleanReport.forbiddenFindings.length, 0);
		assert.equal(cleanReport.jsAssets.length, 2);
	});

	it("evaluates 12-hour soak thresholds accurately", () => {
		const pass = evaluateSoakThresholds(
			{
				heapGrowthMb: 12.4,
				detachedDomCount: 40,
				objectUrlLeaks: 0,
				pageErrors: [],
			},
			SOAK_THRESHOLDS,
		);
		assert.equal(pass.ok, true);

		const fail = evaluateSoakThresholds(
			{
				heapGrowthMb: 38.2,
				detachedDomCount: 310,
				objectUrlLeaks: 2,
				pageErrors: ["boom"],
			},
			SOAK_THRESHOLDS,
		);
		assert.equal(fail.ok, false);
		assert.equal(fail.violations.length, 4);
	});
});
