import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEMO_SHOWCASE_ORG_ID } from "../utils/demo/demoConstants.js";
import { setRuntimeDemoMode } from "../utils/demoModeEngine.js";
import { buildPaidContractData } from "../components/documents/forms/paidContract/usePaidContractStore.js";
import { generatePrimaryVisitPackageHtml } from "../components/documents/paidContract/primaryVisitPackageGenerator.js";
import {
	ClinicalProtocolsCatalogModal,
} from "../components/visit/clinicalCatalog/ClinicalProtocolsCatalogModal.js";
import { ClinicalCatalogSpecialtyTabs } from "../components/visit/clinicalCatalog/modalModules/ClinicalCatalogSpecialtyTabs.js";
import { ClinicalCatalogSearchAndModes } from "../components/visit/clinicalCatalog/modalModules/ClinicalCatalogSearchAndModes.js";
import {
	formatClinicalProtocolsLabel,
	getClinicalProtocolsCount,
	loadClinicalProtocolsData,
} from "../components/visit/clinicalCatalog/clinicalProtocolsData.js";
import {
	buildClipTelemetryFields,
	calibrateFloatToInt16WithClip,
	createInt16ClipCounters,
} from "../components/radiology/dicomMultiFrameParser.js";
import { generateProgressiveLodVolume } from "../components/radiology/dicomProgressiveLod.js";
import type {
	DicomSliceEntry,
	ParsedDicomSliceHeader,
} from "../components/radiology/dicomSliceHeaderParser.js";
import { CbctDataPanel } from "../components/radiology/mpr/data/CbctDataPanel.js";
import { createEmptyCbctVolume, type CbctVoxelVolume } from "../components/radiology/cbctMprMath.js";
import {
	buildTaxCertificateHtml,
	FamilyWalletTaxSection,
	getAvailableTaxYearsInClinicTz,
	type FamilyTaxCertificateItem,
} from "../components/patients/family/familyWalletModal/FamilyWalletTaxSection.js";

const REAL_ORG_ID = "01950000-0000-7000-8000-00000000b152";
const FORBIDDEN_DEMO_TOKENS = [
	"Арбат",
	"Усачева",
	"Смирнов Алексей Викторович",
	"Иванов Иван Иванович",
	"Петров Петр Петрович",
	"770401001",
	"1207700123456",
	"4510",
	"ДПМУ-",
] as const;

function makeEmptyContractFormStore() {
	return {
		paidContractNumber: "",
		paidContractDate: "",
		paidContractServiceStart: "",
		paidContractServiceEnd: "",
		paidContractCustomerFullName: "",
		paidContractRepresentativeFullName: "",
		paidContractCareReason: "",
		paidContractServiceScope: "",
		paidContractTotalRub: "",
		paidContractDoctorFullName: "",
		paidContractPaymentTerms: "",
		paidContractPriceChangeRules: "",
		paidContractFreeCareNotice: "",
		paidContractRecommendationWarning: "",
		paidContractRefundTerms: "",
		paidContractWarrantyTerms: "",
		paidContractSignedAt: "",
	};
}

function makeSliceHeader(overrides?: Partial<ParsedDicomSliceHeader>): ParsedDicomSliceHeader {
	return {
		rows: 2,
		cols: 2,
		bitsAllocated: 16,
		bitsStored: 16,
		pixelRepresentation: 0,
		pixelSpacing: { x: 0.25, y: 0.25 },
		sliceThickness: 0.5,
		sliceLocationZ: 0,
		instanceNumber: 1,
		rescaleSlope: 1,
		rescaleIntercept: 0,
		windowCenter: 1300,
		windowWidth: 4400,
		pixelDataByteOffset: 0,
		pixelDataByteLength: 8,
		...overrides,
	};
}

function makeSampleTaxCert(): FamilyTaxCertificateItem {
	return {
		certificateNumber: "КНД-152-001",
		taxYear: "2026",
		payerPatientId: "pat-payer-1",
		payerFullName: "Соколова Мария Ивановна",
		patientId: "pat-child-1",
		patientFullName: "Соколов Артём",
		kinshipCode: "1",
		kinshipNameRu: "ребёнок",
		code01AmountRub: 15000,
		code02AmountRub: 0,
		grandTotalRub: 15000,
		estimated13PercentRefundRub: 1950,
		xmlPayload: "<xml/>",
		xmlFileName: "tax-152.xml",
		signatoryName: "Громов Виктор Сергеевич",
	};
}

function makeUnalignedBuffer(pixels: Uint16Array | Int16Array, offsetBytes: number): ArrayBuffer {
	const raw = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
	const out = new Uint8Array(offsetBytes + raw.byteLength);
	out.set(raw, offsetBytes);
	return out.buffer;
}

