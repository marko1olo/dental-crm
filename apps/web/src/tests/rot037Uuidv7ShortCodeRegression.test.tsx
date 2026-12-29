import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, DocumentAuditFacts, GeneratedDocument, Patient } from "@dental/shared";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { emptyClinicProfileDraft } from "../appHelpers/clinicProfileHelpers";
import { emptyVisitNoteForm } from "../utils/draftDefaults";
import { useAppStore } from "../store/appStore";
import { useDocumentStore } from "../store/documentStore";
import { proposalToPricelistItem } from "../components/catalog/pricelist/servicePricelist/unstructuredProposalConverter";
import { createVisitInvoiceInApi } from "../components/visit/completionModules/visitInvoiceCreationService";
import { useDocumentMedicalCardValues } from "../hooks/domains/documents/derived/useDocumentMedicalCardValues";
import { usePatientIntakeLogic } from "../hooks/domains/usePatientIntakeLogic";
import { buildModalOrchestratorContext } from "../app/orchestratorModules/orchestratorShared";
import { renderImagingAndLabSurface } from "../app/orchestratorModules/renderImagingAndLabSurface";
import { CopilotTextMessage } from "../components/copilot/message/CopilotTextMessage";
import { getCurrentCopilotUiContext } from "../components/copilot/contextSync/contextStoreReader";
import { humanizeArg } from "../components/copilot/actionConfirm/actionConfirmDiff";
import { processSbpPayment } from "../components/portal/patientCabinet/engine/patientCabinetSbpEngine";
import { PATIENT_CABINET_PRESET_ALEXEY } from "../components/portal/patientCabinet/patientCabinetPresets";
import { LabAttachHeader } from "../components/lab/LabAttachScanModal";
import { MobileSheetHeader } from "../components/lab/mobile/statusSheetModules/MobileSheetHeader";
import { TimelineHeader } from "../components/lab/timelineModules/TimelineHeader";
import {
	createReclamationPrompt,
	createRepeatFittingPrompt,
	createTechnicianCommentPrompt,
} from "../components/lab/ordersView/hooks/useLabOrderDialogs";
import { GuestLabPortalHeader } from "../components/lab/guestPortal/GuestLabPortalHeader";
import { GuestLabPortalCourierWaybill } from "../components/lab/guestPortal/GuestLabPortalCourierWaybill";
import type { DentalLabOrderData } from "../components/lab/labMath";
import { LabOrderCardItem } from "../components/patients/LabOrderCardItem";
import { MobilePatientFinanceTab } from "../components/patients/mobileProfile/MobilePatientFinanceTab";
import { normalizeAppointmentLabItems } from "../components/schedule/AppointmentModalLabSection";
import { MobileDocumentMiniBlankCard } from "../components/documents/mobile/MobileDocumentMiniBlankCard";
import { DocumentAuditClinicalLinksSection } from "../components/documents/tabs/auditFacts/DocumentAuditClinicalLinksSection";
import { useTaxPaymentsMapper } from "../components/documents/catalog/useTaxPaymentsMapper";
import { useDocumentsStudioModel } from "../components/documents/hooks/useDocumentsStudioModel";
import { useWarrantyCertificateBuild } from "../components/warranty/warrantyPassport/hooks/useWarrantyCertificateBuild";
import { generatePatientTaxCertificate1151156 } from "../components/portal/patientCabinet/documents/documentsTaxCertificate";
import type { PatientPersonalCabinetData } from "../components/portal/patientCabinet/patientCabinetEngine";
import { RadiologyModule } from "../components/radiology/RadiologyModule";

const UUID_V7_A = "01a21400-0000-7000-8000-00000000aa11";
const UUID_V7_B = "01a21400-0000-7000-8000-00000000bb22";

function makeLabOrder(id: string): DentalLabOrderData {
	return {
		id,
		patientId: id,
		patientName: "Тестовый Пациент",
		toothFdi: "16",
		status: "in_progress",
		createdAt: "2026-12-20T10:00:00.000Z",
	};
}

