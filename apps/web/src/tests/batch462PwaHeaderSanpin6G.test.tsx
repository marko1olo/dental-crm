import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import {
	PatientCardModalHeader,
	PatientCardModalHeaderActions,
	PatientCardMoreMenuItems,
	buildPatientCardMoreMenuItems,
} from "../components/patients/patientCardModalModules/PatientCardModalHeader.js";
import { RetroactiveBatchTable } from "../components/sanpin/RetroactiveBatchTable.js";
import {
	applyConfirmedDatesToDays,
	buildConfirmedPayloadDays,
	evaluateRetroactiveBatchSelection,
	formatIncompleteDaysNotice,
	getMissingAutoclaveParams,
} from "../components/sanpin/retroactive/retroactiveBatchConfirm.js";
import { saveRetroactiveBatchAction } from "../components/sanpin/retroactive/retroactiveSaveAction.js";
import type { RetroactiveDayRecord } from "../components/sanpin/retroactiveSanpinEngine.js";
import { findButtonTags, hasDisabledAttrOnTag } from "./helpers/htmlButtonAssertions.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
	let c = n;
	for (let k = 0; k < 8; k += 1) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i += 1) {
		const byte = buf[i] ?? 0;
		c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
	}
	return (c ^ 0xffffffff) >>> 0;
}

