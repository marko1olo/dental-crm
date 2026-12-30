import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RadiologyReferralPreviewPane } from "../components/radiology/radiologyReferral/RadiologyReferralPreviewPane.js";
import {
	CBCT_DIAGNOSTIC_GOALS,
	CBCT_REFERRAL_PARTNERS,
	CBCT_SCAN_FOV_PROTOCOLS,
} from "../components/radiology/radiologyProtocols.js";
import {
	computeSpecialtyCategoriesMeta,
	formatClinicalCatalogButtonLabel,
	formatClinicalCountRu,
	formatClinicalProtocolsLabel,
	getClinicalProtocolsCount,
	loadClinicalProtocolsData,
	SPECIALTY_CATEGORIES_META,
} from "../components/visit/clinicalCatalog/clinicalProtocolsData.js";
import type { ClinicalChunk1142 } from "../components/visit/clinicalCatalog/clinicalProtocolsTypes.js";
import { ClinicalCatalogModalHeader } from "../components/visit/clinicalCatalog/modalModules/ClinicalCatalogModalHeader.js";
import { ClinicalCatalogModalFooter } from "../components/visit/clinicalCatalog/modalModules/ClinicalCatalogModalFooter.js";
import { CopilotClinicalProtocolCard } from "../components/copilot/cards/CopilotClinicalProtocolCard.js";
import { renderClinicalAndReActSection } from "../components/copilot/resultCards/ResultClinicalAndReActSection.js";
import { tryParseVoiceFallback } from "../components/copilot/chairside/executor/agentVoiceFallbackParser.js";
import { EmkDiaryProtocolSection } from "../components/visit/emk/EmkDiaryProtocolSection.js";
import { ClinicalAllPresetsGrid } from "../components/visit/presets/ClinicalAllPresetsGrid.js";
import { ClinicalPresetsHeader } from "../components/visit/presets/ClinicalPresetsHeader.js";
import { ImagingStudyListEmptyState } from "../components/imaging/ImagingStudyListEmptyState.js";
import { DocumentCameraScannerModal } from "../components/scanner/DocumentCameraScannerModal.js";

const SAMPLE_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#ffffff"/><path d="M2 2h4v4H2z" fill="#000000"/></svg>';

function makeChunk(
	id: number,
	categoryKey: ClinicalChunk1142["categoryKey"],
): ClinicalChunk1142 {
	return {
		id,
		name: `Тест ${id}`,
		categoryName: categoryKey,
		categoryKey,
		categoryId: 1,
		chunkType: "treatment",
		procedureName: `Процедура ${id}`,
		text: `Описание ${id}`,
	};
}

