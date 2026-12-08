import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import {
	createOrGetPepAgreement,
	fetchDailyEvidenceDigest,
	fetchVisitEvidenceScore,
	preflightDmsRegistryLegal,
	prepareTaxDeductionBatch,
	routeMdlpBatchDisposal,
	VisitNotReadyError,
} from "../medlegalApi";
import {
	buildOrthoHandoverPrintHtml,
	computeZoZppTimer,
	sanitizeClinicalEvidenceItemTitle,
} from "../medlegalCopyHelpers";
import { canAccessMedLegalShield } from "../medlegalSchemas";
import { PatientMedLegalQuickPanel } from "../patient/PatientMedLegalQuickPanel";
import { ReclamationMedLegalActions } from "../patient/ReclamationMedLegalActions";
import { MedLegalShieldStudio } from "../studio/MedLegalShieldStudio";
import { WarrantyClaimsPanel } from "../warranty/WarrantyClaimsPanel";
import { WarrantyDualContourPanel } from "../warranty/WarrantyDualContourPanel";
import { getVisibleSubTabsForSection } from "../../settings-onboarding/shell/types";

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

const BANNED_UI_STRINGS = [
	"043/у",
	"804н",
	"257/у",
	"785н",
	"209н",
	"1051н",
	"425н",
	"789н",
	"54-ФЗ",
	"КНД 1151156",
	"в 1 клик",
	"1-клик",
	"UUID",
	"indexeddb",
	"RAG",
	"ReAct",
];

const SAMPLE_PATIENT: Patient = {
	id: "11111111-1111-4111-8111-111111111111",
	fullName: "Соколова Анна Петровна",
	phone: "+79001234567",
	cardNumber: "D-1042",
	birthDate: "1992-04-12",
	allergies: "Нет",
	notes: "",
	documents: [],
};