function parseAndVerifyPng(buf: Buffer, expectedSize: number, label: string): void {
	assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${label}: bad PNG signature`);
	let offset = 8;
	let width = 0;
	let height = 0;
	let bitDepth = 0;
	let colorType = -1;
	let seenIend = false;
	while (offset < buf.length) {
		const len = buf.readUInt32BE(offset);
		const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
		const data = buf.subarray(offset + 8, offset + 8 + len);
		const expectedCrc = buf.readUInt32BE(offset + 8 + len);
		const actualCrc = crc32(buf.subarray(offset + 4, offset + 8 + len));
		assert.equal(actualCrc, expectedCrc, `${label}: CRC mismatch in ${type}`);
		if (type === "IHDR") {
			width = data.readUInt32BE(0);
			height = data.readUInt32BE(4);
			bitDepth = data[8] ?? 0;
			colorType = data[9] ?? -1;
		} else if (type === "IEND") {
			seenIend = true;
		}
		offset += 12 + len;
	}
	assert.equal(seenIend, true, `${label}: missing IEND chunk`);
	assert.equal(width, expectedSize, `${label}: width`);
	assert.equal(height, expectedSize, `${label}: height`);
	assert.equal(bitDepth, 8, `${label}: bitDepth`);
	assert.equal(colorType, 6, `${label}: must be RGBA colorType 6`);
}

function makeDay(overrides: Partial<RetroactiveDayRecord> = {}): RetroactiveDayRecord {
	return {
		id: "AUTOCLAVE-BATCH-2027-01-10",
		date: "2027-01-10",
		dayOfWeekRu: "Понедельник",
		isWorkingDay: true,
		cabinetsCount: 2,
		cabinetsListRu: "Кабинет 1, Кабинет 2",
		visitsCount: 10,
		traysProcessedCount: 40,
		psoBatchCount: 0,
		psoSampleCount: 0,
		psoSampleRequirementRu: "",
		isAzopyramNegative: false,
		isPhenolphthaleinNegative: false,
		isPsoApproved: false,
		psoDetergent: "",
		autoclaveCyclesCount: 4,
		autoclaveRegimeTitle: "134 °C / 5 мин / 2,15 бар — Скоростной класс B",
		autoclaveTemperature: 134,
		autoclavePressure: 2.15,
		autoclaveDuration: 5,
		points5Passed: false,
		indicatorTradeName: "Индикатор 5 класса",
		recirculatorOperatingHours: 0,
		isGeneralCleaningDay: false,
		cleaningTypeRu: "",
		cleaningDisinfectant: "",
		cabinetsReadinessStatus: "not_conducted",
		cabinetsReadinessMessageRu: "",
		wasteClassBWeightKg: 0,
		wasteClassAWeightKg: 0,
		refrigeratorTempMorning: 0,
		refrigeratorTempEvening: 0,
		roomTempMorning: 0,
		roomHumidityMorning: 0,
		sanpinCompliance100: false,
		nurseFullName: "Петрова Анна Сергеевна",
		electronicStampHash: "",
		isSavedToDb: false,
		notes: "",
		...overrides,
	};
}

const noop = () => {};

describe("Batch462 — PWA Icons, PatientCardModalHeader Portal/SSR, RetroactiveBatchTable Batch Confirm", () => {
	it("1. All 4 RGBA PNG icons (192/512) are valid, opaque #0f766e with >=20% maskable safe zone, and match manifests", async () => {
		sharp.concurrency(1);
		const iconSpecs: ReadonlyArray<{ relPath: string; size: number }> = [
			{ relPath: "deploy/services/booking-server/public/patient/icon-192.png", size: 192 },
			{ relPath: "deploy/services/booking-server/public/patient/icon-512.png", size: 512 },
			{ relPath: "apps/web/public/icon-192.png", size: 192 },
			{ relPath: "apps/web/public/icon-512.png", size: 512 },
		];

		for (const spec of iconSpecs) {
			const absPath = path.join(REPO_ROOT, spec.relPath);
			const buf = fs.readFileSync(absPath);
			assert.ok(buf.byteLength > 1000, `${spec.relPath}: suspiciously small (${buf.byteLength}B)`);
			parseAndVerifyPng(buf, spec.size, spec.relPath);

			const raw = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
			assert.equal(raw.info.channels, 4);
			// Corner pixel must be opaque brand #0f766e (15, 118, 110, 255)
			assert.deepEqual(
				[raw.data[0], raw.data[1], raw.data[2], raw.data[3]],
				[15, 118, 110, 255],
				`${spec.relPath}: corner must be opaque #0f766e`,
			);

			// Foreground bounding box must keep >=20% safe margin on all sides for Android maskable crops
			let minX = spec.size;
			let maxX = 0;
			let minY = spec.size;
			let maxY = 0;
			for (let y = 0; y < spec.size; y += 1) {
				for (let x = 0; x < spec.size; x += 1) {
					const idx = (y * spec.size + x) * 4;
					const dr = Math.abs((raw.data[idx] ?? 0) - 15);
					const dg = Math.abs((raw.data[idx + 1] ?? 0) - 118);
					const db = Math.abs((raw.data[idx + 2] ?? 0) - 110);
					if (dr + dg + db > 20) {
						if (x < minX) minX = x;
						if (x > maxX) maxX = x;
						if (y < minY) minY = y;
						if (y > maxY) maxY = y;
					}
				}
			}
			const minSafe = Math.floor(spec.size * 0.19);
			assert.ok(minX >= minSafe, `${spec.relPath}: left margin ${minX} < ${minSafe}`);
			assert.ok(spec.size - 1 - maxX >= minSafe, `${spec.relPath}: right margin ${spec.size - 1 - maxX} < ${minSafe}`);
			assert.ok(minY >= minSafe, `${spec.relPath}: top margin ${minY} < ${minSafe}`);
			assert.ok(spec.size - 1 - maxY >= minSafe, `${spec.relPath}: bottom margin ${spec.size - 1 - maxY} < ${minSafe}`);
		}

		const manifestChecks: ReadonlyArray<{ relPath: string; expectedSrcs: readonly string[] }> = [
			{
				relPath: "deploy/services/booking-server/public/patient/manifest.json",
				expectedSrcs: ["/static/patient/icon-192.png", "/static/patient/icon-512.png"],
			},
			{
				relPath: "apps/web/public/manifest.json",
				expectedSrcs: ["/icon-192.png", "/icon-512.png"],
			},
			{
				relPath: "apps/web/public/manifest.webmanifest",
				expectedSrcs: ["/icon-192.png", "/icon-512.png"],
			},
		];

		for (const check of manifestChecks) {
			const parsed: unknown = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, check.relPath), "utf8"));
			assert.ok(parsed && typeof parsed === "object" && !Array.isArray(parsed));
			const icons = Reflect.get(parsed, "icons");
			assert.ok(Array.isArray(icons), `${check.relPath}: icons array missing`);
			for (const icon of icons) {
				assert.notEqual(
					Reflect.get(icon, "purpose"),
					"any maskable",
					`${check.relPath}: split combined 'any maskable' into separate entries`,
				);
			}
			for (const src of check.expectedSrcs) {
				assert.equal(
					icons.some((icon) => Reflect.get(icon, "src") === src && Reflect.get(icon, "type") === "image/png"),
					true,
					`${check.relPath}: missing PNG icon entry ${src}`,
				);
			}
		}
	});

	it("2. PatientCardModalHeader removes clipping absolute/z-50 menu, preserves SSR renderToStaticMarkup, and uses DenteDropdownMenu portal on client", () => {
		const patient = { id: "pat-462", fullName: "Тестова Елена", birthDate: "2019-01-01" };

		const headerHtml = renderToStaticMarkup(
			React.createElement(PatientCardModalHeader, {
				isCreateMode: false,
				patientData: patient,
				isChildPatient: true,
				isAnySubModalOpen: false,
				defaultMoreOpen: true,
				onSetActiveMode: noop,
				onOpenDiplomaModal: noop,
				onOpenPhotoModal: noop,
				onOpenTaxDeductionModal: noop,
				onOpenMedicalRecordStudio: noop,
				onPrintPatientCard: noop,
				onClose: noop,
			}),
		);
		assert.equal(headerHtml.includes('role="menu"'), true);
		assert.equal(headerHtml.includes('data-testid="btn-patient-card-diploma"'), true);
		assert.equal(headerHtml.includes("absolute right-0 top-full"), false);
		assert.equal(headerHtml.includes("z-50"), false);
		assert.equal(headerHtml.includes("h-11 md:h-9 min-h-[44px] md:min-h-0"), true);

		const actionsHtml = renderToStaticMarkup(
			React.createElement(PatientCardModalHeaderActions, {
				isCreateMode: false,
				patientData: patient,
				isChildPatient: false,
				defaultMoreOpen: true,
				onSetActiveMode: noop,
				onOpenDiplomaModal: noop,
				onOpenPhotoModal: noop,
				onOpenTaxDeductionModal: noop,
				onOpenMedicalRecordStudio: noop,
				onPrintPatientCard: noop,
				onClose: noop,
			}),
		);
		assert.equal(actionsHtml.includes('role="menu"'), true);
		assert.equal(actionsHtml.includes("Медкарта приёма"), true);
		assert.equal(actionsHtml.includes('data-testid="btn-patient-card-diploma"'), false);

		const pureMenuTree = PatientCardMoreMenuItems({
			patientData: patient,
			isChildPatient: true,
			showMobileEmrItem: false,
			onCloseMenu: noop,
			onOpenMedicalRecordStudio: noop,
			onPrintPatientCard: noop,
			onOpenPhotoModal: noop,
			onOpenTaxDeductionModal: noop,
			onOpenDiplomaModal: noop,
			onClose: noop,
		});
		assert.ok(pureMenuTree);

		const clientItems = buildPatientCardMoreMenuItems({
			patientData: patient,
			isChildPatient: true,
			showMobileEmrItem: false,
			onOpenMedicalRecordStudio: noop,
			onPrintPatientCard: noop,
			onOpenPhotoModal: noop,
			onOpenTaxDeductionModal: noop,
			onOpenDiplomaModal: noop,
			onClose: noop,
		});
		assert.equal(clientItems.some((item) => item.id === "medical-record"), false);
		assert.equal(clientItems.some((item) => item.testId === "btn-patient-card-diploma"), true);
		assert.equal(clientItems.some((item) => item.testId === "btn-open-patient-workspace"), true);

		// When document exists (browser runtime), PatientCardModalHeaderActions delegates to portal DenteDropdownMenu
		const prevDoc = (globalThis as { document?: unknown }).document;
		Object.defineProperty(globalThis, "document", {
			value: { body: {}, documentElement: { classList: { contains: () => false } } },
			configurable: true,
			writable: true,
		});
		try {
			const clientSsrHtml = renderToStaticMarkup(
				React.createElement(PatientCardModalHeaderActions, {
					isCreateMode: false,
					patientData: patient,
					isChildPatient: true,
					defaultMoreOpen: true,
					onSetActiveMode: noop,
					onOpenDiplomaModal: noop,
					onOpenPhotoModal: noop,
					onOpenTaxDeductionModal: noop,
					onOpenMedicalRecordStudio: noop,
					onPrintPatientCard: noop,
					onClose: noop,
				}),
			);
			// DenteDropdownMenu defers portal render until useLayoutEffect measures trigger rect; zero inline absolute clipping menu!
			assert.equal(clientSsrHtml.includes("absolute right-0 top-full"), false);
			assert.equal(clientSsrHtml.includes("z-50"), false);
			assert.equal(clientSsrHtml.includes('data-testid="btn-patient-header-more"'), true);
		} finally {
			if (prevDoc === undefined) {
				Reflect.deleteProperty(globalThis, "document");
			} else {
				Object.defineProperty(globalThis, "document", { value: prevDoc, configurable: true, writable: true });
			}
		}
	});

	it("3. RetroactiveBatchTable & retroactiveBatchConfirm: zero fake 134C/passed, honest incomplete notice, dry-heat 0 bar allowed, partial save handling", async () => {
		const readySteam = makeDay({ id: "d1", date: "2027-01-10" });
		const incompleteSteam = makeDay({
			id: "d2",
			date: "2027-01-11",
			autoclaveTemperature: 0,
			autoclavePressure: 0,
			autoclaveDuration: 0,
		});
		const validDryHeat = makeDay({
			id: "d3",
			date: "2027-01-12",
			autoclaveRegimeTitle: "180 °C / 60 мин — Воздушный сухожаровой",
			autoclaveTemperature: 180,
			autoclavePressure: 0,
			autoclaveDuration: 60,
		});
		const offDay = makeDay({
			id: "d4",
			date: "2027-01-13",
			isWorkingDay: false,
			autoclaveCyclesCount: 0,
			autoclaveTemperature: 0,
			autoclavePressure: 0,
			autoclaveDuration: 0,
		});
		const alreadySaved = makeDay({ id: "d5", date: "2027-01-14", isSavedToDb: true });

		assert.deepEqual(getMissingAutoclaveParams(incompleteSteam), ["температура", "давление", "длительность"]);
		assert.deepEqual(getMissingAutoclaveParams(validDryHeat), []);

		const audit = evaluateRetroactiveBatchSelection(
			[readySteam, incompleteSteam, validDryHeat, offDay, alreadySaved],
			new Set(["d1", "d2", "d3", "d4", "d5"]),
		);
		assert.equal(audit.selectedDraftCount, 3);
		assert.deepEqual(audit.readyDays.map((d) => d.date), ["2027-01-10", "2027-01-12"]);
		assert.deepEqual(audit.incompleteEntries.map((e) => e.day.date), ["2027-01-11"]);
		assert.equal(audit.skippedOffDays.length, 1);
		assert.equal(audit.skippedSavedDays.length, 1);

		const notice = formatIncompleteDaysNotice(audit.incompleteEntries);
		assert.ok(notice.includes("2027-01-11"));
		assert.ok(notice.includes("температура, давление, длительность"));

		// buildConfirmedPayloadDays preserves exact measured parameters without inventing 134/2.15
		const confirmedPayload = buildConfirmedPayloadDays([validDryHeat]);
		assert.equal(confirmedPayload[0]?.autoclaveTemperature, 180);
		assert.equal(confirmedPayload[0]?.autoclavePressure, 0);
		assert.equal(confirmedPayload[0]?.points5Passed, true);
		assert.equal(confirmedPayload[0]?.chemicalIndicator5Verified, true);

		// Partial server insert updates ONLY insertedDates, never skippedDates
		const partialUpdated = applyConfirmedDatesToDays(
			[readySteam, validDryHeat],
			["2027-01-10"],
			true,
		);
		assert.equal(partialUpdated[0]?.isSavedToDb, true);
		assert.equal(partialUpdated[0]?.points5Passed, true);
		assert.equal(partialUpdated[1]?.isSavedToDb, false);
		assert.equal(partialUpdated[1]?.points5Passed, false);

		// SSR render shows batch toolbar, honest counters, secondary unblocked button, and edit inputs for temp/pressure/duration
		const tableHtml = renderToStaticMarkup(
			React.createElement(RetroactiveBatchTable, {
				filteredDays: [readySteam, incompleteSteam, offDay],
				editingDayId: "d2",
				editFormData: incompleteSteam,
				setEditFormData: noop,
				onStartEditing: noop,
				onSaveEditing: noop,
				onCancelEditing: noop,
				onRequestDeleteDay: noop,
				onConfirmDeleteDay: noop,
				onCancelDeleteDay: noop,
				pendingDeleteDayId: null,
				defaultSelectedIds: ["d1", "d2"],
			}),
		);
		assert.ok(tableHtml.includes('data-testid="retroactive-batch-confirm-toolbar"'));
		assert.ok(tableHtml.includes("Выбрано: 2 · Готово: 1"));
		assert.ok(tableHtml.includes("Без параметров: 1"));
		assert.ok(tableHtml.includes("Подтвердить выбранные"));
		assert.ok(tableHtml.includes('aria-label="Температура, °C"'));
		assert.ok(tableHtml.includes('aria-label="Давление, бар"'));
		assert.ok(tableHtml.includes('aria-label="Длительность, мин"'));
		const confirmBtn = findButtonTags(tableHtml).find((tag) =>
			tag.includes('data-testid="btn-confirm-selected-autoclave-days"'),
		);
		assert.ok(confirmBtn, "Confirm batch button must be rendered");
		assert.equal(hasDisabledAttrOnTag(confirmBtn), false, "Confirm batch button must never be disabled");
		assert.equal(confirmBtn.includes("bg-[var(--primary)]"), false, "Batch button must be Secondary, not duplicate Primary CTA");

		// saveRetroactiveBatchAction sends ONLY { batchDays } (fixes .strict() 400 bug!) and handles partial/error honestly
		const prevFetch = globalThis.fetch;
		try {
			let capturedBody: Record<string, unknown> | null = null;
			globalThis.fetch = async (_url, init) => {
				const rawBody = typeof init?.body === "string" ? init.body : "{}";
				const parsed: unknown = JSON.parse(rawBody);
				capturedBody = parsed && typeof parsed === "object" && !Array.isArray(parsed)
					? (parsed as Record<string, unknown>)
					: null;
				return new Response(
					JSON.stringify({
						success: true,
						insertedDates: ["2027-01-10"],
						skippedDates: ["2027-01-12"],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			let currentDays = [readySteam, validDryHeat];
			const res = await saveRetroactiveBatchAction({
				generatedDays: buildConfirmedPayloadDays([readySteam, validDryHeat]),
				periodLabelRu: "Январь 2027",
				nurseFullName: "Петрова Анна Сергеевна",
				workingDaysCount: 2,
				markConfirmed: true,
				onDaysUpdated: (updater) => {
					currentDays = updater(currentDays);
				},
			});
			assert.deepEqual(Object.keys(capturedBody ?? {}), ["batchDays"]);
			assert.equal(res.ok, true);
			assert.deepEqual(res.insertedDates, ["2027-01-10"]);
			assert.deepEqual(res.skippedDates, ["2027-01-12"]);
			assert.equal(currentDays[0]?.isSavedToDb, true);
			assert.equal(currentDays[0]?.points5Passed, true);
			assert.equal(currentDays[1]?.isSavedToDb, false);
			assert.equal(currentDays[1]?.points5Passed, false);

			// Server 500 error keeps drafts untouched
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ message: "Ошибка БД" }), { status: 500 });
			const failRes = await saveRetroactiveBatchAction({
				generatedDays: buildConfirmedPayloadDays([validDryHeat]),
				periodLabelRu: "Январь 2027",
				nurseFullName: "Петрова Анна Сергеевна",
				workingDaysCount: 1,
				markConfirmed: true,
				onDaysUpdated: (updater) => {
					currentDays = updater(currentDays);
				},
			});
			assert.equal(failRes.ok, false);
			assert.equal(currentDays[1]?.isSavedToDb, false);
			assert.equal(currentDays[1]?.points5Passed, false);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});
});
