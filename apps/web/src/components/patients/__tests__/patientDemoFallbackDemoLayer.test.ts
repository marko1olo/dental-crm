/**
 * patientDemoFallbackDemoLayer.test.ts
 *
 * 6Г-сторож (R7 п.8-9):
 * 1) fallback-пациент модалки собирается в демо-слое
 *    (utils/demo/demoPatientModalFallback.ts), а не в прод-хуке;
 * 2) хардкод-пациенты не живут в прод-модуле patientCatalogData.ts;
 * 3) прод-файлы контуров не читают NODE_ENV (сентинл против реинтродукции).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { kopecksToRubles } from "@dental/shared";
import { resolveDemoModalPatientFallback } from "../../../utils/demo/demoPatientModalFallback.js";
import { DEMO_SHOWCASE_MODAL_PATIENT } from "../patientCardModalModules/patientCardModalTypes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const readSource = (rel: string): string => readFileSync(path.join(here, rel), "utf8");

describe("patient card demo fallback lives in the demo layer (6Г)", () => {
	it("resolveDemoModalPatientFallback возвращает демо-пациента каталога по id", () => {
		const fallback = resolveDemoModalPatientFallback("pat-001");
		assert.equal(fallback.id, "pat-001");
		assert.equal(fallback.fullName, "Иванова Елена Николаевна");
		assert.equal(fallback.balanceKopecks, 1540000);
		assert.equal(fallback.patientBalanceRub, kopecksToRubles(1540000));
		assert.equal(fallback.doctorClinicalNotes, "Плановое ортопедическое протезирование");
	});

	it("без совпадения по id возвращается канонический showcase-пациент модалки", () => {
		const fallback = resolveDemoModalPatientFallback("unknown-id");
		assert.deepEqual(fallback, DEMO_SHOWCASE_MODAL_PATIENT);
	});

	it("прод-модуль patientCatalogData не содержит хардкод-пациентов", () => {
		const source = readSource("../patientCatalogData.ts");
		assert.ok(!source.includes('id: "pat-'), "демо-пациенты должны жить в utils/demo/demoPatientCatalog.ts");
	});

	it("сентинл 6Г: прод-файлы обоих контуров не читают NODE_ENV", () => {
		const guardedFiles = [
			"../../booking/engine/bookingSubmissionEngine.ts",
			"../patientCardModalModules/usePatientCardModalState.ts",
		];
		for (const rel of guardedFiles) {
			const source = readSource(rel);
			assert.ok(
				!source.includes("NODE_ENV"),
				`${rel}: NODE_ENV-сниффинг запрещён — демо-режим только через явный флаг isDemoShowcaseMode()`,
			);
		}
	});
});
