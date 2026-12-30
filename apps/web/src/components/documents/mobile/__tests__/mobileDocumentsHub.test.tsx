import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "../../../../../testCssStub.mjs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GeneratedDocument, Patient } from "@dental/shared";
import { MobileDocumentsHub } from "../MobileDocumentsHub";
import { MobileDocumentItemCard } from "../MobileDocumentItemCard";
import { MobileDocumentPreviewSheet } from "../MobileDocumentPreviewSheet";
import {
	formatDocumentsShortDate,
	resolveDocumentsClinicTimezone,
} from "../../../../documentsView/useDocumentsViewController";

const mockDocuments: GeneratedDocument[] = [
	{
		id: "doc-1111-2222-3333-444455556666",
		organizationId: "org-1111-2222-3333-444455556666",
		patientId: "pat-1111-2222-3333-444455556666",
		visitId: null,
		kind: "paid_medical_services_contract",
		title: "Договор на оказание медицинских услуг",
		status: "issued",
		issuedAt: "2026-03-24T10:00:00.000Z",
		totalAmountRub: 12500,
		doctorSignedAt: "2026-03-24T10:05:00.000Z",
		doctorCertSubject: "Иванов И.И. (Врач-стоматолог)",
	},
	{
		id: "doc-2222-3333-4444-555566667777",
		organizationId: "org-1111-2222-3333-444455556666",
		patientId: "pat-1111-2222-3333-444455556666",
		visitId: null,
		kind: "informed_consent",
		title: "Информированное добровольное согласие (1051н)",
		status: "draft",
		issuedAt: null,
		totalAmountRub: null,
	},
	{
		id: "doc-3333-4444-5555-666677778888",
		organizationId: "org-1111-2222-3333-444455556666",
		patientId: "pat-1111-2222-3333-444455556666",
		visitId: null,
		kind: "completed_works_act",
		title: "Акт выполненных работ",
		status: "issued",
		issuedAt: "2026-03-24T11:30:00.000Z",
		totalAmountRub: 4800,
	},
	{
		id: "doc-4444-5555-6666-777788889999",
		organizationId: "org-1111-2222-3333-444455556666",
		patientId: "pat-1111-2222-3333-444455556666",
		visitId: null,
		kind: "tax_deduction_certificate",
		title: "Справка об оплате медицинских услуг (ФНС)",
		status: "issued",
		issuedAt: "2026-03-24T12:00:00.000Z",
		totalAmountRub: 17300,
		taxYear: 2025,
	},
];

const activeMockPatient: Patient = {
	id: "pat-1111-2222-3333-444455556666",
	organizationId: "org-1111-2222-3333-444455556666",
	status: "active",
	fullName: "Смирнов Алексей Петрович",
	birthDate: null,
	gender: null,
	phone: "+7 999 123-45-67",
	email: null,
	notes: null,
	administrativeProfile: null,
	balanceRub: 0,
	balanceKopecks: 0,
	createdAt: "2026-01-01T00:00:00Z",
	updatedAt: "2026-01-01T00:00:00Z",
};

