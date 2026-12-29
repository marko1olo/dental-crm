import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, DocumentAuditFacts, GeneratedDocument, Patient } from "@dental/shared";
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
});
