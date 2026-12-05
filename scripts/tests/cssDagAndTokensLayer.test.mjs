#!/usr/bin/env node
/**
 * scripts/tests/cssDagAndTokensLayer.test.mjs
 *
 * Honest architectural & runtime-compilation test for Wave F2-A:
 * 6-Layer CSS DAG (`@layer tokens, base, legacy, components, utilities, overrides;`)
 * and unified Design Token SSOT (`apps/web/src/styles/layers/01-tokens.css`).
 *
 * Verifies:
 * 1. Real Vite CSS transform compiles `apps/web/src/styles/index.css` without error
 *    and preserves exact cascade layer order (`tokens < base < legacy < components < utilities < overrides`).
 * 2. `apps/web/src/main.tsx` consolidates all global styles into the single `import "./styles/index.css";`.
 * 3. Heavy radiology/planning/sanpin studio CSS files are excluded from global initial entry
 *    and imported inside their respective lazy TSX components.
 * 4. Unified `01-tokens.css` uses emerald-graphite dark tokens (zero `#1e293b`/`#0f172a`),
 *    unified `:root[data-theme="..."]` specificity, strict `--z-*` scale (20..200),
 *    and compliant `--primary` / `--primary-fg` + `--accent-text`.
 * 5. Legacy duplicate files (`tokens.css`, `dente/tokens.css`, `token-aliases.css`, `theme.css`,
 *    `public/dente-preview.css`) do not exist on disk.
 * 6. `02-base.css` preserves `.low-spec-mode` and `.print-paper-sheet`, with zero global `pointer: coarse`.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createServer } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");
const webRoot = path.join(repoRoot, "apps", "web");
const stylesRoot = path.join(webRoot, "src", "styles");

function collectCssImportsFromTsx(filePath) {
	const source = readFileSync(filePath, "utf8");
	const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const imports = [];
	const visit = (node) => {
		if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
			if (node.moduleSpecifier.text.endsWith(".css")) {
				imports.push(node.moduleSpecifier.text);
			}
		} else if (
			ts.isCallExpression(node) &&
			node.expression.kind === ts.SyntaxKind.ImportKeyword &&
			node.arguments.length > 0 &&
			ts.isStringLiteral(node.arguments[0])
		) {
			if (node.arguments[0].text.endsWith(".css")) {
				imports.push(node.arguments[0].text);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return imports;
}

async function compileCssEntryWithVite(entry = "/src/styles/index.css") {
	const server = await createServer({
		root: webRoot,
		configFile: path.join(webRoot, "vite.config.ts"),
		logLevel: "silent",
		server: { middlewareMode: true, hmr: false },
	});
	try {
		const rawModule = (await server.transformRequest(entry))?.code || "";
		const viteCssLiteral = /__vite__css\s*=\s*("(?:[^"\\]|\\.)*")/.exec(rawModule);
		if (viteCssLiteral?.[1]) {
			return JSON.parse(viteCssLiteral[1]);
		}
		return rawModule;
	} finally {
		await server.close();
	}
}

test("F2-A: main.tsx имеет ровно 1 CSS-импорт ./styles/index.css и AppShell.tsx чист", () => {
	const mainCssImports = collectCssImportsFromTsx(path.join(webRoot, "src", "main.tsx"));
	assert.deepEqual(mainCssImports, ["./styles/index.css"]);

	const appShellCssImports = collectCssImportsFromTsx(path.join(webRoot, "src", "AppShell.tsx"));
	assert.equal(appShellCssImports.includes("./theme.css"), false);
});

test("F2-A: ленивые студийные компоненты локально импортируют свои CSS", () => {
	const lazyChecks = [
		["src/components/radiology/CbctMprImplantStudioModal.tsx", "./tuner/cbctTunerStyles.css"],
		["src/components/sanpin/SterilizationBatchCycleModal.tsx", "./sanpin.css"],
		["src/components/imaging/ImagingMprPanel.tsx", "../../styles/modules/imaging-mpr.css"],
		["src/ctPlanningTools.tsx", "./styles/modules/ct-planning.css"],
		["src/components/settings/sources/SourcesDicomCapability.tsx", "../../../styles/modules/dicom-workstation.css"],
	];
	for (const [relTsx, expectedCss] of lazyChecks) {
		const imports = collectCssImportsFromTsx(path.join(webRoot, relTsx));
		assert.ok(
			imports.includes(expectedCss),
			`${relTsx} должен локально импортировать ${expectedCss}`,
		);
	}
});

test("F2-A: дублирующие файлы токенов и dente-preview.css физически удалены", () => {
	const removedFiles = [
		path.join(stylesRoot, "tokens.css"),
		path.join(stylesRoot, "modules", "dente", "tokens.css"),
		path.join(stylesRoot, "token-aliases.css"),
		path.join(webRoot, "src", "theme.css"),
		path.join(webRoot, "public", "dente-preview.css"),
	];
	for (const file of removedFiles) {
		assert.equal(existsSync(file), false, `Удалённый дубль всё ещё существует: ${file}`);
	}
});

test("F2-A: реальный Vite/Tailwind CSS конвейер компилирует 6-слойный index.css без студийного блоата и с чистыми токенами", async () => {
	const transformed = await compileCssEntryWithVite("/src/styles/index.css");
	const layerDeclMatch = /@layer\s+tokens\s*,\s*base\s*,\s*legacy\s*,\s*components\s*,\s*utilities\s*,\s*overrides\s*;/.exec(
		transformed,
	);
	assert.ok(layerDeclMatch, "Скомпилированный CSS не содержит объявления 6-слойного порядка @layer");
	assert.match(transformed, /--palette-teal-700/, "Скомпилированный CSS не содержит --palette-* примитивов");
	assert.match(transformed, /\.dente-ui-btn/, "Скомпилированный CSS не подключил uiPrimitives.css");
	assert.match(transformed, /\.dente-chart-tooltip-surface/, "Скомпилированный CSS не подключил chartsTokens.css");

	const forbiddenStudioTokens = [
		".cbct-tuner-shell",
		".hot-folder-intake",
		".mobile-radiology-root",
		".dicom-capabilities-card",
		".mpr-crosshair-overlay",
	];
	for (const marker of forbiddenStudioTokens) {
		assert.equal(transformed.includes(marker), false, `Начальный CSS бандл не должен содержать тяжёлый студийный селектор ${marker}`);
	}

	const darkMatch = /:root\[data-theme=(?:"|')?dark(?:"|')?\][^{]*\{([^}]*)\}/.exec(transformed);
	assert.ok(darkMatch, "Отсутствует блок :root[data-theme=dark] в скомпилированном CSS");
	const darkBlock = darkMatch[1] ?? "";
	assert.equal(/#1e293b|#0f172a/i.test(darkBlock), false, "Запрещены синие карточки #1e293b/#0f172a в Dark Mode");
	assert.match(darkBlock, /--paper:\s*#111918/);
	assert.match(darkBlock, /--primary:\s*#0f766e/);
	assert.match(darkBlock, /--primary-fg:\s*#ffffff/);
	assert.match(darkBlock, /--accent-text:\s*#2dd4bf/);

	for (const zToken of ["--z-sticky: 20", "--z-topbar: 30", "--z-popover: 40", "--z-sheet: 50", "--z-studio: 100", "--z-toast: 200"]) {
		assert.match(transformed, new RegExp(zToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/: /, ":\\s*")), `Отсутствует z-index токен: ${zToken}`);
	}

	// F10-A Motion Kit, 4 surface levels & 232px/60px Icon Rail checks
	for (const motionToken of ["--ease-ios-sheet", "--ease-snappy", "--ease-out-expo", "--surface-l0", "--surface-l1", "--surface-l2", "--surface-l3", "--surface-specular"]) {
		assert.ok(transformed.includes(motionToken), `Отсутствует F10-A токен ${motionToken}`);
	}
	assert.match(transformed, /--surface-l0:\s*#f7f9f8/i, "Light surface L0 должен быть #f7f9f8");
	assert.match(darkBlock, /--surface-l0:\s*#0a0f0e/i, "Dark surface L0 должен быть #0a0f0e");
	assert.match(transformed, /\.dente-segmented-pill/, "В скомпилированный CSS должен быть включён .dente-segmented-pill из 02-motion.css");
	assert.match(transformed, /\.dente-accordion-content/, "В скомпилированный CSS должен быть включён .dente-accordion-content из 02-motion.css");
	assert.match(transformed, /--sidebar-width:\s*232px/, "Сайдбар должен быть 232px");
	assert.match(transformed, /--sidebar-width:\s*60px/, "Свёрнутый сайдбар должен быть 60px Icon Rail");
	const brandMarkSvgMatch = /\.brand-mark\s+svg\s*\{([^}]*)\}/.exec(transformed);
	assert.ok(brandMarkSvgMatch, "Отсутствует правило .brand-mark svg");
	assert.equal(/linear-gradient/i.test(brandMarkSvgMatch[1] ?? ""), false, ".brand-mark svg не должен содержать linear-gradient");

	const baseLayerCss = await compileCssEntryWithVite("/src/styles/layers/02-base.css");
	assert.match(baseLayerCss, /\.low-spec-mode/, "В 02-base.css должен присутствовать .low-spec-mode");
	assert.match(baseLayerCss, /\.print-paper-sheet/, "В 02-base.css должен присутствовать .print-paper-sheet");
	const baseNoComments = baseLayerCss.replace(/\/\*[\s\S]*?\*\//g, "");
	assert.equal(/@media\s*\([^)]*pointer\s*:\s*coarse/i.test(baseNoComments), false, "Глобальный @media (pointer: coarse) запрещён в 02-base.css");
});
