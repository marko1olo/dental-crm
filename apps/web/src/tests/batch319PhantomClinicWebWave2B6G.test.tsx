/**
 * Batch319 6G Web Suite — Phantom Clinic Wave 2B (11 pure files + child renderers):
 * Verifies that all 11 target files emit zero phantom clinic names ("Стоматологическая клиника",
 * "Стоматологическая клиника ДЕНТЕ", "Стоматологическая клиника «DENTE»", "Кабинет доктора",
 * "Стоматологический центр", "ИП Врач-стоматолог") and zero dangling separators/empty headings
 * when clinicName is blank.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClinicCapabilities } from "../hooks/useClinicCapabilities";
import { ClinicGeneralInfoSection } from "../components/settings/clinicTabModules/ClinicGeneralInfoSection";
import { OdontogramPrintHeader } from "../components/odontogram/print/OdontogramPrintHeader";
import { applyScalePresetStores } from "../components/onboarding/scalePresetsModules/scalePresetsStoreApplier";
import { PatientDocumentsModalsWrapper } from "../components/patients/tabs/documents/PatientDocumentsModalsWrapper";
import { TreatmentPlanContractPrint } from "../components/treatment-plans/TreatmentPlanContractPrint";
import { TreatmentPlanContractClinicPatientInfo } from "../components/treatment-plans/TreatmentPlanContractClinicPatientInfo";
import { TreatmentPlanSignatureModalView } from "../components/treatment-plans/signatureModal/TreatmentPlanSignatureModalView";
import { SignatureLegalAndConflicts } from "../components/treatment-plans/signatureModal/SignatureLegalAndConflicts";
import { useSignatureModalLogic } from "../components/treatment-plans/signatureModal/useSignatureModalLogic";
import {
	StudioWarrantyPassportTab,
	buildStudioWarrantyPassportHtml,
	resolveEffectiveWarrantyClinicName,
} from "../components/treatment-plans/studioTabs/StudioWarrantyPassportTab";
import { PatientMemoPrintModal } from "../components/visit/PatientMemoPrintModal";
import { useVisitCompletion } from "../components/visit/useVisitCompletion";
import {
	buildFastPrintDiarySheetHtml,
	executeFastPrintClinicalDiary,
	extractClinicRequisites,
} from "../components/visit/view/fastPrintModules/fastPrintDiaryBuilder";
import { useSettingsStore } from "../store/settingsStore";
import { useAppStore } from "../store/appStore";
import { useDocumentStore } from "../store/documentStore";
import type {
	DigitalSignatureAgreementData,
	TreatmentPlanStage,
	TreatmentPlanTier,
} from "../components/treatment-plans/types";
import type { Patient } from "@dental/shared";
import type { ClinicalVisitCompletionResult } from "../components/visit/clinicalVisitWorkflow";

const PHANTOM_RE =
	/Стоматологическая клиника|Кабинет доктора|Стоматологический центр|ИП Врач-стоматолог/i;

const SAMPLE_CAPABILITIES: ClinicCapabilities = {
	mode: "small_clinic",
	scalePreset: "standard_clinic",
	presetLabel: "Стандартная клиника",
	capabilities: [],
	hiddenCapabilities: [],
	isSoloDoctor: false,
	isOneChair: false,
	isSmallClinic: true,
	isNetworkClinic: false,
	hasCapability: () => true,
};

const SAMPLE_STAGE: TreatmentPlanStage = {
	id: "stage-b319",
	stageNumber: 1,
	stageKind: "stage_1_therapy",
	title: "Санация",
	subtitle: "",
	clinicalGoal: "",
	totalRub: 10000,
	totalKopecks: 1_000_000,
	estimatedVisits: 1,
	estimatedWeeks: 1,
	status: "draft",
	items: [
		{
			id: "item-b319",
			name: "Лечение кариеса",
			category: "Терапия",
			code804n: "A16.07.002",
			priceRub: 10000,
			unitPriceRub: 10000,
			discountRub: 0,
			quantity: 1,
			stageKind: "stage_1_therapy",
			isCompleted: false,
		},
	],
};

const SAMPLE_TIER: TreatmentPlanTier = {
	id: "optimum",
	tierId: "optimum",
	title: "Оптимум",
	subtitle: "Сбалансированный",
	totalRub: 10000,
	totalKopecks: 1_000_000,
	durationWeeks: 1,
	durationVisits: 1,
	warrantyYears: 3,
	materialsHeadline: "Композит",
	features: [],
	stages: [SAMPLE_STAGE],
};

const SAMPLE_PATIENT: Patient = {
	id: "01960f00-1234-7000-8000-000000000319",
	organizationId: "01960f00-1234-7000-8000-0000000000aa",
	status: "active",
	fullName: "Тестов Иван",
	phone: null,
	birthDate: null,
	gender: "male",
	email: null,
	notes: null,
	balanceRub: 0,
	balanceKopecks: 0,
	familyGroupId: null,
	administrativeProfile: null,
	createdAt: "2026-12-01T10:00:00.000Z",
	updatedAt: "2026-12-01T10:00:00.000Z",
};

function captureIframeWrite(run: () => void): string {
	let captured = "";
	const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
	const fakeIframe = {
		style: { position: "", right: "", bottom: "", width: "", height: "", border: "" },
		title: "",
		onload: null as null | (() => void),
		contentWindow: {
			document: {
				open() {},
				write(html: string) {
					captured = html;
				},
				close() {},
			},
			focus() {},
			print() {},
		},
	};
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			createElement: () => fakeIframe,
			body: {
				appendChild() {},
				contains: () => false,
				removeChild() {},
			},
		},
	});
	try {
		run();
	} finally {
		if (prevDescriptor) Object.defineProperty(globalThis, "document", prevDescriptor);
		else Reflect.deleteProperty(globalThis, "document");
	}
	return captured;
}

describe("Batch319 Phantom Clinic Wave 2B (11 pure files)", () => {
	it("1. ClinicGeneralInfoSection uses neutral scale labels and omits blank legalName without dangling separators", () => {
		for (const preset of ["solo_doctor", "standard_clinic", "network_center"] as const) {
			const html = renderToStaticMarkup(
				React.createElement(ClinicGeneralInfoSection, {
					clinicProfileDraft: {},
					capabilities: { ...SAMPLE_CAPABILITIES, scalePreset: preset },
				}),
			);
			assert.equal(PHANTOM_RE.test(html), false, `${preset}: ${html}`);
			assert.equal(html.includes("· ·"), false, `${preset}: dangling separator`);
			assert.equal(/>\s*·/.test(html), false, `${preset}: leading separator`);
		}
		const customHtml = renderToStaticMarkup(
			React.createElement(ClinicGeneralInfoSection, {
				clinicProfileDraft: { clinicName: "Альфа Дент", legalName: "ООО Альфа" },
				capabilities: SAMPLE_CAPABILITIES,
			}),
		);
		assert.ok(customHtml.includes("Альфа Дент"));
		assert.ok(customHtml.includes("ООО Альфа"));
	});

	it("2. OdontogramPrintHeader omits clinic title div when blank and keeps explicit name", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(OdontogramPrintHeader, {
				isPediatricMode: false,
				clinic: null,
				clinicTimezone: "Europe/Moscow",
				referenceDate: "2026-12-30T10:00:00.000Z",
			}),
		);
		assert.equal(PHANTOM_RE.test(emptyHtml), false);
		assert.equal(emptyHtml.includes("text-base font-black"), false);

		const filledHtml = renderToStaticMarkup(
			React.createElement(OdontogramPrintHeader, {
				isPediatricMode: false,
				clinic: { clinicName: "Клиника Норд" },
				clinicTimezone: "Europe/Moscow",
				referenceDate: "2026-12-30T10:00:00.000Z",
			}),
		);
		assert.ok(filledHtml.includes("Клиника Норд"));
	});

	it("3. applyScalePresetStores omits clinicName when blank and preserves explicit clinicName across all 3 presets", async () => {
		const prevFetch = globalThis.fetch;
		const prevMode = useSettingsStore.getState().clinicMode;
		Reflect.set(globalThis, "fetch", async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
		try {
			for (const preset of ["solo_doctor", "standard_clinic", "network_center"] as const) {
				const emptyUpdates: Array<Record<string, unknown>> = [];
				await applyScalePresetStores(preset, {
					clinicName: "   ",
					setOperationalMode: () => {},
					updateProfile: (patch) => emptyUpdates.push(patch),
					updateSchedule: () => {},
				});
				assert.equal(emptyUpdates.length, 1);
				assert.equal("clinicName" in (emptyUpdates[0] ?? {}), false, `${preset}: must not inject phantom clinicName`);

				const namedUpdates: Array<Record<string, unknown>> = [];
				await applyScalePresetStores(preset, {
					clinicName: "  Моя Клиника  ",
					setOperationalMode: () => {},
					updateProfile: (patch) => namedUpdates.push(patch),
					updateSchedule: () => {},
				});
				assert.equal(namedUpdates[0]?.clinicName, "Моя Клиника", `${preset}: must preserve real clinicName`);
			}
		} finally {
			Reflect.set(globalThis, "fetch", prevFetch);
			useSettingsStore.getState().setClinicMode(prevMode);
		}
	});

	it("4. PatientDocumentsModalsWrapper passes empty clinicName when clinic profile name is missing", () => {
		const docStore = useDocumentStore.getState();
		const html = renderToStaticMarkup(
			React.createElement(PatientDocumentsModalsWrapper, {
				patient: SAMPLE_PATIENT,
				appLogic: {
					dashboard: {
						patients: [SAMPLE_PATIENT],
						clinicSettings: { profile: { clinicName: "" } },
					},
				} as Parameters<typeof PatientDocumentsModalsWrapper>[0]["appLogic"],
				docStore,
				isFastPrintOpen: false,
				setIsFastPrintOpen: () => {},
				fastPrintDocType: "medical_card",
				tabletSignDoc: {
					id: "doc-b319",
					organizationId: SAMPLE_PATIENT.organizationId,
					patientId: SAMPLE_PATIENT.id,
					documentType: "consent",
					status: "draft",
					createdAt: "2026-12-30T10:00:00.000Z",
				} as Parameters<typeof PatientDocumentsModalsWrapper>[0]["tabletSignDoc"],
				setTabletSignDoc: () => {},
				activeIssueDoc: null,
				onTabletSignatureConfirm: async () => {},
			}),
		);
		assert.equal(PHANTOM_RE.test(html), false);
	});

	it("5. TreatmentPlanContractPrint & TreatmentPlanContractClinicPatientInfo omit empty h1 and empty parentheses", () => {
		const html = renderToStaticMarkup(
			React.createElement(TreatmentPlanContractPrint, {
				isOpen: true,
				tier: SAMPLE_TIER,
				stages: [SAMPLE_STAGE],
				patientName: "Тестов Иван",
				patientId: SAMPLE_PATIENT.id,
				doctorFullName: "Врач Тест",
				clinicName: "",
				onClose: () => {},
			}),
		);
		assert.equal(PHANTOM_RE.test(html), false);
		assert.equal(html.includes("<h1"), false);
		assert.equal(html.includes("()"), false);

		const legalOnlyHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanContractClinicPatientInfo, {
				clinicName: "",
				clinicLegalName: "ООО Вега",
				displayContractNumber: "D-2026-319",
				todayRu: "30 декабря 2026",
				qrPayload: "https://example.invalid/qr",
				doctorFullName: "Врач Тест",
				patientName: "Тестов Иван",
				patientId: SAMPLE_PATIENT.id,
				tier: SAMPLE_TIER,
			}),
		);
		assert.ok(legalOnlyHtml.includes("ООО Вега"));
		assert.equal(legalOnlyHtml.includes("()"), false);
	});

	it("6. TreatmentPlanSignatureModalView, SignatureLegalAndConflicts & useSignatureModalLogic use empty defaults cleanly", async () => {
		const viewHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanSignatureModalView, {
				isOpen: true,
				tier: SAMPLE_TIER,
				patientName: "Тестов Иван",
				patientId: SAMPLE_PATIENT.id,
				onClose: () => {},
				onSignedSuccess: () => {},
			}),
		);
		assert.equal(PHANTOM_RE.test(viewHtml), false);
		assert.equal(viewHtml.includes("«»"), false);
		assert.equal(viewHtml.includes("()"), false);
		assert.ok(viewHtml.includes("гарантийные обязательства клиники."));

		const legalEmptyHtml = renderToStaticMarkup(
			React.createElement(SignatureLegalAndConflicts, {
				clinicName: "",
				doctorFullName: "",
				conflicts: [],
				termsAccepted: true,
				setTermsAccepted: () => {},
				errorText: null,
			}),
		);
		assert.equal(legalEmptyHtml.includes("«»"), false);
		assert.equal(legalEmptyHtml.includes("()"), false);

		let capturedLogic: ReturnType<typeof useSignatureModalLogic> | null = null;
		let signedPayload: DigitalSignatureAgreementData | null = null;
		const Probe = () => {
			capturedLogic = useSignatureModalLogic({
				tier: SAMPLE_TIER,
				planId: "01960f00-1234-7000-8000-000000000777",
				patientName: "Тестов Иван",
				patientId: SAMPLE_PATIENT.id,
				onSignedSuccess: (ag) => {
					signedPayload = ag;
				},
			});
			return null;
		};
		renderToStaticMarkup(React.createElement(Probe));
		assert.ok(capturedLogic);
		const prevFetch = globalThis.fetch;
		Reflect.set(globalThis, "fetch", async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
		try {
			await capturedLogic.handleConfirmAgreement();
		} finally {
			Reflect.set(globalThis, "fetch", prevFetch);
		}
		assert.ok(signedPayload, "onSignedSuccess must fire with confirmed planId");
		assert.equal(signedPayload.clinicName, "");
		assert.equal(signedPayload.doctorFullName, "");
	});

	it("7. StudioWarrantyPassportTab & buildStudioWarrantyPassportHtml omit blank clinic header", () => {
		assert.equal(resolveEffectiveWarrantyClinicName(""), "");
		assert.equal(resolveEffectiveWarrantyClinicName("   "), "");
		assert.equal(resolveEffectiveWarrantyClinicName("  Клиника Норд  "), "Клиника Норд");
		const tabHtml = renderToStaticMarkup(
			React.createElement(StudioWarrantyPassportTab, {
				activeTier: SAMPLE_TIER,
				clinicName: "",
			}),
		);
		assert.equal(PHANTOM_RE.test(tabHtml), false);
		assert.equal(tabHtml.includes("· ·"), false);
		const tabNotesHtml = renderToStaticMarkup(
			React.createElement(StudioWarrantyPassportTab, {
				activeTier: { ...SAMPLE_TIER, tierId: "optimum" },
				patientId: SAMPLE_PATIENT.id,
				clinicName: "",
				doctorFullName: "",
			}),
		);
		assert.equal(PHANTOM_RE.test(tabNotesHtml), false);

		const printHtml = buildStudioWarrantyPassportHtml({
			effectiveClinicName: resolveEffectiveWarrantyClinicName(""),
			sanitizedTitle: "Оптимум",
			warrantyYears: 3,
			serviceLifeYears: 10,
			patientName: "Тестов Иван",
			doctorFullName: "Врач Тест",
			certificateNumber: "WAR-319",
			integritySha256: "a".repeat(64),
			materialStandards: [],
		});
		assert.equal(PHANTOM_RE.test(printHtml), false);
		assert.equal(printHtml.includes('<div class="clinic-name">'), false);
	});

	it("8. PatientMemoPrintModal omits blank clinic header without dangling separator", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientMemoPrintModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: "",
				clinicAddress: "",
				clinicPhone: "",
				clinicTimezone: "Europe/Moscow",
				referenceDate: "2026-12-30T10:00:00.000Z",
			}),
		);
		assert.equal(PHANTOM_RE.test(html), false);
		assert.equal(html.includes("font-extrabold text-[12px]"), false);
		assert.equal(html.includes("<div></div>"), false);
	});

	it("9. useVisitCompletion leaves empty clinicName empty (no DENTE phantom)", async () => {
		const prevDashboard = useAppStore.getState().dashboard;
		const prevFetch = globalThis.fetch;
		useAppStore.setState({
			dashboard: {
				clinicSettings: { profile: { clinicName: "" } },
				patients: [],
				appointments: [],
			} as NonNullable<typeof prevDashboard>,
		});
		Reflect.set(globalThis, "fetch", async () =>
			new Response(
				JSON.stringify({
					success: true,
					invoice: {
						id: "01960f00-1234-7000-8000-000000000999",
						invoiceNumber: "INV-319",
						totalAmountRub: 0,
					},
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			),
		);
		let capturedComplete: (() => Promise<ClinicalVisitCompletionResult>) | null = null;
		const Probe = () => {
			const api = useVisitCompletion({
				visitId: "01960f00-1234-7000-8000-000000000320",
				patientId: SAMPLE_PATIENT.id,
				patientName: "Тестов Иван",
				doctorName: "Врач Тест",
			});
			capturedComplete = api.completeVisit;
			return null;
		};
		renderToStaticMarkup(React.createElement(Probe));
		assert.ok(capturedComplete);
		try {
			const result = await capturedComplete();
			assert.equal(PHANTOM_RE.test(result.statusBannerText), false);
			assert.equal(result.statusBannerText.includes("DENTE"), false);
		} finally {
			useAppStore.setState({ dashboard: prevDashboard });
			Reflect.set(globalThis, "fetch", prevFetch);
		}
	});

	it("10. fastPrintDiaryBuilder returns empty clinicName and omits clinic-name div when blank", () => {
		assert.equal(extractClinicRequisites(null).clinicName, "");
		const emptySheet = buildFastPrintDiarySheetHtml({
			activePatient: { fullName: "Тестов Иван" },
			clinicName: "",
			clinicTimezone: "Europe/Moscow",
			referenceDate: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(PHANTOM_RE.test(emptySheet), false);
		assert.equal(emptySheet.includes('<div class="clinic-title">'), false);

		const emptyDiary = captureIframeWrite(() => {
			executeFastPrintClinicalDiary({
				activePatient: { fullName: "Тестов Иван" },
				dashboard: null,
				clinicTimezone: "Europe/Moscow",
				referenceDate: "2026-12-30T10:00:00.000Z",
			});
		});
		assert.equal(PHANTOM_RE.test(emptyDiary), false);
		assert.equal(emptyDiary.includes('<div class="clinic-name">'), false);
	});
});