function makeCabinetData(patientId: string): PatientPersonalCabinetData {
	return {
		patientId,
		fullName: "Тестовый Пациент",
		phone: "",
		loyaltyBonusBalance: 0,
		loyaltyTierRu: "Базовый",
		cashbackEarnedRub: 0,
		invoices: [],
		appointments: [],
		treatmentPlans: [],
		warranties: [],
		consents: [],
		clinicInfo: {
			nameRu: "Тестовая клиника",
			timezone: "Europe/Moscow",
		},
	};
}

describe("ROT-037 — 2-UUIDv7 Same-Prefix Short Entity Code Regression Suite", () => {
	it("lab headers, attach modal header, and prompt titles produce distinct codes for same-ms UUIDv7 orders", () => {
		const orderA = makeLabOrder(UUID_V7_A);
		const orderB = makeLabOrder(UUID_V7_B);

		const attachA = renderToStaticMarkup(<LabAttachHeader order={orderA} onClose={() => {}} />);
		const attachB = renderToStaticMarkup(<LabAttachHeader order={orderB} onClose={() => {}} />);
		assert.ok(attachA.includes("Наряд #0000AA11"));
		assert.ok(attachB.includes("Наряд #0000BB22"));
		assert.equal(attachA.includes("01A214"), false);
		assert.equal(attachA.includes("01a214"), false);

		const attachEmpty = renderToStaticMarkup(
			<LabAttachHeader order={{ ...orderA, id: undefined }} onClose={() => {}} />,
		);
		assert.equal(attachEmpty.includes("Наряд #"), false);

		const sheetA = renderToStaticMarkup(<MobileSheetHeader order={orderA} onClose={() => {}} />);
		const sheetB = renderToStaticMarkup(<MobileSheetHeader order={orderB} onClose={() => {}} />);
		assert.ok(sheetA.includes("#0000AA11"));
		assert.ok(sheetB.includes("#0000BB22"));

		const timelineA = renderToStaticMarkup(
			<TimelineHeader order={orderA} collision={{ hasCollision: false }} />,
		);
		const timelineB = renderToStaticMarkup(
			<TimelineHeader order={orderB} collision={{ hasCollision: false }} />,
		);
		assert.ok(timelineA.includes("#0000AA11"));
		assert.ok(timelineB.includes("#0000BB22"));

		for (const factory of [
			createTechnicianCommentPrompt,
			createRepeatFittingPrompt,
			createReclamationPrompt,
		]) {
			const promptA = factory(orderA, () => {});
			const promptB = factory(orderB, () => {});
			assert.notEqual(promptA.title, promptB.title);
			assert.ok(promptA.title.includes("#0000AA11"));
			assert.ok(promptB.title.includes("#0000BB22"));
		}

		const guestBase = {
			toothFdi: "16",
			status: "sent" as const,
			createdAt: "2026-12-20T10:00:00.000Z",
		};
		const guestHeadA = renderToStaticMarkup(
			<GuestLabPortalHeader order={{ ...guestBase, id: UUID_V7_A }} />,
		);
		const guestHeadB = renderToStaticMarkup(
			<GuestLabPortalHeader order={{ ...guestBase, id: UUID_V7_B }} />,
		);
		assert.ok(guestHeadA.includes("Заказ № 0000AA11"));
		assert.ok(guestHeadB.includes("Заказ № 0000BB22"));

		const waybillA = renderToStaticMarkup(
			<GuestLabPortalCourierWaybill
				order={{ ...guestBase, id: UUID_V7_A }}
				showWaybill={true}
				onToggleWaybill={() => {}}
			/>,
		);
		const waybillB = renderToStaticMarkup(
			<GuestLabPortalCourierWaybill
				order={{ ...guestBase, id: UUID_V7_B }}
				showWaybill={true}
				onToggleWaybill={() => {}}
			/>,
		);
		assert.ok(waybillA.includes("Заказ № 0000AA11"));
		assert.ok(waybillB.includes("Заказ № 0000BB22"));
		assert.ok(waybillA.includes("ЗТЛ-2612-00AA11") || waybillA.includes("00AA11"));
		assert.ok(waybillB.includes("ЗТЛ-2612-00BB22") || waybillB.includes("00BB22"));
		assert.equal(waybillA.includes("01A214"), false);
	});

	it("patient lab card, mobile finance tab, and schedule lab normalizer distinguish same-ms UUIDv7 IDs", () => {
		const cardA = renderToStaticMarkup(
			<LabOrderCardItem
				order={{
					id: UUID_V7_A,
					patientId: UUID_V7_A,
					secureToken: "tok-a",
					status: "sent",
					createdAt: "2026-12-20T10:00:00.000Z",
				}}
			/>,
		);
		const cardB = renderToStaticMarkup(
			<LabOrderCardItem
				order={{
					id: UUID_V7_B,
					patientId: UUID_V7_B,
					secureToken: "tok-b",
					status: "sent",
					createdAt: "2026-12-20T10:00:00.000Z",
				}}
			/>,
		);
		assert.ok(cardA.includes("#00AA11"));
		assert.ok(cardB.includes("#00BB22"));

		const patient: Patient = {
			id: UUID_V7_A,
			organizationId: "org-1",
			fullName: "Тест Пациент",
			phone: "",
		};
		const finHtml = renderToStaticMarkup(
			<MobilePatientFinanceTab
				patient={patient}
				patientInvoices={[
					{ id: UUID_V7_A, status: "unpaid", totalAmountRub: 1000, createdAt: "2026-12-20T10:00:00.000Z" },
					{ id: UUID_V7_B, status: "paid", totalAmountRub: 2000, createdAt: "2026-12-20T10:00:00.000Z" },
				]}
				balanceRub={0}
				money={(v) => `${v} ₽`}
			/>,
		);
		assert.ok(finHtml.includes("Счёт № 0000AA11"));
		assert.ok(finHtml.includes("Счёт № 0000BB22"));
		assert.equal(finHtml.includes("01a21400"), false);

		const appt: Appointment = {
			id: "appt-1",
			organizationId: "org-1",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			patientId: UUID_V7_A,
			status: "planned",
			startsAt: "2026-12-20T10:00:00.000Z",
			endsAt: "2026-12-20T11:00:00.000Z",
			reason: "Примерка",
			comment: null,
		};
		const normalized = normalizeAppointmentLabItems(
			appt,
			[
				{ id: UUID_V7_A, patientId: UUID_V7_A, status: "in_progress", toothFdi: "16" },
				{ id: UUID_V7_B, patientId: UUID_V7_A, status: "in_progress", toothFdi: "26" },
			],
			new Date("2026-12-20T10:00:00.000Z"),
		);
		assert.equal(normalized.length, 2);
		assert.equal(normalized[0]?.orderNumber, "0000AA11");
		assert.equal(normalized[1]?.orderNumber, "0000BB22");
	});

	it("documents, tax certificate, warranty build, and radiology module distinguish same-ms UUIDv7 IDs", () => {
		const docBase: Omit<GeneratedDocument, "id"> = {
			organizationId: "org-1",
			patientId: UUID_V7_A,
			kind: "completed_works_act",
			title: "Акт",
			status: "issued",
			createdAt: "2026-12-20T10:00:00.000Z",
		};
		const docCardA = renderToStaticMarkup(
			<MobileDocumentMiniBlankCard
				document={{ ...docBase, id: UUID_V7_A }}
				docLabel="Акт"
				isEds={false}
				formatRub={(v) => String(v ?? 0)}
				formatDate={() => "20.12.2026"}
			/>,
		);
		const docCardB = renderToStaticMarkup(
			<MobileDocumentMiniBlankCard
				document={{ ...docBase, id: UUID_V7_B }}
				docLabel="Акт"
				isEds={false}
				formatRub={(v) => String(v ?? 0)}
				formatDate={() => "20.12.2026"}
			/>,
		);
		assert.ok(docCardA.includes("№ 0000AA11"));
		assert.ok(docCardB.includes("№ 0000BB22"));

		const auditFactsBase: DocumentAuditFacts = {
			status: "issued",
			organizationId: "org-1",
			patientId: UUID_V7_A,
			visitId: null,
			kind: "completed_works_act",
			title: "Акт",
			issuedAt: "2026-12-20T10:00:00.000Z",
			documentId: UUID_V7_A,
			signatureAttestation: null,
			voidAttestation: null,
			releaseJournalEntry: null,
			issuedByUserId: null,
			generatedAt: "2026-12-20T10:00:00.000Z",
			snapshotSha256: null,
			snapshotCreatedAt: null,
			immutableSnapshotReady: false,
			canPreviewHtml: true,
			canDownloadHtml: true,
			canExportPdf: false,
			canExportFnsXml: false,
			htmlPreviewUrl: "/api/documents/preview",
			htmlDownloadUrl: null,
			pdfDownloadUrl: null,
			taxXmlDownloadUrl: null,
			taxXmlSourceSnapshotSha256: null,
			taxXmlSnapshotSha256: null,
			taxXmlSnapshotCreatedAt: null,
			taxXmlOfficialValidationStatus: "not_applicable",
			taxXmlOfficialValidationNote: null,
			sourceStatus: "official_form",
			sourceAuthority: "Минздрав России",
			sourceReference: "Бланк",
			sourceNote: "",
			sourceCheckedAt: "2026-12-20T10:00:00.000Z",
			sourceUrls: [],
			blockers: [],
			warnings: [],
		};
		const auditFactsA: DocumentAuditFacts & { treatmentPlanId: string } = {
			...auditFactsBase,
			visitId: UUID_V7_A,
			treatmentPlanId: UUID_V7_A,
		};
		const auditFactsB: DocumentAuditFacts & { treatmentPlanId: string } = {
			...auditFactsBase,
			visitId: UUID_V7_B,
			treatmentPlanId: UUID_V7_B,
		};
		const auditA = renderToStaticMarkup(<DocumentAuditClinicalLinksSection facts={auditFactsA} />);
		const auditB = renderToStaticMarkup(<DocumentAuditClinicalLinksSection facts={auditFactsB} />);
		assert.ok(auditA.includes("Клинический приём № 0000AA11"));
		assert.ok(auditB.includes("Клинический приём № 0000BB22"));
		assert.ok(auditA.includes("План лечения № 0000AA11"));
		assert.ok(auditB.includes("План лечения № 0000BB22"));

		const taxHtmlA = generatePatientTaxCertificate1151156(makeCabinetData(UUID_V7_A), 2026);
		const taxHtmlB = generatePatientTaxCertificate1151156(makeCabinetData(UUID_V7_B), 2026);
		assert.ok(taxHtmlA.includes("0000AA11"));
		assert.ok(taxHtmlB.includes("0000BB22"));
		assert.equal(taxHtmlA.includes("01A21400"), false);

		const radA = renderToStaticMarkup(<RadiologyModule patient={{ id: UUID_V7_A, fullName: "Тест" }} />);
		const radB = renderToStaticMarkup(<RadiologyModule patient={{ id: UUID_V7_B, fullName: "Тест" }} />);
		assert.ok(radA.includes("МК-0000AA11"));
		assert.ok(radB.includes("МК-0000BB22"));

		let capturedTaxReceiptA = "";
		let capturedTaxReceiptB = "";
		function TaxMapperProbe() {
			const mapped = useTaxPaymentsMapper([
				{ id: UUID_V7_A, amountKopecks: 150000, paidAt: "2026-12-20T10:00:00.000Z" },
				{ id: UUID_V7_B, amountKopecks: 250000, paidAt: "2026-12-20T10:00:00.000Z" },
			]);
			capturedTaxReceiptA = mapped?.[0]?.receiptNumber ?? "";
			capturedTaxReceiptB = mapped?.[1]?.receiptNumber ?? "";
			return null;
		}
		renderToStaticMarkup(<TaxMapperProbe />);
		assert.equal(capturedTaxReceiptA, "ПЛ-0000AA11");
		assert.equal(capturedTaxReceiptB, "ПЛ-0000BB22");

		const capturedCards: string[] = [];
		function WarrantyBuildProbe({ patientId }: { readonly patientId: string }) {
			const res = useWarrantyCertificateBuild({
				patient: { id: patientId, fullName: "Тест" },
				items: [],
				attachedStatus: false,
				remediations: [],
			});
			capturedCards.push(res.certificateData.patient.cardNumber);
			return null;
		}
		renderToStaticMarkup(<WarrantyBuildProbe patientId={UUID_V7_A} />);
		renderToStaticMarkup(<WarrantyBuildProbe patientId={UUID_V7_B} />);
		assert.deepEqual(capturedCards, ["МК-00AA11", "МК-00BB22"]);

		const capturedDocNums: string[] = [];
		function StudioModelProbe({ patientId }: { readonly patientId: string }) {
			const res = useDocumentsStudioModel({
				activePackage: "informed_consent",
				activeConsentSubKind: "therapy",
				taxYear: 2026,
				isDemo: false,
				effectivePatientId: patientId,
			});
			capturedDocNums.push(res.legalContext.documentNumber);
			return null;
		}
		renderToStaticMarkup(<StudioModelProbe patientId={UUID_V7_A} />);
		renderToStaticMarkup(<StudioModelProbe patientId={UUID_V7_B} />);
		assert.notEqual(capturedDocNums[0], capturedDocNums[1]);
		assert.ok(capturedDocNums[0]?.endsWith("/00AA11"));
		assert.ok(capturedDocNums[1]?.endsWith("/00BB22"));
	});

	it("covers final 9 web UUIDv7 short-code sites (pricelist, visit invoice, medical card, intake, RVG, copilot, SBP)", async () => {
		const year = getClinicTodayYmd("Europe/Moscow").slice(0, 4);

		// 1. unstructuredProposalConverter: same-ms UUIDv7 suffixes must not collide
		const generatedIds = new Set<string>();
		for (let i = 0; i < 10; i += 1) {
			const item = proposalToPricelistItem({
				rawLine: "Кариес 3500",
				commercialTitle: "Лечение кариеса",
				detectedCode: "A16.07.002",
				detectedCode804n: "A16.07.002",
				suggestedCategory: "therapy",
				suggestedSpecialty: "therapist",
				priceRub: 3500,
				confidence: "exact_code",
			});
			const suffix = item.id.split("-").at(-1) ?? "";
			assert.equal(suffix.length, 8);
			generatedIds.add(suffix);
		}
		assert.equal(generatedIds.size, 10, "proposalToPricelistItem must generate distinct trailing UUIDv7 suffixes");

		// 2. visitInvoiceCreationService: fallback invoice number from trailing UUIDv7 bytes
		const originalFetch = globalThis.fetch;
		try {
			const makeStubFetch = (invoiceId: string): typeof fetch =>
				async () =>
					new Response(
						JSON.stringify({
							success: true,
							invoice: { id: invoiceId, totalAmountRub: 4500, status: "issued" },
						}),
						{ status: 201, headers: { "Content-Type": "application/json" } },
					);
			const visitResult = {
				visitId: UUID_V7_A,
				invoiceId: "",
				receiptNumber: "",
				patientId: UUID_V7_A,
				patientName: "Тест",
				doctorName: "Врач",
				totalGrossRub: 4500,
				totalDiscountRub: 0,
				totalNetRub: 4500,
				totalNetKop: 450000,
				items: [],
				status: "ready_for_payment" as const,
				statusBannerText: "Готово",
				sbpQrUrl: "",
				sbpQrPayload: "",
				form043uSaved: true,
				completedAtIso: "2026-12-20T10:00:00.000Z",
			};
			globalThis.fetch = makeStubFetch(UUID_V7_A);
			const invA = await createVisitInvoiceInApi({
				effectiveVisitId: UUID_V7_A,
				effectivePatientId: UUID_V7_A,
				result: visitResult,
			});
			globalThis.fetch = makeStubFetch(UUID_V7_B);
			const invB = await createVisitInvoiceInApi({
				effectiveVisitId: UUID_V7_B,
				effectivePatientId: UUID_V7_B,
				result: visitResult,
			});
			assert.equal(invA.invoiceNumber, "СЧ-0000AA11");
			assert.equal(invB.invoiceNumber, "СЧ-0000BB22");
			assert.equal(invA.invoiceNumber.includes("01A21400"), false);
		} finally {
			globalThis.fetch = originalFetch;
		}

		// 3. useDocumentMedicalCardValues & 4. usePatientIntakeLogic
		const docState = useDocumentStore.getState();
		const clinicProfile = { ...emptyClinicProfileDraft(), clinicName: "Тест Клиника" };
		const patientA: Patient = { id: UUID_V7_A, organizationId: "org-1", fullName: "Тест А", phone: "" };
		const patientB: Patient = { id: UUID_V7_B, organizationId: "org-1", fullName: "Тест Б", phone: "" };
		const cardNumsDerived: string[] = [];
		function DerivedCardProbe({ patient }: { readonly patient: Patient }) {
			const h = useDocumentMedicalCardValues({
				dashboard: null,
				documentPatient: patient,
				activeAppointment: null,
				activeDoctor: null,
				visitNoteForm: emptyVisitNoteForm,
				clinicProfileDraft: clinicProfile,
				documentState: docState,
				clinicalToothRowsValue: () => [],
			});
			cardNumsDerived.push(h.dentalMedicalCard043uPayloadValue().patient.medicalCardNumber ?? "");
			return null;
		}
		renderToStaticMarkup(<DerivedCardProbe patient={patientA} />);
		renderToStaticMarkup(<DerivedCardProbe patient={patientB} />);
		assert.deepEqual(cardNumsDerived, [`МК-${year}-0000AA11`, `МК-${year}-0000BB22`]);

		const cardNumsIntake: string[] = [];
		function IntakeCardProbe({ patient }: { readonly patient: Patient }) {
			const h = usePatientIntakeLogic({
				documentPatient: patient,
				documentPatientMatchesActiveVisit: false,
				dashboard: null,
				documentLocalPersistenceOrganizationId: "org-1",
				clinicProfileDraft: clinicProfile,
				activeDoctor: { fullName: "Доктор Тест" },
				activeAppointment: null,
				visitNoteForm: emptyVisitNoteForm,
				clinicalToothRowsValue: () => [],
			});
			cardNumsIntake.push(h.dentalMedicalCard043uPayloadValue().patient.medicalCardNumber ?? "");
			return null;
		}
		renderToStaticMarkup(<IntakeCardProbe patient={patientA} />);
		renderToStaticMarkup(<IntakeCardProbe patient={patientB} />);
		assert.deepEqual(cardNumsIntake, [`МК-${year}-0000AA11`, `МК-${year}-0000BB22`]);

		// 5. renderImagingAndLabSurface (rvg_capture patientCardNumber)
		const makeRvgCtx = (patientId: string | undefined) =>
			buildModalOrchestratorContext({
				effectiveSurface: { kind: "rvg_capture" },
				resolvedPatientId: patientId,
				resolvedPatient: undefined,
				resolvedPatientName: "Тест",
				doctorName: "Врач",
				clinicName: "Клиника",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 1,
				handleClose: () => {},
				openSurface: () => {},
			});
		const rvgA = renderImagingAndLabSurface(makeRvgCtx(UUID_V7_A));
		const rvgB = renderImagingAndLabSurface(makeRvgCtx(UUID_V7_B));
		const rvgEmpty = renderImagingAndLabSurface(makeRvgCtx("   "));
		assert.ok(React.isValidElement<Record<string, unknown>>(rvgA));
		assert.ok(React.isValidElement<Record<string, unknown>>(rvgB));
		assert.ok(React.isValidElement<Record<string, unknown>>(rvgEmpty));
		assert.equal(rvgA.props.patientCardNumber, "ЭМК №0000AA11");
		assert.equal(rvgB.props.patientCardNumber, "ЭМК №0000BB22");
		assert.equal(rvgEmpty.props.patientCardNumber, undefined);

		// 6. CopilotTextMessage
		const msgA = renderToStaticMarkup(
			<CopilotTextMessage
				message={{
					kind: "text",
					role: "user",
					text: `[UI Context: View='odontogram', PatientId='${UUID_V7_A}', ActiveTooth=null, ActiveDoctor=null]\nПроверка`,
				}}
			/>,
		);
		const msgB = renderToStaticMarkup(
			<CopilotTextMessage
				message={{
					kind: "text",
					role: "user",
					text: `[UI Context: View='odontogram', PatientId='${UUID_V7_B}', ActiveTooth=null, ActiveDoctor=null]\nПроверка`,
				}}
			/>,
		);
		assert.ok(msgA.includes("#00AA11"));
		assert.ok(msgB.includes("#00BB22"));
		assert.equal(msgA.includes("01a214"), false);

		// 7. contextStoreReader (todayScheduleSummary)
		const prevAppState = useAppStore.getState();
		try {
			const nowIso = new Date().toISOString();
			useAppStore.setState({
				dashboard: {
					clinicSettings: {
						profile: { timezone: "Europe/Moscow" },
					},
					patients: [],
					appointments: [
						{
							id: "appt-a",
							organizationId: "org-1",
							doctorUserId: "doc-1",
							chairId: "chair-1",
							patientId: UUID_V7_A,
							status: "planned",
							startsAt: nowIso,
							endsAt: nowIso,
							reason: null,
							comment: null,
						},
						{
							id: "appt-b",
							organizationId: "org-1",
							doctorUserId: "doc-1",
							chairId: "chair-1",
							patientId: UUID_V7_B,
							status: "planned",
							startsAt: nowIso,
							endsAt: nowIso,
							reason: null,
							comment: null,
						},
					],
				} as typeof prevAppState.dashboard,
			});
			const ctx = getCurrentCopilotUiContext();
			assert.ok(ctx.todayScheduleSummary?.includes("#0000AA11"));
			assert.ok(ctx.todayScheduleSummary?.includes("#0000BB22"));
			assert.equal(ctx.todayScheduleSummary?.includes("01a21400"), false);
		} finally {
			useAppStore.setState({ dashboard: prevAppState.dashboard });
		}

		// 8. humanizeArg (no timestamp collision and no ellipsis)
		const argA = humanizeArg("patient_id", UUID_V7_A, {});
		const argB = humanizeArg("patient_id", UUID_V7_B, {});
		assert.equal(argA.text, "0000AA11");
		assert.equal(argB.text, "0000BB22");
		assert.equal(argA.text.includes("..."), false);

		// 9. processSbpPayment (UUIDv7, hex-only tails, and numeric transaction ID)
		const baseInvoice = PATIENT_CABINET_PRESET_ALEXEY.invoices[0];
		assert.ok(baseInvoice);
		const paidA = processSbpPayment({ ...baseInvoice, id: UUID_V7_A });
		const paidB = processSbpPayment({ ...baseInvoice, id: UUID_V7_B });
		assert.equal(paidA.fiscalReceiptNumber, "ФД-00AA11");
		assert.equal(paidB.fiscalReceiptNumber, "ФД-00BB22");

		const paidHexA = processSbpPayment({ ...baseInvoice, id: "01a21400-0000-7000-8000-000000aaaaaa" });
		const paidHexB = processSbpPayment({ ...baseInvoice, id: "01a21400-0000-7000-8000-000000bbbbbb" });
		assert.equal(paidHexA.fiscalReceiptNumber, "ФД-AAAAAA");
		assert.equal(paidHexB.fiscalReceiptNumber, "ФД-BBBBBB");

		const paidTx = processSbpPayment(baseInvoice, "tx-98241");
		assert.equal(paidTx.fiscalReceiptNumber, "ФД-098241");
	});
});