describe("MedLegal L2-L6 UI & API 6G Behavioral Suite", () => {
	it("1. Enforces Mandate 8n RBAC: non-solo doctors get 0px noise while solo_doctor & leadership see Shield Studio", () => {
		assert.equal(canAccessMedLegalShield("doctor", "small_clinic"), false);
		assert.equal(canAccessMedLegalShield("assistant", "small_clinic"), false);
		assert.equal(canAccessMedLegalShield("curator", "network_clinic"), false);
		assert.equal(canAccessMedLegalShield("doctor", "solo_doctor"), true);
		assert.equal(canAccessMedLegalShield("owner", "small_clinic"), true);
		assert.equal(canAccessMedLegalShield("head_doctor", "network_clinic"), true);

		const hiddenMarkup = renderToStaticMarkup(
			React.createElement(MedLegalShieldStudio, {
				userRole: "doctor",
				clinicMode: "small_clinic",
			}),
		);
		assert.equal(hiddenMarkup, "");

		const ownerMarkup = renderToStaticMarkup(
			React.createElement(MedLegalShieldStudio, {
				userRole: "owner",
				clinicMode: "small_clinic",
				patients: [{ id: SAMPLE_PATIENT.id, fullName: SAMPLE_PATIENT.fullName }],
			}),
		);
		assert.ok(ownerMarkup.includes('data-testid="medlegal-shield-studio"'));
		assert.ok(ownerMarkup.includes("Юридический щит и проверки"));
		assert.ok(ownerMarkup.includes("Риски смены"));
		assert.ok(ownerMarkup.includes("Сейф и копии"));
		assert.ok(ownerMarkup.includes("Гарантии"));
		assert.ok(ownerMarkup.includes("Налоги и очереди"));
		assert.ok(ownerMarkup.includes("Защита данных"));
		assert.equal(ownerMarkup.includes("ПДн"), false, "R2: no ПДн jargon in studio tabs");

		const dataSubTabs = getVisibleSubTabsForSection("data", {
			role: "owner",
			clinicMode: "small_clinic",
		});
		assert.ok(dataSubTabs.some((t) => t.id === "medlegal"));
	});

	it("2. Renders all Studio tabs & patient/warranty components without 8x/8zg decree codes or dev jargon", () => {
		const studioTabs = [
			"risks",
			"claims_vault",
			"warranties",
			"tax_gateways",
			"compliance_vkk",
		] as const;

		const renderedSnippets: string[] = [];
		for (const tab of studioTabs) {
			renderedSnippets.push(
				renderToStaticMarkup(
					React.createElement(MedLegalShieldStudio, {
						userRole: "head_doctor",
						clinicMode: "small_clinic",
						initialTab: tab,
						patients: [{ id: SAMPLE_PATIENT.id, fullName: SAMPLE_PATIENT.fullName }],
					}),
				),
			);
		}

		renderedSnippets.push(
			renderToStaticMarkup(
				React.createElement(PatientMedLegalQuickPanel, {
					patient: SAMPLE_PATIENT,
					patientDocs: [],
				}),
			),
		);
		renderedSnippets.push(
			renderToStaticMarkup(
				React.createElement(ReclamationMedLegalActions, {
					reclamationId: "22222222-2222-4222-8222-222222222222",
					patientName: SAMPLE_PATIENT.fullName,
					createdAt: "2026-12-01T10:00:00.000Z",
					onMutated: () => {},
				}),
			),
		);
		renderedSnippets.push(
			renderToStaticMarkup(
				React.createElement(WarrantyDualContourPanel, {
					certificateId: null,
					historicalCertificates: [],
				}),
			),
		);
		renderedSnippets.push(
			renderToStaticMarkup(
				React.createElement(WarrantyClaimsPanel, {
					patientId: SAMPLE_PATIENT.id,
				}),
			),
		);

		const combinedHtml = renderedSnippets.join("\n");
		for (const forbidden of BANNED_UI_STRINGS) {
			assert.equal(
				combinedHtml.includes(forbidden),
				false,
				`Forbidden 8x/8zg string found in rendered UI: ${forbidden}`,
			);
		}
		assert.equal(combinedHtml.includes("Windows-1251"), false, "R3: no Windows-1251 encoding jargon in UI");
		assert.equal(
			sanitizeClinicalEvidenceItemTitle("Согласие на обработку ПДн (152-ФЗ)"),
			"Согласие на обработку персональных данных",
		);
		assert.equal(
			sanitizeClinicalEvidenceItemTitle("Согласие о применении ПЭП"),
			"Согласие на электронную подпись",
		);
	});

	it("3. API clients attach Idempotency-Key, parse valid Zod responses, and reject invalid/error payloads", async () => {
		let capturedHeaders: Record<string, string> = {};

		globalThis.fetch = (async (_input, init) => {
			capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
			return new Response(
				JSON.stringify({
					agreement: {
						id: "33333333-3333-4333-8333-333333333333",
						patientId: SAMPLE_PATIENT.id,
						signerRole: "patient",
						trustedPhoneE164: "+79001234567",
						establishedVia: "in_clinic_passport",
						agreementVersion: "v1.0-63fz",
						status: "active",
						createdAt: "2026-12-07T10:00:00.000Z",
					},
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const agreement = await createOrGetPepAgreement({
			patientId: SAMPLE_PATIENT.id,
			signerRole: "patient",
			trustedPhoneE164: "+79001234567",
			establishedVia: "in_clinic_passport",
		});
		assert.equal(agreement.status, "active");
		assert.ok(
			typeof capturedHeaders["idempotency-key"] === "string" &&
				capturedHeaders["idempotency-key"].length >= 32,
			"Expected UUIDv7 Idempotency-Key header on mutation",
		);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ wrongShape: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(
			() => fetchVisitEvidenceScore("44444444-4444-4444-8444-444444444444"),
			/Не удалось проверить полноту документации приёма/,
		);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ error: "VisitNotFound", message: "Визит не найден." }), {
				status: 404,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(
			() => fetchVisitEvidenceScore("44444444-4444-4444-8444-444444444444"),
			VisitNotReadyError,
		);

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					dateYmd: "2026-12-07",
					timeZone: "Europe/Moscow",
					thresholdPercent: 100,
					totalVisitsEvaluated: 1,
					incompleteCount: 1,
					incompleteVisits: [
						{
							visitId: "44444444-4444-4444-8444-444444444444",
							patientId: SAMPLE_PATIENT.id,
							profile: "general_dentistry",
							ageRegime: "adult_18_plus",
							scorePercent: 30,
							missingRequiredCodes: ["pdn_consent"],
							missingRequiredTitlesRu: ["Согласие на обработку данных"],
							refusalOverrideApplied: false,
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const digest = await fetchDailyEvidenceDigest({ thresholdPercent: 100 });
		assert.equal(digest.incompleteCount, 1);
		assert.equal(digest.incompleteVisits[0]?.scorePercent, 30);

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					error: "TaxOfficeCodeMissing",
					message: "Укажите 4-значный код ИФНС",
				}),
				{ status: 409, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		await assert.rejects(
			() =>
				prepareTaxDeductionBatch({
					taxYear: 2026,
					items: [
						{
							patientId: SAMPLE_PATIENT.id,
							paymentIds: ["99999999-9999-4999-8999-999999999999"],
						},
					],
				}),
			/Укажите 4-значный код ИФНС/,
		);

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					routed: {
						outboxId: "55555555-5555-4555-8555-555555555555",
						schemaCode: "10531",
						status: "queued_offline_pending_gateway",
						registrarDeviceId: null,
						offlineHoldReason: "Регистратор выбытия не подключён",
						docNum: "MDLP-1",
						docDate: "07.12.2026",
					},
					dispatchResult: null,
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const mdlp = await routeMdlpBatchDisposal({
			disposalReason: "medical_care",
			items: [{ sgtin: "046000000000010000000000001" }],
		});
		assert.equal(mdlp.routed.status, "queued_offline_pending_gateway");

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					registryId: "66666666-6666-4666-8666-666666666666",
					registryNumber: "DMS-42",
					itemsChecked: 3,
					readyForSubmission: false,
					totalClaimedKopecks: 1500000,
					totalMeeRiskKopecks: 450000,
					defects: [
						{
							itemId: "77777777-7777-4777-8777-777777777777",
							patientFullName: SAMPLE_PATIENT.fullName,
							serviceName: "Эндодонтия зуба 36",
							severity: "blocker",
							code: "DMS_MISSING_IMAGING_PROOF",
							message: "Отсутствует прикреплённый рентген-снимок",
							estimatedMeeRiskKopecks: 450000,
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const preflight = await preflightDmsRegistryLegal(
			"66666666-6666-4666-8666-666666666666",
		);
		assert.equal(preflight.readyForSubmission, false);
		assert.equal(preflight.totalMeeRiskKopecks, 450000);
	});

	it("4. Computes 10-day reclamation countdown and escapes A4 print HTML safely", () => {
		const pastReceived = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
		const overdue = computeZoZppTimer(pastReceived, null, null);
		assert.equal(overdue.isOverdue, true);
		assert.ok(overdue.statusLabel.includes("Просрочено"));

		const futureDeadline = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
		const withinTerm = computeZoZppTimer(null, futureDeadline, null);
		assert.equal(withinTerm.isOverdue, false);

		const html = buildOrthoHandoverPrintHtml(
			{
				id: "88888888-8888-4888-8888-888888888888",
				patientId: SAMPLE_PATIENT.id,
				courseId: "99999999-9999-4999-8999-999999999998",
				handoverType: "clinic_transfer_art32_zozpp",
				reason: "<script>alert(1)</script>Переезд",
				totalCoursePriceKopecks: 10000000,
				totalPaidKopecks: 6000000,
				incurredActualCostKopecks: 4000000,
				doctorEarnedKopecks: 1500000,
				doctorAlreadyPaidKopecks: 0,
				refundDueToPatientKopecks: 2000000,
				patientAdditionalDueKopecks: 0,
				createdAt: "2026-12-07T10:00:00.000Z",
			},
			SAMPLE_PATIENT.fullName,
		);
		assert.equal(html.includes("<script>"), false);
		assert.ok(html.includes("&lt;script&gt;"));
		assert.ok(html.includes("20\u00a0000") || html.includes("20 000"));
	});
});
