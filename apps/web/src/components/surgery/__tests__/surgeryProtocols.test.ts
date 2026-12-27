/**
 * surgeryProtocols.test.ts — Интеграционные тесты контура хирургии и автономии врача (Мандаты 8e, 8n, 8x).
 * Автономия хирурга, целочисленный торк 35 Н·см, SOAP дневник без номеров приказов, гарантийные обязательства.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildSurgicalDiaryEntry,
	DENTAL_IMPLANTATION_NORM_TEXT,
	evaluateWarehouseOverdraft,
} from "../surgeryCatalogData";
import {
	createDefaultPassportRecord,
	FAST_IMPLANT_SYSTEM_PRESETS,
} from "../../implants/implantQuickPresets";
import { setRuntimeDemoMode } from "../../../lib/demoMode";

describe("Surgeon Autonomy & Clinical Operation Protocols (Mandates 8e, 8n, 8x)", () => {
	it("1. Surgeon autonomy: operations and saves are NEVER blocked by warehouse or minor fields", () => {
		const materials = [
			{ name: "Имплантат титановый", isWarehouseCritical: true },
			{ name: "Шовный материал", isWarehouseCritical: false },
		];
		const delayedStatus = evaluateWarehouseOverdraft(materials, true);
		assert.equal(delayedStatus.canProceed, true, "Surgeon MUST never be blocked (disabled: 0)");
		assert.equal(delayedStatus.hasOverdraft, true);
		assert.ok(delayedStatus.detailsRu.includes("операция не заблокирована"));
	});

	it("2. 1-click implant passport generation with integer torque parameters (35 N·cm)", () => {
		setRuntimeDemoMode(false);
		try {
			const prodPassport = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				patientName: "Сидоров А. В.",
				patientId: "PAT-001",
				doctorName: "Др. Громов",
			});
			assert.equal(prodPassport.toothFdi, 46);
			assert.equal(prodPassport.brand, "Osstem");
			assert.equal(prodPassport.torqueNcm, 35, "Default torque must be integer 35 N·cm");
			assert.equal(Number.isInteger(prodPassport.torqueNcm), true, "Torque must be an integer");
			assert.equal(prodPassport.capType, "fdm");
			assert.equal(prodPassport.lotNumber, "", "Production mode must NOT fabricate lotNumber");
			assert.equal(prodPassport.serialNumber, "", "Production mode must NOT fabricate serialNumber");
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const demoPassport = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				patientName: "Сидоров А. В.",
				patientId: "PAT-001",
				doctorName: "Др. Громов",
			});
			assert.ok((demoPassport.lotNumber?.length ?? 0) > 0, "Demo mode must populate lotNumber");
			assert.ok((demoPassport.serialNumber?.length ?? 0) > 0, "Demo mode must populate serialNumber");
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("3. Clean clinical language of surgical protocols: SOAP diary without Soviet order numbers", () => {
		const diary = buildSurgicalDiaryEntry({
			patientName: "Смирнов А. В.",
			patientId: "PAT-2026-99",
			doctorName: "Др. Харитонов",
			toothFdi: 46,
			protocolText: DENTAL_IMPLANTATION_NORM_TEXT,
			recommendations: "Холод 15 минут, Нимесил при болях.",
			implantDetails: {
				brand: "Osstem TS III",
				diameterMm: 4.0,
				lengthMm: 10.0,
				torqueNcm: 35,
				lot: "LOT-88124",
			},
		});

		assert.ok(diary.includes("ХОД ОПЕРАЦИИ:"));
		assert.ok(diary.includes("Зуб FDI #46"));
		assert.ok(diary.includes("35 Н·см"));
		assert.ok(diary.includes("Холод 15 минут"));

		// Strict absence of Soviet order numbers in user-facing medical diary
		assert.equal(diary.includes("043/у"), false, "Must NOT contain Soviet Form 043/u order number");
		assert.equal(diary.includes("804н"), false, "Must NOT contain 804n order number in diary text");
	});

	it("4. Correct preservation of clinic warranty obligations in implant passport", () => {
		setRuntimeDemoMode(false);
		try {
			const prodPassport = createDefaultPassportRecord({
				toothFdi: 36,
				brand: "Straumann",
				patientName: "Алексеев Д. М.",
			});

			assert.ok(prodPassport.osteointegrationExpectedDate, "дата остеоинтеграции должна быть заполнена");
			assert.equal(prodPassport.expirationDate, "", "в prod-режиме срок годности без складской партии должен быть пустым");
			assert.equal(prodPassport.lotNumber, "", "в prod-режиме lotNumber без складской партии должен быть пустым");
			assert.equal(prodPassport.catalogArticle, "", "в prod-режиме catalogArticle без складской партии должен быть пустым");
			assert.ok(prodPassport.passportId?.startsWith("IMP-PASSPORT-36-"));
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const demoPassport = createDefaultPassportRecord({
				toothFdi: 36,
				brand: "Straumann",
				patientName: "Алексеев Д. М.",
			});

			assert.ok(demoPassport.osteointegrationExpectedDate, "дата остеоинтеграции должна быть заполнена в демо-режиме");
			assert.ok(demoPassport.expirationDate, "в демо-режиме срок действия паспорта должен быть заполнен");
			assert.ok((demoPassport.lotNumber?.length ?? 0) > 0, "в демо-режиме lotNumber должен быть заполнен");
		} finally {
			setRuntimeDemoMode(null);
		}

		// Fast implant presets must all define canonical 35 N·cm torque
		for (const preset of FAST_IMPLANT_SYSTEM_PRESETS) {
			assert.equal(preset.defaultTorqueNcm, 35);
			assert.ok(preset.brand.length > 0);
		}
	});
});
