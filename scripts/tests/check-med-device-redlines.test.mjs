import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { auditMedDeviceRedlines } from "../check-med-device-redlines.mjs";

const tempDirs = [];

function makeTempDir() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-med-redlines-"));
	tempDirs.push(dir);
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

describe("MINE-10: check-med-device-redlines gate", () => {
	it("1. Passes cleanly on live repository (imaging + radiology + website)", () => {
		const res = auditMedDeviceRedlines({ rootDir: process.cwd() });
		assert.equal(
			res.ok,
			true,
			`Expected 0 redline violations on live repo, got: ${JSON.stringify(res.violations)}`,
		);
		assert.ok(res.scannedFiles > 0, "Expected non-zero scanned files");
	});

	it("2. Fails closed on every prohibited SaMD/СППВР redline term across imaging, radiology, and website", () => {
		const root = makeTempDir();
		fs.mkdirSync(path.join(root, "apps/api/src/routes/imaging"), { recursive: true });
		fs.mkdirSync(path.join(root, "apps/web/src/components/radiology"), { recursive: true });
		fs.mkdirSync(path.join(root, "apps/website/src/pages"), { recursive: true });

		fs.writeFileSync(
			path.join(root, "apps/api/src/routes/imaging/bad.ts"),
			'export const title = "Клиническое заключение ИИ";\nexport const f = { diagnosisOrFinding: "caries" };\n',
			"utf8",
		);
		fs.writeFileSync(
			path.join(root, "apps/web/src/components/radiology/bad.ts"),
			'export const sinusLiftRecommendation = "требует синус-лифтинга";\n',
			"utf8",
		);
		fs.writeFileSync(
			path.join(root, "apps/website/src/pages/index.astro"),
			"<h1>ИИ-диагностика КЛКТ за 5 секунд</h1>\n",
			"utf8",
		);

		const res = auditMedDeviceRedlines({ rootDir: root });
		assert.equal(res.ok, false);
		const ruleIds = new Set(res.violations.map((v) => v.ruleId));
		assert.ok(ruleIds.has("redline-ai-clinical-conclusion"));
		assert.ok(ruleIds.has("redline-diagnosis-or-finding-imaging"));
		assert.ok(ruleIds.has("redline-sinus-lift-recommendation"));
		assert.ok(ruleIds.has("redline-requires-sinus-lift"));
		assert.ok(ruleIds.has("redline-ai-diagnostics-marketing"));
	});

	it("3. Allows safe non-diagnostic visualRegionNote wording", () => {
		const root = makeTempDir();
		fs.mkdirSync(path.join(root, "apps/api/src/routes/imaging"), { recursive: true });
		fs.writeFileSync(
			path.join(root, "apps/api/src/routes/imaging/clean.ts"),
			'export const update = { code: "36", state: "watch", visualRegionNote: "Область внимания для очной проверки врачом" };\n',
			"utf8",
		);
		const res = auditMedDeviceRedlines({ rootDir: root });
		assert.equal(res.ok, true);
		assert.equal(res.violations.length, 0);
	});

	it("4. Scans copilot/telegram/portal roots and catches space/noun variants of AI diagnosis claims", () => {
		const root = makeTempDir();
		fs.mkdirSync(path.join(root, "apps/web/src/components/copilot"), { recursive: true });
		fs.mkdirSync(path.join(root, "apps/api/src/services/telegram"), { recursive: true });
		fs.writeFileSync(
			path.join(root, "apps/web/src/components/copilot/BadBanner.tsx"),
			'export const msg = "Мгновенная ИИ диагностика по снимку";\n',
			"utf8",
		);
		fs.writeFileSync(
			path.join(root, "apps/api/src/services/telegram/badReply.ts"),
			'export const reply = "Готов диагноз от ИИ: пульпит";\n',
			"utf8",
		);
		const res = auditMedDeviceRedlines({ rootDir: root });
		assert.equal(res.ok, false);
		assert.equal(res.violations.length, 2, `Expected 2 violations, got: ${JSON.stringify(res.violations)}`);
	});

	it("5. Covers print/documents/prescriptions roots and blocks multiline & string-concatenation bypasses", () => {
		const root = makeTempDir();
		fs.mkdirSync(path.join(root, "apps/web/src/components/prescriptions"), { recursive: true });
		fs.mkdirSync(path.join(root, "apps/web/src/components/print"), { recursive: true });

		fs.writeFileSync(
			path.join(root, "apps/web/src/components/prescriptions/badBypass.tsx"),
			[
				'export const a = "ИИ-" + "диагностика";',
				'export const b = `Клиническое',
				'\tзаключение ИИ`;',
			].join("\n"),
			"utf8",
		);
		fs.writeFileSync(
			path.join(root, "apps/web/src/components/print/cleanPrint.tsx"),
			'export const title = "Наблюдение по снимку — требует очной оценки врача";\n',
			"utf8",
		);

		const res = auditMedDeviceRedlines({ rootDir: root });
		assert.equal(res.ok, false);
		const ids = new Set(res.violations.map((v) => v.ruleId));
		assert.ok(ids.has("redline-ai-diagnostics-marketing"), "Must catch string-concat bypass");
		assert.ok(ids.has("redline-ai-clinical-conclusion"), "Must catch multiline bypass");
		assert.equal(
			res.violations.filter((v) => v.path.endsWith("cleanPrint.tsx")).length,
			0,
			"Clean print template must produce 0 violations",
		);
	});
});