describe("Batch137: Referral QR preserve-white, dynamic protocol counts & imaging/scanner honesty (6G)", () => {
	it("1. RadiologyReferralPreviewPane protects QR with data-preserve-white, p-2 quiet zone, text-black, and w-16 h-16 sizing", () => {
		const fov = CBCT_SCAN_FOV_PROTOCOLS[0];
		const goal = CBCT_DIAGNOSTIC_GOALS[0];
		const partner = CBCT_REFERRAL_PARTNERS[0];
		assert.ok(fov && goal && partner);

		const html = renderToStaticMarkup(
			React.createElement(RadiologyReferralPreviewPane, {
				activeTab: "preview",
				referralNumber: "REF-137",
				clinic: "Клиника Тест",
				license: "ЛО-77",
				phone: "+7 495 000-00-00",
				currentPartner: partner,
				barcodeSvg: SAMPLE_SVG,
				qrCodeSvg: SAMPLE_SVG,
				patientFullName: "Пациент Тест",
				patientBirth: "01.01.1990",
				patientCard: "К-137",
				docName: "Врач Тест",
				currentFov: fov,
				currentGoal: goal,
				targetTeethDisplay: "36",
				diagnosisIcd10: "K08.1",
				isPregnancyExcluded: true,
				hasMetallicArtifacts: false,
				onCopyText: () => {},
			}),
		);

		assert.match(
			html,
			/w-16 h-16 shrink-0 border border-\[var\(--line\)\] rounded-lg overflow-hidden p-2 bg-white dark:bg-white text-black flex items-center justify-center \[&amp;_svg\]:w-full \[&amp;_svg\]:h-full" data-preserve-white="true" data-testid="referral-qrcode-preview"/,
		);
	});

	it("2. Dynamic count helpers format Russian plurals and compute category counts from arbitrary arrays (no hardcoded 1 142)", () => {
		assert.equal(formatClinicalCountRu(0), "0");
		assert.equal(formatClinicalCountRu(-5), "0");
		assert.equal(formatClinicalCountRu(Number.NaN), "0");
		assert.equal(formatClinicalProtocolsLabel(1), "1 протокол");
		assert.equal(formatClinicalProtocolsLabel(2), "2 протокола");
		assert.equal(formatClinicalProtocolsLabel(5), "5 протоколов");
		assert.equal(formatClinicalProtocolsLabel(21), "21 протокол");
		assert.equal(formatClinicalProtocolsLabel(112), "112 протоколов");
		assert.equal(formatClinicalProtocolsLabel(1204), "1\u00a0204 протокола");
		assert.equal(formatClinicalCatalogButtonLabel("Каталог протоколов", 0), "Каталог протоколов");
		assert.equal(formatClinicalCatalogButtonLabel("Каталог протоколов", 2501), "Каталог протоколов (2\u00a0501)");

		const customChunks = [
			makeChunk(1, "therapy"),
			makeChunk(2, "therapy"),
			makeChunk(3, "surgery"),
			makeChunk(4, "icd10"),
		];
		const meta = computeSpecialtyCategoriesMeta(customChunks);
		assert.equal(getClinicalProtocolsCount(customChunks), 4);
		assert.equal(meta.find((m) => m.key === "all")?.count, 4);
		assert.equal(meta.find((m) => m.key === "therapy")?.count, 2);
		assert.equal(meta.find((m) => m.key === "surgery")?.count, 1);
		assert.equal(meta.find((m) => m.key === "icd10")?.count, 1);
		assert.equal(meta.find((m) => m.key === "orthopedics")?.count, 0);
	});

	it("3. Protocol UI shows honest neutral labels before lazy data loads (0 never leaks)", () => {
		const headerHtml = renderToStaticMarkup(
			React.createElement(ClinicalCatalogModalHeader, {
				onClose: () => {},
				totalProtocolsCount: 0,
			}),
		);
		assert.equal(headerHtml.includes("0 протоколов"), false);
		assert.equal(headerHtml.includes("1 142"), false);

		const footerHtml = renderToStaticMarkup(
			React.createElement(ClinicalCatalogModalFooter, {
				onClose: () => {},
				totalProtocolsCount: 0,
			}),
		);
		assert.equal(footerHtml.includes("0 протоколов"), false);
		assert.equal(footerHtml.includes("1 142"), false);
		assert.ok(footerHtml.includes("Федеральные клинические стандарты лечения"));

		const cardHtml = renderToStaticMarkup(
			React.createElement(CopilotClinicalProtocolCard, {
				data: { procedureName: "Пульпит", totalCatalogProtocols: 0 },
			}),
		);
		assert.equal(cardHtml.includes("1 142"), false);
		assert.equal(cardHtml.includes("из 0"), false);

		const customCountCardHtml = renderToStaticMarkup(
			React.createElement(CopilotClinicalProtocolCard, {
				data: { procedureName: "Пульпит", totalCatalogProtocols: 42 },
			}),
		);
		assert.ok(customCountCardHtml.includes("Каталог 42"));
		assert.ok(customCountCardHtml.includes("Выбрать другой из 42"));
		assert.equal(customCountCardHtml.includes("1 142"), false);
	});

	it("4. ResultClinicalAndReActSection preserves explicit totalCatalogProtocols without forcing 1142", () => {
		const rendered = renderClinicalAndReActSection("search_clinical_protocols", {
			procedureName: "Кариес дентина",
			totalCatalogProtocols: 37,
		});
		assert.ok(React.isValidElement(rendered));
		const html = renderToStaticMarkup(rendered);
		assert.ok(html.includes("Каталог 37"));
		assert.ok(html.includes("Выбрать другой из 37"));
		assert.equal(html.includes("1 142"), false);

		const withExplicitCountOnly = renderClinicalAndReActSection("unknown_tool", {
			totalCatalogProtocols: 15,
		});
		assert.ok(React.isValidElement(withExplicitCountOnly));
		const onlyCountHtml = renderToStaticMarkup(withExplicitCountOnly);
		assert.ok(onlyCountHtml.includes("Каталог 15"));
		assert.equal(onlyCountHtml.includes("1 142"), false);
	});

	it("5. Loaded catalog updates SPECIALTY_CATEGORIES_META and every UI consumer dynamically (including voice fallback)", async () => {
		await loadClinicalProtocolsData();
		const realCount = getClinicalProtocolsCount();
		const realCountFormatted = formatClinicalCountRu(realCount);
		const realLabel = formatClinicalProtocolsLabel(realCount);

		assert.ok(realCount > 0);
		assert.equal(SPECIALTY_CATEGORIES_META.find((m) => m.key === "all")?.count, realCount);
		const nonAllSum = SPECIALTY_CATEGORIES_META.filter((m) => m.key !== "all").reduce(
			(acc, m) => acc + m.count,
			0,
		);
		assert.equal(nonAllSum, realCount);

		const headerHtml = renderToStaticMarkup(
			React.createElement(ClinicalCatalogModalHeader, {
				onClose: () => {},
				totalProtocolsCount: realCount,
			}),
		);
		assert.ok(headerHtml.includes(realLabel));

		const footerHtml = renderToStaticMarkup(
			React.createElement(ClinicalCatalogModalFooter, {
				onClose: () => {},
				totalProtocolsCount: realCount,
			}),
		);
		assert.ok(footerHtml.includes(realLabel));

		const diaryHtml = renderToStaticMarkup(
			React.createElement(EmkDiaryProtocolSection, {
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				onOpenTemplatesModal: () => {},
			}),
		);
		assert.ok(diaryHtml.includes(`Каталог протоколов (${realCountFormatted})`));
		assert.equal(diaryHtml.includes("1 142"), false);

		const gridHtml = renderToStaticMarkup(
			React.createElement(ClinicalAllPresetsGrid, {
				currentTooth: 26,
				onSelectPreset: () => {},
				onOpenProtocolsCatalog: () => {},
			}),
		);
		assert.ok(gridHtml.includes(`Полный поиск по федеральному реестру (${realLabel})`));
		assert.equal(gridHtml.includes("1 142"), false);

		const barHeaderHtml = renderToStaticMarkup(
			React.createElement(ClinicalPresetsHeader, {
				currentTooth: 26,
				isCollapsed: true,
				onToggleCollapse: () => {},
				onOpenTemplatesModal: () => {},
			}),
		);
		assert.ok(barHeaderHtml.includes(`Реестр протоколов (${realCountFormatted})`));
		assert.equal(barHeaderHtml.includes("1 142"), false);

		const voiceRes = tryParseVoiceFallback("зуб 26 кариес", 26, {
			tooth: 26,
			procedureName: "Кариес дентина",
			recommendedToothState: "Caries",
		});
		assert.ok(voiceRes !== null);
		assert.ok(voiceRes.toastMessage?.text.includes(`каталог ${realCount}`));
		assert.equal(voiceRes.toastMessage?.text.includes("1 142"), false);
		assert.equal(voiceRes.thoughts[0]?.title.includes("1 142"), false);
	});

	it("6. ImagingStudyListEmptyState uses plain clinical Russian copy and scanner modal keeps accessible >=44px close button", () => {
		const listHtml = renderToStaticMarkup(
			React.createElement(ImagingStudyListEmptyState, {
				activePatient: { fullName: "Тестовый Пациент" },
				activeImagingStudies: [],
				effectiveToothFilter: "all",
				imagingKindFilter: "all",
				imagingKindLabels: {},
				onClearToothFilter: () => {},
				onClearKindFilter: () => {},
			}),
		);
		assert.ok(listHtml.includes("рентген, КЛКТ, панорамный снимок или фото"));
		assert.equal(listHtml.includes("DICOM"), false);
		assert.equal(listHtml.includes("RVG"), false);
		assert.equal(listHtml.includes("ОПТГ"), false);

		const scannerHtml = renderToStaticMarkup(
			React.createElement(DocumentCameraScannerModal, {
				isOpen: true,
				patientId: "pat-137",
				onClose: () => {},
			}),
		);
		assert.ok(scannerHtml.includes('data-testid="document-camera-scanner-modal-close-btn"'));
		assert.ok(scannerHtml.includes('aria-label="Закрыть"'));
		assert.ok(scannerHtml.includes("max-md:min-w-[44px]"));
		assert.ok(scannerHtml.includes("max-md:min-h-[44px]"));
	});
});
