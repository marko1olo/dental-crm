import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildSafePublicReviewReplyDraft,
	computeReclamationDeadlines,
	parseStrictNonNegativeRublesToKopecks,
	scrubMedLegalPiiForAi,
	scrubPublicReviewResponse,
	verifyClinicalGuidelineCitations,
	type Patient,
} from "@dental/shared";
import {
	createOrGetPepAgreement,
	downloadJudicialDossierZip,
	exportTaxSubmissionTksZip,
	fetchDailyEvidenceDigest,
	fetchPatientWarrantyCertificates,
	fetchVisitEvidenceScore,
	generateReclamationVkkProtocol,
	issueReclamationMedicalExtract,
	preflightDmsRegistryLegal,
	prepareReclamationPublicReviewReply,
	prepareTaxDeductionBatch,
	routeMdlpBatchDisposal,
	VisitNotReadyError,
} from "../medlegalApi";
import {
	buildFormalResponsePrintHtml,
	buildMedicalExtractPrintHtml,
	buildOrthoHandoverPrintHtml,
	buildVkkAuditPrintHtml,
	buildVkkProtocolPrintHtml,
	computeCountdownHoursLabel,
	computeZoZppTimer,
	formatRuDate,
	formatRuDateTime,
	sanitizeClinicalEvidenceItemTitle,
	validateFormalResponseSubmission,
} from "../medlegalCopyHelpers";
import {
	resolveClinicQuarterKey,
} from "../medlegalW40bHelpers";
import { DiaryRevisionHistoryPanel } from "../chairside/DiaryRevisionHistoryPanel";
import { MedLegalComplianceAndVkkTab } from "../studio/MedLegalComplianceAndVkkTab";
import { MedLegalTaxAndGatewaysTab } from "../studio/MedLegalTaxAndGatewaysTab";
import { MedLegalClaimsAndVaultTab } from "../studio/MedLegalClaimsAndVaultTab";
import { canAccessMedLegalShield } from "../medlegalSchemas";
import { PatientMedLegalQuickPanel } from "../patient/PatientMedLegalQuickPanel";
import { ReclamationMedLegalActions } from "../patient/ReclamationMedLegalActions";
import { ReclamationMedicalExtractForm } from "../patient/ReclamationMedicalExtractForm";
import { ReclamationResponseForm } from "../patient/ReclamationResponseForm";
import { ReclamationVkkProtocolForm } from "../patient/ReclamationVkkProtocolForm";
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
					requestedEmkExtract: true,
					toothNumber: 16,
					onMutated: () => {},
				}),
			),
		);
		renderedSnippets.push(
			renderToStaticMarkup(
				React.createElement(ReclamationVkkProtocolForm, {
					reclamationId: "22222222-2222-4222-8222-222222222222",
					patientName: SAMPLE_PATIENT.fullName,
					domainId: "therapy_endo",
					onDomainIdChange: () => {},
					defaultToothNumber: 16,
					defaultClaimedAmountKopecks: 3_217_000,
					requestedEmkExtract: true,
					onRequestedEmkExtractChange: () => {},
					onClose: () => {},
					onMutated: () => {},
				}),
			),
		);
		renderedSnippets.push(
			renderToStaticMarkup(
				React.createElement(ReclamationMedicalExtractForm, {
					reclamationId: "22222222-2222-4222-8222-222222222222",
					patientName: SAMPLE_PATIENT.fullName,
					onIssued: () => {},
					onClose: () => {},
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

	it("5. W40 VKK protocol & 789n extract API clients, dual timer badges, DLP scrubber, KR whitelist & safe print HTML", async () => {
		let capturedHeaders: Record<string, string> = {};
		let capturedUrl = "";

		globalThis.fetch = (async (input, init) => {
			capturedUrl = String(input);
			capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
			if (capturedUrl.includes("/vkk-protocol")) {
				return new Response(
					JSON.stringify({
						mode: "issued",
						protocolNumber: 4,
						document: {
							id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
							title: "Протокол врачебной комиссии № 4",
							kind: "warranty_service_memo",
						},
						reclamationId: "22222222-2222-4222-8222-222222222222",
						patientId: SAMPLE_PATIENT.id,
						targetTeeth: ["16", "17"],
						icd10Codes: ["K02.1"],
						speakerDoctorId: null,
						speakerDoctorName: "Андреев И.С.",
						votingCommissionMembers: [
							{ name: "Смирнова Н.В.", roleInCommission: "chair" },
							{ name: "Кузнецов О.А.", roleInCommission: "member" },
							{ name: "Соколова Е.И.", roleInCommission: "secretary" },
						],
						votingQuorumCount: 3,
						chronology: [
							{
								visitId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
								visitDateIso: "2026-12-01T10:00:00.000Z",
								status: "completed",
								matchesTargetTeeth: true,
								complaint: "Боль",
								anamnesis: null,
								objectiveStatus: null,
								diagnosis: "Кариес",
								diagnosisIcd10: "K02.1",
								treatmentDescription: "Реставрация 1.6",
								procedures: [],
								imagingCount: 1,
								photosCount: 0,
							},
						],
						financialComparison: {
							claimedAmountKopecks: 3_217_000,
							billedForTargetTeethKopecks: 1_500_000,
							paidForTargetTeethKopecks: 1_500_000,
							totalPatientPaidKopecks: 3_217_000,
							overclaimKopecks: 1_717_000,
							hasOverclaim: true,
						},
						riskPreflight: {
							recommendedStrategy: "settlement_or_rework",
							summaryRu: "Рекомендуется рассмотреть мировое соглашение",
							vulnerableDefects: [
								{
									code: "MISSING_INFORMED_CONSENT",
									severity: "high",
									titleRu: "Нет ИДС",
									recommendationRu: "Проверить подпись",
								},
							],
						},
						guidelines: [
							{
								id: "kr-mz-caries-adult-1021_1",
								rubricatorId: "1021_1",
								titleRu: "Кариес зубов (взрослые)",
								approvedBy: "Минздрав России / СтАР",
								approvedDateRu: "22.01.2026",
								qualityCriteriaRu: ["Сбор жалоб и анамнеза"],
							},
						],
						citationsValid: true,
						citationWarnings: [],
						dlpMaskedCount: 2,
						dlpMaskedCategories: ["fio", "passport"],
						scrubbedAiSummary: "Обезличенный текст",
						protocolText: "Протокол № 4",
						tripleDeadlines: computeReclamationDeadlines({
							receivedAt: "2026-12-01T10:00:00.000Z",
							emkExtractRequested: true,
						}),
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					document: {
						id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
						title: "Выписка из медицинской карты пациента",
						kind: "medical_record_extract",
					},
					extractSha256: "a".repeat(64),
					totalSheetsCount: 3,
					inventoryItems: [{ title: "Хронология посещений", sheetsCount: 2 }],
					visitsCount: 2,
					imagingLinks: [],
					deliveryMethod: "hand_receipt",
					recipientRepresentative: null,
					rpoTrackingNumber: null,
					tripleDeadlines: computeReclamationDeadlines({
						receivedAt: "2026-12-01T10:00:00.000Z",
						emkExtractRequested: true,
						emkExtractIssuedAt: "2026-12-05T10:00:00.000Z",
					}),
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const vkkRes = await generateReclamationVkkProtocol(
			"22222222-2222-4222-8222-222222222222",
			{
				targetTeeth: ["1.6", "1.7"],
				claimedAmountKopecks: 3_217_000,
				requestedEmkExtract: true,
				speakerDoctorName: "Андреев И.С.",
				icd10Codes: ["K02.1"],
				commissionMembers: [
					{ name: "Смирнова Н.В.", roleInCommission: "chair" },
					{ name: "Кузнецов О.А.", roleInCommission: "member" },
					{ name: "Соколова Е.И.", roleInCommission: "secretary" },
				],
			},
		);
		assert.equal(vkkRes.protocolNumber, 4);
		assert.equal(vkkRes.financialComparison.overclaimKopecks, 1_717_000);
		assert.ok(capturedUrl.endsWith("/api/medlegal/reclamations/22222222-2222-4222-8222-222222222222/vkk-protocol"));
		assert.ok(typeof capturedHeaders["idempotency-key"] === "string");

		const vkkHtml = buildVkkProtocolPrintHtml(vkkRes, "<script>xss</script>Анна");
		assert.equal(vkkHtml.includes("<script>"), false);
		assert.ok(vkkHtml.includes("&lt;script&gt;"));
		assert.ok(vkkHtml.includes("Андреев И.С."));
		assert.ok(vkkHtml.includes("кворум: 3"));

		const extractRes = await issueReclamationMedicalExtract(
			"22222222-2222-4222-8222-222222222222",
			{ deliveryMethod: "hand_receipt", includeImagingLinks: true },
		);
		assert.equal(extractRes.totalSheetsCount, 3);
		const extractHtml = buildMedicalExtractPrintHtml(extractRes, "Анна");
		assert.ok(extractHtml.includes("Выписка из медицинской карты пациента"));

		const actionsMarkup = renderToStaticMarkup(
			React.createElement(ReclamationMedLegalActions, {
				reclamationId: "22222222-2222-4222-8222-222222222222",
				patientName: SAMPLE_PATIENT.fullName,
				createdAt: "2026-12-01T10:00:00.000Z",
				requestedEmkExtract: true,
				onMutated: () => {},
			}),
		);
		assert.ok(actionsMarkup.includes("10-дневный срок ответа"));
		assert.ok(actionsMarkup.includes("Выписка карты (30 дн."));
		assert.ok(actionsMarkup.includes("Собрать протокол ВК"));

		const dlp = scrubMedLegalPiiForAi("Паспорт 4510 654321 счет 40817810000000000001");
		assert.equal(dlp.scrubbedText.includes("4510 654321"), false);
		assert.equal(dlp.scrubbedText.includes("40817810000000000001"), false);

		const krCheck = verifyClinicalGuidelineCitations("КР ID 9999_1 от 22.01.2026", ["K02.1"]);
		assert.equal(krCheck.valid, false);

		const reviewScrub = scrubPublicReviewResponse(
			"Уважаемая Ксения Игоревна, 03.12 вам лечили 1.6 и 1.7 (К02.1), сумма 32 170 ₽, карта №4082, звонили вам на 8 (916) 555-00-11 (пульпит).",
			{ knownNames: [SAMPLE_PATIENT.fullName] },
		);
		assert.equal(reviewScrub.isCompliant, false);
		assert.equal(reviewScrub.scrubbedText.includes("Ксения"), false);
		assert.equal(reviewScrub.scrubbedText.includes("03.12"), false);
		assert.equal(reviewScrub.scrubbedText.includes("1.6"), false);
		assert.equal(reviewScrub.scrubbedText.includes("К02.1"), false);
		assert.equal(reviewScrub.scrubbedText.includes("32 170"), false);
		assert.equal(reviewScrub.scrubbedText.includes("4082"), false);
		assert.equal(reviewScrub.scrubbedText.includes("555-00-11"), false);
		assert.equal(reviewScrub.scrubbedText.includes("пульпит"), false);

		const safeDraft = buildSafePublicReviewReplyDraft({ platform: "prodoctorov" });
		assert.equal(scrubPublicReviewResponse(safeDraft).isCompliant, true);

		globalThis.fetch = (async (input, init) => {
			capturedUrl = String(input);
			capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
			return new Response(
				JSON.stringify({
					document: {
						id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
						title: "Безопасный публичный ответ на отзыв",
						kind: "warranty_service_memo",
					},
					platform: "prodoctorov",
					isCompliant: true,
					piiMaskedCount: 0,
					secrecyViolationCount: 0,
					violations: [],
					maskedCategories: [],
					scrubbedText: safeDraft,
					safeTemplateText: safeDraft,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const reviewRes = await prepareReclamationPublicReviewReply(
			"22222222-2222-4222-8222-222222222222",
			{ platform: "prodoctorov", draftText: safeDraft },
		);
		assert.equal(reviewRes.isCompliant, true);
		assert.ok(capturedUrl.endsWith("/api/medlegal/reclamations/22222222-2222-4222-8222-222222222222/public-review-reply"));
		assert.ok(typeof capturedHeaders["idempotency-key"] === "string");
	});

	it("6. Rejects malformed/negative refund inputs cleanly (no silent 0 RUB fallback), formats formal response print HTML & renders isolated response form", () => {
		assert.equal(parseStrictNonNegativeRublesToKopecks("15 000"), 1_500_000);
		assert.equal(parseStrictNonNegativeRublesToKopecks("15\u00A0000,50"), 1_500_050);
		assert.equal(parseStrictNonNegativeRublesToKopecks(""), 0);
		assert.equal(parseStrictNonNegativeRublesToKopecks("-500"), null);
		assert.equal(parseStrictNonNegativeRublesToKopecks("15000 руб"), null);
		assert.equal(parseStrictNonNegativeRublesToKopecks("абв"), null);

		const spacedValid = validateFormalResponseSubmission({
			domainId: "therapy_endo",
			disputeBasis: "quality_defect",
			decision: "partially_satisfied",
			outcomeStatus: "resolved",
			refundRub: "15 000",
			responseText: "Одобрен частичный возврат стоимости реставрации.",
			reworkDoctorHandover: false,
			patientNoShowAct: false,
			rpoTrackingNumber: "",
		});
		assert.equal(spacedValid.ok, true);
		if (spacedValid.ok) {
			assert.equal(spacedValid.payload.refundApprovedKopecks, 1_500_000);
		}

		for (const badRefund of ["-500", "15000 руб", "абв", "10.999"]) {
			const rejected = validateFormalResponseSubmission({
				domainId: "therapy_endo",
				disputeBasis: "quality_defect",
				decision: "satisfied",
				outcomeStatus: "resolved",
				refundRub: badRefund,
				responseText: "Одобрен возврат по претензии пациента.",
				reworkDoctorHandover: false,
				patientNoShowAct: false,
				rpoTrackingNumber: "",
			});
			assert.equal(rejected.ok, false, `Expected '${badRefund}' to be rejected`);
		}

		const formalPrintHtml = buildFormalResponsePrintHtml({
			patientName: "   ",
			responseText: "Мотивированный ответ <script>bad()</script> направлен пациенту.",
			decision: "partially_satisfied",
			refundApprovedKopecks: 1_500_000,
			reworkDoctorHandover: true,
			patientNoShowAct: false,
			rpoTrackingNumber: "10900100000001",
		});
		assert.equal(formalPrintHtml.includes("Пациент клиники"), false);
		assert.ok(formalPrintHtml.includes("<strong>Пациент:</strong> —"));
		assert.ok(formalPrintHtml.includes("15\u00A0000,00\u00A0₽"));
		assert.equal(formalPrintHtml.includes("<script>"), false);
		assert.ok(formalPrintHtml.includes("&lt;script&gt;"));

		const responseMarkup = renderToStaticMarkup(
			React.createElement(ReclamationResponseForm, {
				reclamationId: "22222222-2222-4222-8222-222222222222",
				patientName: SAMPLE_PATIENT.fullName,
				domainId: "therapy_endo",
				onClose: () => {},
				onMutated: () => {},
			}),
		);
		assert.ok(responseMarkup.includes("Официальный ответ пациенту"));
		assert.ok(responseMarkup.includes("Ответ на публичный отзыв"));
		assert.ok(responseMarkup.includes("Зафиксировать ответ"));
		assert.equal(/043\/у|54-ФЗ|804н|UUID|indexeddb|ReAct/i.test(responseMarkup), false);
	});

	it("7. Guards invalid dates without RangeError, formats dates in clinicTimezone, strips raw visitId slice from audit print HTML, and logs schema mismatch", async () => {
		const invalidTimer = computeZoZppTimer("not-a-date", null, null, "Asia/Vladivostok");
		assert.equal(invalidTimer.deadlineLabel, "Не указано");
		assert.equal(invalidTimer.statusLabel, "Дата не распознана");
		assert.equal(invalidTimer.isOverdue, false);

		const invalidDeadlineTimer = computeZoZppTimer("2026-12-01T00:00:00.000Z", "bad-date", null);
		assert.equal(invalidDeadlineTimer.deadlineLabel, "Не указано");

		const invalidCountdown = computeCountdownHoursLabel("broken-deadline", null, "Europe/Moscow");
		assert.equal(invalidCountdown.label, "Срок не распознан");
		assert.equal(invalidCountdown.isOverdue, false);

		// UTC boundary: 2026-12-31T22:30:00Z -> 2027-01-01 08:30 in Vladivostok, 2026-12-31 23:30 in London
		const lateUtc = "2026-12-31T22:30:00.000Z";
		assert.equal(formatRuDate(lateUtc, "Asia/Vladivostok"), "01.01.2027");
		assert.equal(formatRuDate(lateUtc, "Europe/Kaliningrad"), "01.01.2027");
		assert.equal(formatRuDate(lateUtc, "Europe/London"), "31.12.2026");
		assert.ok(formatRuDateTime(lateUtc, "Asia/Vladivostok").includes("01.01.2027"));
		assert.ok(formatRuDateTime(lateUtc, "Europe/London").includes("31.12.2026"));

		const vkkAuditHtml = buildVkkAuditPrintHtml({
			id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
			quarterKey: "2027-Q1",
			auditMode: "commission",
			status: "draft",
			sampledVisitsCount: 1,
			meanEvidenceScore: 80,
			findingsJson: [
				{
					visitId: "abcd1234-5678-4999-8999-000000000000",
					scorePercent: 80,
					missingRequiredTitlesRu: ["Нет подписи"],
				},
			],
			dmsMeeSummaryJson: {},
			correctivePlanJson: [],
			createdAt: lateUtc,
		});
		assert.equal(vkkAuditHtml.includes("abcd1234"), false);
		assert.ok(vkkAuditHtml.includes("Приём № 1"));

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					certificates: [
						{
							id: "12121212-1212-4121-8121-121212121212",
							certificateNumber: "WP-001",
							issuedAt: "2026-12-01T10:00:00.000Z",
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;
		const certs = await fetchPatientWarrantyCertificates(SAMPLE_PATIENT.id);
		assert.equal(certs.length, 1);
		assert.equal(certs[0]?.certificateNumber, "WP-001");

		// Invalid schema payload logs warning and rejects honestly
		const origWarn = console.warn;
		const capturedWarns: string[] = [];
		console.warn = (...args: unknown[]) => {
			capturedWarns.push(args.map(String).join(" "));
		};
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ certificates: [{ bad: true }] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			await assert.rejects(
				() => fetchPatientWarrantyCertificates(SAMPLE_PATIENT.id),
				/Не удалось загрузить паспорта гарантии/,
			);
			assert.ok(capturedWarns.some((line) => line.includes("[medlegalApi]")));
		} finally {
			console.warn = origWarn;
		}
	});

	it("8. Download helpers reject honestly on HTTP error and never swallow failures", async () => {
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ error: "NotFound", message: "Архив не найден." }), {
				status: 404,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(
			() => downloadJudicialDossierZip("11111111-1111-4111-8111-111111111111"),
			/Архив не найден/,
		);
		await assert.rejects(
			() => exportTaxSubmissionTksZip("11111111-1111-4111-8111-111111111111"),
			/Архив не найден/,
		);
	});

	it("9. Removes phantom defaults from VKK protocol, compliance, tax/labeling, claims, and diary panel", () => {
		const vkkFormHtml = renderToStaticMarkup(
			React.createElement(ReclamationVkkProtocolForm, {
				reclamationId: "22222222-2222-4222-8222-222222222222",
				patientName: SAMPLE_PATIENT.fullName,
				domainId: "therapy_endo",
				onDomainIdChange: () => {},
				defaultToothNumber: null,
				requestedEmkExtract: false,
				onRequestedEmkExtractChange: () => {},
				onClose: () => {},
				onMutated: () => {},
			}),
		);
		assert.equal(vkkFormHtml.includes('value="1.6"'), false);
		assert.equal(vkkFormHtml.includes("Главный врач"), false);
		assert.equal(vkkFormHtml.includes("Врач-эксперт"), false);
		assert.equal(vkkFormHtml.includes("Секретарь ВК"), false);
		assert.ok(vkkFormHtml.includes("Добавьте участников комиссии (не менее 3)"));

		const complianceHtml = renderToStaticMarkup(
			React.createElement(MedLegalComplianceAndVkkTab, {
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.equal(complianceHtml.includes("Иванов И.И."), false);

		const taxEmptyPatientsHtml = renderToStaticMarkup(
			React.createElement(MedLegalTaxAndGatewaysTab, {
				patients: [],
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.equal(taxEmptyPatientsHtml.includes("Код карты пациента"), false);
		assert.equal(taxEmptyPatientsHtml.includes("046000000000010000000000001"), false);
		assert.equal(taxEmptyPatientsHtml.includes("LOT-2026-01"), false);

		const claimsEmptyPatientsHtml = renderToStaticMarkup(
			React.createElement(MedLegalClaimsAndVaultTab, {
				patients: [],
			}),
		);
		assert.equal(claimsEmptyPatientsHtml.includes("код карты"), false);
		assert.ok(claimsEmptyPatientsHtml.includes("Пациенты ещё не загружены"));

		const quickHtml = renderToStaticMarkup(
			React.createElement(PatientMedLegalQuickPanel, {
				patient: SAMPLE_PATIENT,
				patientDocs: [],
			}),
		);
		assert.equal(quickHtml.includes('value="180000"'), false);
		assert.equal(quickHtml.includes('value="120000"'), false);
		assert.equal(quickHtml.includes('value="85000"'), false);
		assert.equal(quickHtml.includes('value="35000"'), false);

		const diaryHtml = renderToStaticMarkup(
			React.createElement(DiaryRevisionHistoryPanel, {
				diaryId: "33333333-3333-4333-8333-333333333333",
			}),
		);
		assert.ok(diaryHtml.includes("История изменений"));

		const expectedQuarter = resolveClinicQuarterKey(new Date(), "Asia/Vladivostok");
		assert.match(expectedQuarter, /^\d{4}-Q[1-4]$/);
	});
});