describe("MobileDocumentsHub & Share Sheet (Apple HIG 390x844)", () => {
	it("renders mobile hub with grouped cards, status badges and category chips", () => {
		const html = renderToStaticMarkup(
			<MobileDocumentsHub
				documents={mockDocuments}
				activePatient={activeMockPatient}
				onDownloadPdf={() => {}}
				onOpenHtml={() => {}}
				onOpenA4PrintPreview={() => {}}
				onOpenSickLeaveEln={() => {}}
				onOpenLatestDocument={() => {}}
				onOpenAutoclaveLog={() => {}}
				onOpenDiplomaModal={() => {}}
			/>,
		);

		// Container
		assert.ok(html.includes('data-testid="mobile-documents-hub"'));

		// 1-Row search input + More button
		assert.ok(html.includes('data-testid="mobile-documents-search-input"'));
		assert.ok(html.includes('data-testid="mobile-documents-more-btn"'));

		// Category chips (single control, no duplicate count badge on "all")
		assert.ok(html.includes('data-testid="mobile-chip-all"'));
		assert.ok(html.includes('data-testid="mobile-chip-contracts"'));
		assert.ok(html.includes('data-testid="mobile-chip-consents"'));
		assert.ok(html.includes('data-testid="mobile-chip-acts"'));
		assert.ok(html.includes('data-testid="mobile-chip-fns"'));
		assert.ok(html.includes("Пакет приёма"));

		// Grouped items
		assert.ok(html.includes("mobile-doc-item-doc-1111-2222-3333-444455556666"));
		assert.ok(html.includes("mobile-doc-item-doc-2222-3333-4444-555566667777"));
		assert.ok(html.includes("mobile-doc-item-doc-3333-4444-5555-666677778888"));
		assert.ok(html.includes("mobile-doc-item-doc-4444-5555-6666-777788889999"));

		// Compact mobile header without duplicate status select or repeated totals
		assert.equal(html.includes('data-testid="mobile-status-select"'), false);

		// Status badges on document cards
		assert.ok(html.includes("Подписан"));
		assert.ok(html.includes("Черновик"));

		// Money formatting in ₽
		assert.ok(html.includes("12"));
	});

	it("renders MobileDocumentPreviewSheet with Drag Handle and large thumb-zone action buttons", () => {
		const html = renderToStaticMarkup(
			<MobileDocumentPreviewSheet
				document={(mockDocuments[0] ?? null) as GeneratedDocument | null}
				isOpen={true}
				onClose={() => {}}
				onPrint={() => {}}
				onSharePdf={() => {}}
				activePatientName="Смирнов Алексей Петрович"
				activeDoctorName="Иванов И.И."
			/>,
		);

		// Bottom Sheet container
		assert.ok(html.includes('data-testid="mobile-document-preview-sheet"'));

		// Close button (ResponsiveModalSurface)
		assert.ok(html.includes('data-testid="mobile-document-preview-sheet-close-btn"'));

		// Two large action buttons in lower third (Natural Thumb Zone)
		assert.ok(html.includes('data-testid="mobile-btn-print-doc"'));
		assert.ok(html.includes('data-testid="mobile-btn-share-doc"'));
		assert.ok(html.includes("Печать"));
		assert.ok(html.includes("Поделиться PDF"));

		// Miniature blank simulator details
		assert.ok(html.includes("Смирнов Алексей Петрович"));
		assert.ok(html.includes("Иванов И.И."));
		assert.ok(html.includes("ГОСТ А4 / PDF"));
		assert.ok(html.includes("12"));
	});

	it("formats dates via shared formatDateRu in clinicTimezone and returns em-dash for invalid dates", () => {
		const baseDoc = mockDocuments[0];
		assert.ok(baseDoc);
		const lateUtcDoc: GeneratedDocument = {
			...baseDoc,
			issuedAt: "2026-03-24T22:00:00.000Z",
			doctorSignedAt: "2026-03-24T22:00:00.000Z",
		};
		const vladivostokDoc: GeneratedDocument = {
			...baseDoc,
			issuedAt: "2026-03-24T15:00:00.000Z",
			doctorSignedAt: "2026-03-24T15:00:00.000Z",
		};
		const invalidDateDoc: GeneratedDocument = {
			...baseDoc,
			issuedAt: "not-a-date",
			doctorSignedAt: "not-a-date",
		};

		const cardDefaultTz = renderToStaticMarkup(
			<MobileDocumentItemCard doc={lateUtcDoc} onOpenPreview={() => {}} />,
		);
		assert.ok(cardDefaultTz.includes("25.03.2026"));

		const cardUtc = renderToStaticMarkup(
			<MobileDocumentItemCard doc={lateUtcDoc} clinicTimezone="UTC" onOpenPreview={() => {}} />,
		);
		assert.ok(cardUtc.includes("24.03.2026"));

		const cardInvalid = renderToStaticMarkup(
			<MobileDocumentItemCard doc={invalidDateDoc} onOpenPreview={() => {}} />,
		);
		assert.equal(cardInvalid.includes("Invalid Date"), false);
		assert.ok(cardInvalid.includes("—"));

		const sheetVladivostok = renderToStaticMarkup(
			<MobileDocumentPreviewSheet
				document={vladivostokDoc}
				isOpen={true}
				clinicTimezone="Asia/Vladivostok"
				onClose={() => {}}
				onPrint={() => {}}
				onSharePdf={() => {}}
			/>,
		);
		assert.ok(sheetVladivostok.includes("25.03.2026"));

		const sheetInvalid = renderToStaticMarkup(
			<MobileDocumentPreviewSheet
				document={invalidDateDoc}
				isOpen={true}
				onClose={() => {}}
				onPrint={() => {}}
				onSharePdf={() => {}}
			/>,
		);
		assert.equal(sheetInvalid.includes("Invalid Date"), false);
		assert.ok(sheetInvalid.includes("—"));
	});

	it("propagates clinicTimezone through MobileDocumentsHub and useDocumentsViewController helpers", () => {
		const baseDoc = mockDocuments[0];
		assert.ok(baseDoc);
		const lateUtcDoc: GeneratedDocument = {
			...baseDoc,
			issuedAt: "2026-03-24T22:00:00.000Z",
			doctorSignedAt: "2026-03-24T22:00:00.000Z",
		};

		const hubUtc = renderToStaticMarkup(
			<MobileDocumentsHub
				documents={[lateUtcDoc]}
				clinicTimezone="UTC"
				onDownloadPdf={() => {}}
				onOpenHtml={() => {}}
			/>,
		);
		assert.ok(hubUtc.includes("24.03.2026"));

		const hubVladivostok = renderToStaticMarkup(
			<MobileDocumentsHub
				documents={[lateUtcDoc]}
				clinicTimezone="Asia/Vladivostok"
				onDownloadPdf={() => {}}
				onOpenHtml={() => {}}
			/>,
		);
		assert.ok(hubVladivostok.includes("25.03.2026"));

		assert.equal(
			resolveDocumentsClinicTimezone(
				{ timezone: " Asia/Vladivostok " },
				{ clinicSettings: { profile: { timezone: "UTC" } } },
			),
			"UTC",
		);
		assert.equal(
			resolveDocumentsClinicTimezone(
				{ timezone: " Asia/Vladivostok " },
				{ clinicSettings: { profile: { timezone: "   " } } },
			),
			"Asia/Vladivostok",
		);
		assert.equal(
			resolveDocumentsClinicTimezone(
				{ timezone: "Mars/Olympus" },
				undefined,
			),
			"Europe/Moscow",
		);
		assert.equal(resolveDocumentsClinicTimezone(undefined, undefined), "Europe/Moscow");

		assert.equal(formatDocumentsShortDate("2026-03-24T22:00:00.000Z", "UTC"), "24.03.26");
		assert.equal(formatDocumentsShortDate("2026-03-24T22:00:00.000Z", "Europe/Samara"), "25.03.26");
		assert.equal(formatDocumentsShortDate("2026-03-24T15:00:00.000Z", "Asia/Vladivostok"), "25.03.26");
		assert.equal(formatDocumentsShortDate("not-a-date", "UTC"), "—");
		assert.equal(formatDocumentsShortDate(null, "UTC"), "");
	});
});