describe("Batch152: Cross-wave contract orgId double-lock, catalog lazy-load chips, LOD clip & tax TZ (6G)", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
	});

	it("1. ClinicalProtocolsCatalogModal and child tabs/modes hide fake 0 counts before lazy-load completes", async () => {
		// Unloaded Day-1 modal render must run BEFORE loadClinicalProtocolsData() caches the JSON
		const unloadedModalHtml = renderToStaticMarkup(
			React.createElement(ClinicalProtocolsCatalogModal, {
				isOpen: true,
				onClose: () => {},
				onApplyPatch: () => {},
			}),
		);
		assert.equal(unloadedModalHtml.includes('data-testid="tab-specialty-count-'), false);
		assert.equal(unloadedModalHtml.includes("Процедуры (0)"), false);
		assert.equal(unloadedModalHtml.includes("Все блоки (0)"), false);
		assert.equal(unloadedModalHtml.includes("МКБ-10 (0)"), false);
		assert.equal(unloadedModalHtml.includes("1 142"), false);
		assert.equal(unloadedModalHtml.includes("1\u00a0142"), false);
		assert.ok(unloadedModalHtml.includes('data-testid="tab-specialty-all"'));
		assert.ok(unloadedModalHtml.includes("dente-filter-chip"));
		assert.ok(unloadedModalHtml.includes("flex-nowrap"));
		assert.ok(unloadedModalHtml.includes('title="Процедуры"'));

		const tabsRef: React.RefObject<HTMLDivElement | null> = { current: null };
		const reloadingTabsHtml = renderToStaticMarkup(
			React.createElement(ClinicalCatalogSpecialtyTabs, {
				activeCategory: "all",
				setActiveCategory: () => {},
				tabsRef,
				canScrollLeft: false,
				canScrollRight: false,
				scrollTabs: () => {},
				isCatalogReady: true,
				isCatalogLoading: true,
			}),
		);
		assert.equal(reloadingTabsHtml.includes('data-testid="tab-specialty-count-'), false);

		const loadingModesHtml = renderToStaticMarkup(
			React.createElement(ClinicalCatalogSearchAndModes, {
				searchQuery: "",
				setSearchQuery: () => {},
				viewMode: "procedures",
				setViewMode: () => {},
				proceduresCount: 0,
				chunksCount: 0,
				diagnosesCount: 0,
				isCatalogReady: true,
				isCatalogLoading: true,
			}),
		);
		assert.equal(loadingModesHtml.includes("(0)"), false);
		assert.ok(loadingModesHtml.includes('title="Процедуры"'));
		assert.ok(loadingModesHtml.includes('title="Все блоки"'));
		assert.ok(loadingModesHtml.includes('title="МКБ-10"'));

		// Once loaded, real non-zero category counts appear and honest loaded search zero (0) is allowed
		await loadClinicalProtocolsData();
		const realCount = getClinicalProtocolsCount();
		assert.ok(realCount > 0);

		const loadedModalHtml = renderToStaticMarkup(
			React.createElement(ClinicalProtocolsCatalogModal, {
				isOpen: true,
				onClose: () => {},
				onApplyPatch: () => {},
			}),
		);
		assert.ok(loadedModalHtml.includes(`data-testid="tab-specialty-count-all">${realCount}</span>`));
		assert.ok(loadedModalHtml.includes(`data-testid="catalog-total-protocols-badge">${formatClinicalProtocolsLabel(realCount)}</span>`));
		assert.equal(loadedModalHtml.includes("1 142"), false);
		const tabMatch = loadedModalHtml.match(/<button[^>]*data-testid="tab-specialty-all"[\s\S]*?<\/button>/);
		assert.ok(tabMatch);
		const tabText = tabMatch[0].replace(/<[^>]+>/g, "");
		assert.equal(tabText.includes("..."), false);
		assert.equal(tabText.includes("…"), false);
		assert.ok(tabText.includes(`Все${realCount}`));

		const loadedZeroSearchHtml = renderToStaticMarkup(
			React.createElement(ClinicalCatalogSearchAndModes, {
				searchQuery: "нет-такого-протокола",
				setSearchQuery: () => {},
				viewMode: "procedures",
				setViewMode: () => {},
				proceduresCount: 0,
				chunksCount: 0,
				diagnosesCount: 0,
				isCatalogReady: true,
				isCatalogLoading: false,
			}),
		);
		assert.ok(loadedZeroSearchHtml.includes("Процедуры (0)"));
		assert.ok(loadedZeroSearchHtml.includes("Все блоки (0)"));
		assert.ok(loadedZeroSearchHtml.includes("МКБ-10 (0)"));
	});

	it("2. buildPaidContractData propagates organizationId and enforces double demo-lock", () => {
		setRuntimeDemoMode(true);
		const realContract = buildPaidContractData({
			organizationId: REAL_ORG_ID,
			clinicTimezone: "Europe/Moscow",
			totalRubValue: 0,
			store: makeEmptyContractFormStore(),
			props: {},
		});
		const realJson = JSON.stringify(realContract);
		for (const token of FORBIDDEN_DEMO_TOKENS) {
			assert.equal(realJson.includes(token), false, `Demo token leaked for real org: ${token}`);
		}
		assert.equal(realContract.contractNumber, "");
		assert.equal(realContract.clinic.legalAddress, "");
		assert.equal(realContract.patient.fullName, "");
		assert.equal(realContract.doctorFullName, "");

		const demoContract = buildPaidContractData({
			organizationId: DEMO_SHOWCASE_ORG_ID,
			clinicTimezone: "Europe/Moscow",
			totalRubValue: 0,
			store: { ...makeEmptyContractFormStore(), paidContractTotalRub: "2 500,50" },
			props: {},
		});
		assert.ok(demoContract.contractNumber.startsWith("ДПМУ-"));
		assert.equal(demoContract.clinic.directorFullName, "Смирнов Алексей Викторович");
		assert.equal(demoContract.totalAmountKopecks, 250050);

		// Reverse lock: DEMO_SHOWCASE_ORG_ID in production mode (demo flag OFF) must emit zero phantoms
		setRuntimeDemoMode(false);
		const prodWithDemoOrg = buildPaidContractData({
			organizationId: DEMO_SHOWCASE_ORG_ID,
			clinicTimezone: "Europe/Moscow",
			totalRubValue: 0,
			store: makeEmptyContractFormStore(),
			props: {},
		});
		const prodJson = JSON.stringify(prodWithDemoOrg);
		for (const token of FORBIDDEN_DEMO_TOKENS) {
			assert.equal(prodJson.includes(token), false, `Prod mode leaked demo token for demo orgId: ${token}`);
		}
		assert.equal(prodWithDemoOrg.contractNumber, "");
		assert.equal(prodWithDemoOrg.clinic.directorFullName, "");
		assert.equal(prodWithDemoOrg.patient.fullName, "");
		assert.equal(prodWithDemoOrg.doctorFullName, "");
	});

	it("3. generatePrimaryVisitPackageHtml forwards organizationId from options or patient and blocks demo leakage", () => {
		setRuntimeDemoMode(true);
		const viaOptionHtml = generatePrimaryVisitPackageHtml(
			{ fullName: "" },
			{ organizationId: REAL_ORG_ID },
		);
		const viaPatientHtml = generatePrimaryVisitPackageHtml(
			{ fullName: "", organizationId: REAL_ORG_ID },
			{ organizationId: "   " },
		);

		for (const [label, html] of [
			["options.organizationId", viaOptionHtml],
			["patient.organizationId fallback", viaPatientHtml],
		] as const) {
			for (const token of FORBIDDEN_DEMO_TOKENS) {
				assert.equal(html.includes(token), false, `${label} leaked demo token: ${token}`);
			}
			assert.ok(html.includes("ДОГОВОР № ____________"), `${label} must render blank contract underline`);
		}

		const demoHtml = generatePrimaryVisitPackageHtml(
			{ fullName: "" },
			{ organizationId: DEMO_SHOWCASE_ORG_ID },
		);
		assert.ok(demoHtml.includes("ДПМУ-"));
		assert.ok(demoHtml.includes("Смирнов Алексей Викторович"));

		// Reverse lock: DEMO_SHOWCASE_ORG_ID in production mode (demo flag OFF) must emit zero phantoms
		setRuntimeDemoMode(false);
		const prodDemoOrgHtml = generatePrimaryVisitPackageHtml(
			{ fullName: "" },
			{ organizationId: DEMO_SHOWCASE_ORG_ID },
		);
		for (const token of FORBIDDEN_DEMO_TOKENS) {
			assert.equal(prodDemoOrgHtml.includes(token), false, `Prod mode leaked demo token in package: ${token}`);
		}
		assert.ok(prodDemoOrgHtml.includes("ДОГОВОР № ____________"));
	});

	it("4. SSOT clip helpers and generateProgressiveLodVolume preserve single Int16Array and exact saturation telemetry", () => {
		const counters = createInt16ClipCounters();
		assert.equal(calibrateFloatToInt16WithClip(-32768, counters), -32768);
		assert.equal(calibrateFloatToInt16WithClip(32767, counters), 32767);
		assert.deepEqual(buildClipTelemetryFields(counters, -32768, 32767), {
			clippedVoxelCount: 0,
		});

		assert.equal(calibrateFloatToInt16WithClip(-32769, counters), -32768);
		assert.equal(calibrateFloatToInt16WithClip(32768, counters), 32767);
		assert.equal(calibrateFloatToInt16WithClip(Number.POSITIVE_INFINITY, counters), 32767);
		assert.equal(calibrateFloatToInt16WithClip(Number.NEGATIVE_INFINITY, counters), -32768);
		assert.equal(calibrateFloatToInt16WithClip(Number.NaN, counters), -32768);
		assert.deepEqual(buildClipTelemetryFields(counters, 0, 0), {
			clippedVoxelCount: 5,
			clippedLowCount: 3,
			clippedHighCount: 2,
			preClipMinHU: -32769,
			preClipMaxHU: 32768,
		});

		// High clipping + single Int16Array allocation
		const highPixels = new Uint16Array([29548, 0, 0, 0]);
		const highHeader = makeSliceHeader({ rescaleSlope: 1.5, rescaleIntercept: -100, bitsStored: 14, bitsAllocated: 16 });
		const highLod = generateProgressiveLodVolume(
			[{ header: highHeader, buffer: highPixels.buffer, fileName: "s0.dcm" }],
			highHeader,
			0.5,
			false,
			false,
		);
		assert.ok(highLod.data instanceof Int16Array);
		assert.equal(highLod.data.byteLength, highLod.dimensions.width * highLod.dimensions.height * highLod.dimensions.depth * 2);
		assert.equal(highLod.clippedVoxelCount, 1);
		assert.equal(highLod.clippedHighCount, 1);
		assert.equal(highLod.clippedLowCount, 0);
		assert.equal(highLod.preClipMaxHU, 44222);
		assert.equal(highLod.maxHU, 32767);
		assert.equal(highLod.minHU, 32767);
		assert.equal(highLod.bitsStored, 14);
		assert.equal(highLod.bitsAllocated, 16);

		// Low clipping + unaligned byte offset parity across 2 slices
		const lowPixels = new Int16Array([-30000, 10, 20, 30]);
		const evenBuf = makeUnalignedBuffer(lowPixels, 0);
		const oddBuf = makeUnalignedBuffer(lowPixels, 1);
		const lowEvenHeader = makeSliceHeader({
			pixelRepresentation: 1,
			rescaleSlope: 2,
			rescaleIntercept: 0,
			pixelDataByteOffset: 0,
		});
		const lowOddHeader = { ...lowEvenHeader, pixelDataByteOffset: 1 };
		const slicesEven: DicomSliceEntry[] = [
			{ header: lowEvenHeader, buffer: evenBuf, fileName: "e0.dcm" },
			{ header: lowEvenHeader, buffer: evenBuf, fileName: "e1.dcm" },
		];
		const slicesOdd: DicomSliceEntry[] = [
			{ header: lowOddHeader, buffer: oddBuf, fileName: "o0.dcm" },
			{ header: lowOddHeader, buffer: oddBuf, fileName: "o1.dcm" },
		];
		const lowEvenLod = generateProgressiveLodVolume(slicesEven, lowEvenHeader, 0.5, false, false);
		const lowOddLod = generateProgressiveLodVolume(slicesOdd, lowOddHeader, 0.5, false, false);
		assert.equal(lowEvenLod.clippedVoxelCount, 2);
		assert.equal(lowEvenLod.clippedLowCount, 2);
		assert.equal(lowEvenLod.clippedHighCount, 0);
		assert.equal(lowEvenLod.preClipMinHU, -60000);
		assert.deepEqual(lowOddLod.data, lowEvenLod.data);
		assert.equal(lowOddLod.clippedVoxelCount, lowEvenLod.clippedVoxelCount);
		assert.equal(lowOddLod.preClipMinHU, lowEvenLod.preClipMinHU);

		// Clean scan + invalid slope/intercept sanitization
		const cleanPixels = new Uint16Array([100, 200, 300, 400]);
		const badHeader = makeSliceHeader({ rescaleSlope: -3, rescaleIntercept: Number.POSITIVE_INFINITY });
		const cleanLod = generateProgressiveLodVolume(
			[{ header: badHeader, buffer: cleanPixels.buffer, fileName: "c0.dcm" }],
			badHeader,
			0.5,
			false,
			false,
		);
		assert.equal(cleanLod.rescaleSlope, 1);
		assert.equal(cleanLod.rescaleIntercept, 0);
		assert.equal(cleanLod.data?.[0], 100);
		assert.equal(cleanLod.clippedVoxelCount, 0);
		assert.equal(cleanLod.preClipMaxHU, undefined);
	});

	it("5. CbctDataPanel hides saturation row on clean/preview/disposed scans and shows full data when clipped > 0", () => {
		const baseVol = createEmptyCbctVolume(10, 10, 10, 0.25, -1000);
		const cleanHtml = renderToStaticMarkup(React.createElement(CbctDataPanel, { volume: { ...baseVol, clippedVoxelCount: 0 } }));
		assert.equal(cleanHtml.includes('data-testid="cbct-data-clipped-warning"'), false);

		const previewVol: CbctVoxelVolume = { ...baseVol, isProgressivePreview: true, clippedVoxelCount: 42, clippedHighCount: 42 };
		assert.equal(
			renderToStaticMarkup(React.createElement(CbctDataPanel, { volume: previewVol })).includes('data-testid="cbct-data-clipped-warning"'),
			false,
		);

		const disposedVol: CbctVoxelVolume = { ...baseVol, isDisposed: true, clippedVoxelCount: 42, clippedHighCount: 42 };
		assert.equal(
			renderToStaticMarkup(React.createElement(CbctDataPanel, { volume: disposedVol })).includes('data-testid="cbct-data-clipped-warning"'),
			false,
		);

		const satVol: CbctVoxelVolume = {
			...baseVol,
			clippedVoxelCount: 42,
			clippedLowCount: 0,
			clippedHighCount: 42,
			preClipMaxHU: 45123,
		};
		const satHtml = renderToStaticMarkup(React.createElement(CbctDataPanel, { volume: satVol }));
		assert.ok(satHtml.includes('data-testid="cbct-data-clipped-warning"'));
		assert.ok(satHtml.includes("Часть плотных участков у верхней границы шкалы"));
		assert.ok(satHtml.includes("42 точек"));
		assert.ok(satHtml.includes("45123 HU"));
		const warningMatch = satHtml.match(/<p[^>]*data-testid="cbct-data-clipped-warning"[\s\S]*?<\/p>/);
		assert.ok(warningMatch);
		const warningVisibleText = warningMatch[0].replace(/<[^>]+>/g, " ");
		assert.equal(/int16|overflow|clip|uuid|api/i.test(warningVisibleText), false);
	});

	it("6. buildTaxCertificateHtml and getAvailableTaxYearsInClinicTz handle NY boundary 2026-12-31T20:30:00Z across MSK/Samara/VVO", () => {
		const cert = makeSampleTaxCert();
		const nySplitUtc = new Date("2026-12-31T20:30:00.000Z");

		assert.deepEqual(getAvailableTaxYearsInClinicTz("UTC", nySplitUtc), [2026, 2025, 2024]);
		assert.deepEqual(getAvailableTaxYearsInClinicTz("Europe/Moscow", nySplitUtc), [2026, 2025, 2024]);
		assert.deepEqual(getAvailableTaxYearsInClinicTz("Europe/Samara", nySplitUtc), [2027, 2026, 2025]);
		assert.deepEqual(getAvailableTaxYearsInClinicTz("Asia/Vladivostok", nySplitUtc), [2027, 2026, 2025]);

		const utcHtml = buildTaxCertificateHtml(cert, { timezone: "UTC" }, nySplitUtc);
		const mskHtml = buildTaxCertificateHtml(cert, { timezone: "Europe/Moscow" }, nySplitUtc);
		const samaraHtml = buildTaxCertificateHtml(cert, { timezone: "Europe/Samara" }, nySplitUtc);
		const vvoHtml = buildTaxCertificateHtml(cert, { timezone: "Asia/Vladivostok" }, nySplitUtc);
		const invalidTzHtml = buildTaxCertificateHtml(cert, { timezone: "Mars/Olympus" }, nySplitUtc);

		assert.ok(utcHtml.includes("Дата выдачи: 31.12.2026"));
		assert.ok(mskHtml.includes("Дата выдачи: 31.12.2026"));
		assert.ok(samaraHtml.includes("Дата выдачи: 01.01.2027"));
		assert.ok(vvoHtml.includes("Дата выдачи: 01.01.2027"));
		assert.ok(invalidTzHtml.includes("Дата выдачи: 31.12.2026"));

		const sectionHtml = renderToStaticMarkup(
			React.createElement(FamilyWalletTaxSection, { familyData: null, patientId: "pat-child-1" }),
		);
		assert.ok(sectionHtml.includes('data-testid="family-wallet-tax-section"'));
	});
});
