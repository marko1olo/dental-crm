import { describe, it } from "node:test";
import assert from "node:assert/strict";
import "../../../../testCssStub.mjs";
import React from "react";
import { renderToString } from "react-dom/server";
import { MedicalRecordStudioModal } from "../../emr/MedicalRecordStudioModal.js";
import { ConsentStudioModal, DocumentsStudioModal, FnsTaxCertificateModal } from "../DocumentsStudioModal.js";
import type { Patient, GeneratedDocument } from "@dental/shared";
import { PrescriptionModal } from "../../prescriptions/PrescriptionModal.js";

const mockPatient: Patient = {
	id: "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
	organizationId: "b1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
	status: "active",
	fullName: "Иванов Иван Иванович",
	phone: "+7 (999) 111-22-33",
	email: "ivanov@example.com",
	birthDate: "1985-05-15",
	gender: "male",
	notes: null,
	balanceRub: 0,
	balanceKopecks: 0n,
	cardNumber: "K-1042",
	isArchived: false,
	discountPercent: 0,
	totalPaidKopecks: 0n,
	passportSeriesNumber: null,
	administrativeProfile: null,
	createdAt: "2026-01-10T10:00:00.000Z",
	updatedAt: "2026-01-10T10:00:00.000Z",
};

const mockClinicProfile = {
	clinicName: "ООО Стоматология ДЕНТЕ Премиум",
	legalName: "ООО Стоматология ДЕНТЕ Премиум",
	inn: "7710984521",
	kpp: "771001001",
	ogrn: "1217700456123",
	medicalLicenseNumber: "ЛО41-01137-77/00645892",
	address: "г. Москва, ул. Тверская, д. 12",
	phone: "+7 (495) 123-45-67",
	directorFullName: "Воронов Алексей Владимирович",
};

describe("Canonical Documents Modals and Sections (Red Team Inquisition)", () => {
	it("renders MedicalRecordStudioModal with canonical layout and print buttons", () => {
		const html = renderToString(
			<MedicalRecordStudioModal
				isOpen={true}
				onClose={() => {}}
				initialData={{
					passport: {
						patientFullName: mockPatient.fullName,
						patientBirthDate: mockPatient.birthDate || "",
						medicalCardNumber: "K-123456",
						attendingDoctorFullName: "Воронов А.В.",
					},
				}}
				isDraft={true}
			/>,
		);

		assert.ok(html.includes("emr-studio-modal"), "Must render modal container");
		assert.ok(html.includes("Медицинская карта приёма"), "Must reference medical card in title");
		assert.ok(html.includes("ЧЕРНОВИК"), "Must show draft badge when not signed");
		assert.ok(html.includes("btn-emr-print-card"), "Must render print button");
		assert.ok(html.includes("Иванов Иван Иванович"), "Must render patient name");
	});

	it("renders ConsentStudioModal with Order 1051n statutory references and print buttons", () => {
		const html = renderToString(
			<ConsentStudioModal
				isOpen={true}
				onClose={() => {}}
				patient={mockPatient}
			/>,
		);

		assert.ok(html.includes("consent-studio-modal"), "Must render modal container");
		assert.ok(html.includes("Студия информированных согласий") || html.includes("Согласия и договоры"), "Must reference statutory consent");
		assert.ok(html.includes('data-testid="btn-print-blank-consent"'), "Must render blank consent print button");
		assert.ok(html.includes("Печать чистого бланка А4"), "Must render blank A4 print button label");
		assert.ok(html.includes('data-testid="btn-confirm-paper-signed"'), "Must render paper signature confirmation button");
		assert.ok(html.includes("Подпись на бумаге"), "Must render paper confirmation label");
		assert.ok(html.includes('data-testid="btn-batch-sign-consents"'), "Must render primary sign & print button");
	});

	it("renders FnsTaxCertificateModal with KND 1151156 and statutory code separation", () => {
		const html = renderToString(
			<FnsTaxCertificateModal
				isOpen={true}
				onClose={() => {}}
				patient={mockPatient}
				clinicProfileDraft={mockClinicProfile}
				initialYear={2025}
				payments={[
					{
						id: "pay-1",
						dateIso: "2025-04-10T12:00:00.000Z",
						serviceName: "Лечение кариеса",
						code804n: "A16.07.002",
						amountRub: 15000,
					},
					{
						id: "pay-2",
						dateIso: "2025-06-15T12:00:00.000Z",
						serviceName: "Имплантация зуба",
						code804n: "A16.07.054",
						amountRub: 80000,
					},
				]}
			/>,
		);

		assert.ok(html.includes("fns-tax-certificate-modal"), "Must render modal container");
		assert.ok(html.includes("Справка для налогового вычета") || html.includes("13% НДФЛ"), "Must reference Tax Deduction Certificate");
		assert.ok(html.includes("Код 1"), "Must display Code 1 standard procedures");
		assert.ok(html.includes("Код 2"), "Must display Code 2 expensive procedures");
		assert.ok(html.includes("Печать справки"), "Must render print button");
	});

	it("renders PrescriptionModal with human clinical header and Latin Recipe", () => {
		const html = renderToString(
			<PrescriptionModal
				isOpen={true}
				onClose={() => {}}
				patient={mockPatient}
				doctorName="Воронов А.В."
				initialSelectedDrugIds={["amoxiclav_875_125"]}
				disablePortal={true}
			/>,
		);

		assert.ok(html.includes('data-testid="prescription-modal"'), "Must render modal container");
		assert.ok(html.includes("Рецепт и лист назначений"), "Must render human-readable prescription modal title");
		assert.ok(html.includes("Лист назначений и рецепт А5"), "Must render human-readable A5 sheet title");
		assert.ok(html.includes("Rp.:"), "Must render Latin Recipe prefix for selected drug");
		assert.ok(html.includes('data-testid="print-prescription-btn"'), "Must render print button testid");
		assert.ok(html.includes("Печать"), "Must render print button label");
		assert.ok(html.includes("Распечатать лист назначений А5"), "Must render print button accessible title");
	});

	it("guarantees zero raw emojis and zero dev jargon in rendered canonical modals", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		const jargonRegex = /(в 1 клик|1-клик|авто-генерация|автогенерация)/i;

		const studioHtml = renderToString(
			<DocumentsStudioModal isOpen={true} onClose={() => {}} patient={mockPatient} initialTemplate="intake" />,
		);
		const taxHtml = renderToString(
			<FnsTaxCertificateModal isOpen={true} onClose={() => {}} patient={mockPatient} />,
		);
		const rxHtml = renderToString(
			<PrescriptionModal isOpen={true} onClose={() => {}} patient={mockPatient} doctorName="Воронов А.В." />,
		);

		for (const [label, rendered] of [
			["DocumentsStudioModal", studioHtml],
			["TaxDeductionCertificateModal", taxHtml],
			["PrescriptionModal", rxHtml],
		] as const) {
			assert.strictEqual(emojiRegex.test(rendered), false, `${label} rendered UI must have 0 cartoon emojis`);
			assert.strictEqual(jargonRegex.test(rendered), false, `${label} rendered UI must have 0 dev jargon`);
		}
	});
});
