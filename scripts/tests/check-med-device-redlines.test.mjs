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

	it("6. Guard-Hardener V8: scans packages/shared/src/ai, flags dosages/withdrawn drugs via ratchet, and spares STT dictionaries & prohibition lists", () => {
		const root = makeTempDir();
		fs.mkdirSync(path.join(root, "packages/shared/src/ai"), { recursive: true });
		fs.mkdirSync(path.join(root, "apps/web/src/components/visit"), { recursive: true });

		// Positive: redline violation inside packages/shared/src/ai must fail hard
		fs.writeFileSync(
			path.join(root, "packages/shared/src/ai/badRedline.ts"),
			'export const prompt = "Сформируй клиническое заключение ИИ";\n',
			"utf8",
		);
		// Positive: concrete dosage & withdrawn drug inside template/preset must appear in ratchetWarnings
		fs.writeFileSync(
			path.join(root, "apps/web/src/components/visit/badDose.ts"),
			[
				'export const a = "При боли — Нимесил 100 мг или Нурофен 400 мг";',
				'export const b = "Нанести Солкосерил пасту";',
			].join("\n"),
			"utf8",
		);
		// Negative: withdrawn-drug guard & STT dictionary must NOT trigger false ratchet warnings
		fs.writeFileSync(
			path.join(root, "packages/shared/src/ai/dentalStylesAndPhonetics.ts"),
			[
				"export const WITHDRAWN_DRUGS_AND_PRACTICES = {",
				'\tсолкосерил: { drugName: "Отозванный", status: "withdrawn_from_market", reasonRu: "отозван" },',
				"};",
				"export function checkWithdrawnOrToxicPractice() { return null; }",
			].join("\n"),
			"utf8",
		);
		fs.writeFileSync(
			path.join(root, "packages/shared/src/ai/dentalSpeechPostProcessor.ts"),
			'export const DENTAL_SPEECH_CORRECTION_RULES = [{ canonical: "Солкосерил" }];\n',
			"utf8",
		);

		const res = auditMedDeviceRedlines({ rootDir: root });
		assert.equal(res.ok, false, "Must catch redline violation inside packages/shared/src/ai");
		assert.equal(res.violations.some((v) => v.path.endsWith("badRedline.ts")), true);
		assert.equal(res.ratchetCounts["ratchet-concrete-drug-dosage"], 1, "Must catch concrete dosage in badDose.ts");
		assert.equal(res.ratchetCounts["ratchet-withdrawn-drug-or-practice"], 1, "Must catch withdrawn drug ONLY in badDose.ts (0 FP in guard/STT)");
		assert.equal(
			res.ratchetWarnings.some((w) => w.path.endsWith("dentalStylesAndPhonetics.ts") || w.path.endsWith("dentalSpeechPostProcessor.ts")),
			false,
			"Must NOT false-positive on WITHDRAWN_DRUGS_AND_PRACTICES or STT dictionary",
		);
	});

	it("7. Guard-Hardener V9: prescription catalogs are exempt from dosage ratchet only (NOT withdrawn drugs), repo outside them is 0/0", () => {
		const root = makeTempDir();
		fs.mkdirSync(path.join(root, "apps/web/src/components/prescriptions"), { recursive: true });
		fs.mkdirSync(path.join(root, "packages/shared/src/documents/prescriptions"), { recursive: true });
		fs.mkdirSync(path.join(root, "apps/web/src/components/visit"), { recursive: true });

		fs.writeFileSync(
			path.join(root, "apps/web/src/components/prescriptions/prescriptionCatalogData.ts"),
			'export const d = "Нимесил 100 мг";\nexport const bad = "Солкосерил";\n',
			"utf8",
		);
		fs.writeFileSync(
			path.join(root, "packages/shared/src/documents/prescriptions/prescriptionBundles.ts"),
			'export const b = "Ибупрофен 400 мг";\n',
			"utf8",
		);
		fs.writeFileSync(
			path.join(root, "apps/web/src/components/visit/leakedDose.ts"),
			'export const leaked = "Адреналин 0,5";\n',
			"utf8",
		);

		const res = auditMedDeviceRedlines({ rootDir: root });
		assert.equal(res.ratchetCounts["ratchet-concrete-drug-dosage"], 1, "Dosage outside the 2 Form 107-1/у catalogs MUST be caught");
		assert.equal(res.ratchetCounts["ratchet-withdrawn-drug-or-practice"], 1, "Withdrawn drug inside prescriptionCatalogData.ts MUST STILL be caught");
		assert.equal(res.ratchetRegressions.length, 2, "Both ceilings are 0/0 in V9");
	});
});
