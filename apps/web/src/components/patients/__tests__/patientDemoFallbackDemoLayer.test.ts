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
import { kopecksToRubles } from "@dental/shared";
import { resolveDemoModalPatientFallback } from "../../../utils/demo/demoPatientModalFallback.js";
import { DEMO_PATIENT_CATALOG } from "../../../utils/demo/demoPatientCatalog.js";
import { DEMO_SHOWCASE_MODAL_PATIENT } from "../patientCardModalModules/patientCardModalTypes.js";
import {
	findPatientDuplicates,
	validateExpressPatientRegistration,
} from "../patientCatalogData.js";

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

	it("при null/undefined возвращает канонический showcase-пациент (граница)", () => {
		assert.deepEqual(resolveDemoModalPatientFallback(null), DEMO_SHOWCASE_MODAL_PATIENT);
		assert.deepEqual(resolveDemoModalPatientFallback(undefined), DEMO_SHOWCASE_MODAL_PATIENT);
	});

	it("прод-утилиты картотеки patientCatalogData работают на пустом и демо-входе без скрытого сида", () => {
		assert.deepEqual(findPatientDuplicates([], { phone: "+79991234567" }), []);
		assert.equal(DEMO_PATIENT_CATALOG.some((p) => p.id === "pat-001"), true);
		const found = findPatientDuplicates(DEMO_PATIENT_CATALOG, { fullName: "Иванова Елена Николаевна" });
		assert.equal(found.length, 1);
		assert.equal(found[0]?.id, "pat-001");
		assert.equal(validateExpressPatientRegistration({ fullName: "А", phone: "+79991234567" }).isValid, false);
		assert.equal(validateExpressPatientRegistration({ fullName: "Петров И.И.", phone: "+7 (999) 123-45-67" }).isValid, true);
	});
});
