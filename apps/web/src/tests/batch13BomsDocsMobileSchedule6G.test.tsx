import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DocumentAuditFacts } from "@dental/shared";
import { DocumentAuditFactsModalContent } from "../components/documents/tabs/DocumentAuditFactsModal";
import { DocumentAuditModalFooter } from "../components/documents/tabs/auditFacts/DocumentAuditModalFooter";
import { MaterialBomsQuantityGroup } from "../components/inventory/bomModules/MaterialBomsQuantityGroup";
import { buildGroupedMaterialBomServices } from "../components/inventory/bomModules/useMaterialBomsComputations";
import type { ProcedureMaterialRuleViewItem } from "../components/inventory/bomModules/materialBomTypes";
import { PatientAnonymousIntakeCard } from "../components/patients/patientCreation/PatientAnonymousIntakeCard";
import { PatientPotentialDuplicatesList } from "../components/patients/patientCreation/PatientPotentialDuplicatesList";
import { GridAppointmentPatientActions } from "../components/schedule/gridAppointmentMenu/GridAppointmentPatientActions";
import { ScheduleMobileGridMode } from "../components/schedule/mobile/ScheduleMobileGridMode";
import { VisitSurgeryExtractionBar } from "../components/visit/surgery/VisitSurgeryExtractionBar";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
} from "../components/schedule/__tests__/scheduleTestFixtures";

describe("Batch 13 regressions: BOM strict parse/comma, single audit close, 44px dup list, sentence case, no Alvogyl, schedule patObj guards", () => {
	test("1. buildGroupedMaterialBomServices parses Russian comma/space numbers strictly and avoids NaN poisoning", () => {
		const rules: ProcedureMaterialRuleViewItem[] = [
			{
				id: "r1",
				serviceId: "s1",
				serviceCode: "A16.07.002",
				serviceTitle: "Пломбирование",
				serviceCategory: "therapy",
				specialty: "therapist",
				inventoryItemId: "i1",
				itemName: "Композит",
				unit: "г",
				quantityToDeduct: "1,5",
				unitCostRub: "1 200,50",
				stockQuantity: "1",
			},
			{
				id: "r2",
				serviceId: "s1",
				serviceCode: "A16.07.002",
				serviceTitle: "Пломбирование",
				serviceCategory: "therapy",
				specialty: "therapist",
				inventoryItemId: "i2",
				itemName: "Повреждённая строка",
				unit: "шт",
				quantityToDeduct: "abc",
				unitCostRub: "500",
				stockQuantity: "0",
			},
			{
				id: "r3",
				serviceId: "s2",
				serviceCode: "A16.07.001",
				serviceTitle: "Удаление",
				serviceCategory: "surgery",
				specialty: "surgeon",
				inventoryItemId: "i3",
				itemName: "Отрицательный ввод",
				unit: "шт",
				quantityToDeduct: "-2",
				unitCostRub: "300",
				stockQuantity: "-5",
			},
		];

		const groups = buildGroupedMaterialBomServices(rules, "", "all");
		const surgeryGroup = groups.find((g) => g.serviceId === "s2");
		const therapyGroup = groups.find((g) => g.serviceId === "s1");

		assert.ok(therapyGroup);
		if (!therapyGroup) return;
		assert.equal(Number.isFinite(therapyGroup.totalCostRub), true);
		assert.equal(therapyGroup.totalCostRub, 1800.75);
		assert.equal(therapyGroup.hasDeficit, true);

		assert.ok(surgeryGroup);
		if (!surgeryGroup) return;
		assert.equal(surgeryGroup.totalCostRub, 0);
		assert.equal(surgeryGroup.hasDeficit, false);
	});

	test("2. MaterialBomsQuantityGroup uses decimal text input supporting Russian comma and inline error feedback", () => {
		const validCommaHtml = renderToStaticMarkup(
			React.createElement(MaterialBomsQuantityGroup, {
				modalState: {
					isOpen: true,
					serviceId: "s1",
					inventoryItemId: "i1",
					quantityToDeduct: "1,5",
				},
				onChangeModalState: () => {},
			}),
		);
		assert.ok(validCommaHtml.includes('type="text"'));
		assert.ok(validCommaHtml.includes('inputMode="decimal"') || validCommaHtml.includes('inputmode="decimal"'));
		assert.equal(validCommaHtml.includes('type="number"'), false);
		assert.ok(validCommaHtml.includes('value="1,5"'));
		assert.equal(validCommaHtml.includes('aria-invalid="true"'), false);

		const invalidHtml = renderToStaticMarkup(
			React.createElement(MaterialBomsQuantityGroup, {
				modalState: {
					isOpen: true,
					serviceId: "s1",
					inventoryItemId: "i1",
					quantityToDeduct: "abc",
				},
				onChangeModalState: () => {},
			}),
		);
		assert.ok(invalidHtml.includes('aria-invalid="true"'));
		assert.ok(invalidHtml.includes("Укажите положительное число"));
	});

	test("3. DocumentAuditFactsModal uses single header [X] close button and omits duplicate footer Закрыть", () => {
		const facts: DocumentAuditFacts = {
			documentId: "01945000-0000-7000-8000-0000000000aa",
			organizationId: "01945000-0000-7000-8000-000000000001",
			patientId: "01945000-0000-7000-8000-000000000002",
			voidAttestation: null,
			releaseJournalEntry: null,
			generatedAt: "2026-12-29T10:00:00.000Z",
			immutableSnapshotReady: true,
			sourceStatus: "official_workflow",
			sourceAuthority: "Клиника",
			sourceReference: "Договор",
			kind: "paid_medical_services_contract",
			status: "issued",
			createdAt: "2026-12-29T10:00:00.000Z",
			issuedAt: "2026-12-29T10:05:00.000Z",
			title: "Договор",
			htmlDownloadUrl: "/api/documents/test/html",
		};
		const modalHtml = renderToStaticMarkup(
			React.createElement(DocumentAuditFactsModalContent, {
				documentAuditFacts: facts,
				documentIssueSignatureModeLabels: {},
				documentVoidReasonLabels: {},
				loadDocumentAuditFacts: () => {},
				setDocumentAuditFacts: () => {},
				openIssuedDocumentHtml: () => {},
				downloadIssuedDocumentHtml: () => {},
				downloadIssuedDocumentPdf: () => {},
			}),
		);
		assert.ok(modalHtml.includes('data-testid="btn-close-audit-modal"'));
		const footerHtml = renderToStaticMarkup(
			React.createElement(DocumentAuditModalFooter, {
				documentId: facts.documentId,
				hasHtmlDownloadUrl: true,
				onOpenHtml: () => {},
				onDownloadHtml: () => {},
				onDownloadPdf: () => {},
			}),
		);
		assert.equal(footerHtml.includes(">Закрыть<"), false);
		assert.ok(footerHtml.includes("Открыть бланк"));
		assert.ok(footerHtml.includes("Печать и PDF"));
	});

	test("4. PatientPotentialDuplicatesList enforces 44px mobile touch targets and PatientAnonymousIntakeCard uses Sentence case", () => {
		const dupHtml = renderToStaticMarkup(
			React.createElement(PatientPotentialDuplicatesList, {
				potentialDuplicates: [
					{
						patient: createTestPatient({
							id: "dup-1",
							fullName: "Иванов Иван Иванович",
							phone: "+7 999 123-45-67",
							birthDate: "1990-01-01",
						}),
						duplicateReason: "both",
						matchedBy: "both",
						score: 100,
						fullNameHighlights: [{ text: "Иванов Иван Иванович", isMatch: true }],
						phoneHighlights: [{ text: "+7 999 123-45-67", isMatch: true }],
					},
				],
				onSelectExistingPatient: () => {},
			}),
		);
		const selectBtnTag = dupHtml.match(/<button[^>]*data-testid="select-existing-patient-btn"[^>]*>/)?.[0] ?? "";
		const openWindowBtnTag = dupHtml.match(/<button[^>]*aria-label="Открыть карту в новом окне"[^>]*>/)?.[0] ?? "";
		assert.ok(selectBtnTag.includes("max-md:min-h-[44px]"));
		assert.ok(selectBtnTag.includes("max-md:h-11"));
		assert.ok(openWindowBtnTag.includes("max-md:min-h-[44px]"));
		assert.ok(openWindowBtnTag.includes("max-md:h-11"));
		assert.ok(openWindowBtnTag.includes("max-md:min-w-[44px]"));
		assert.ok(openWindowBtnTag.includes("max-md:w-11"));

		const anonHtml = renderToStaticMarkup(
			React.createElement(PatientAnonymousIntakeCard, {
				isAnonymous: true,
				onToggleAnonymous: () => {},
			}),
		);
		assert.ok(anonHtml.includes("Активен"));
		assert.equal(anonHtml.includes("АКТИВЕН"), false);
	});

	test("5. VisitSurgeryExtractionBar replaces commercial brand Альвожил with clinical term", () => {
		const html = renderToStaticMarkup(
			React.createElement(VisitSurgeryExtractionBar, {
				effectiveTooth: 38,
				onApplyProtocolText: () => {},
			}),
		);
		assert.ok(html.includes("антисептическая альвеолярная повязка"));
		assert.equal(/Альвожил/i.test(html), false);
	});

	test("6. GridAppointmentPatientActions & ScheduleMobileGridMode safely handle null/missing patObj and phone", () => {
		const appt = createTestAppointment({
			id: "appt-null-pat",
			patientId: "missing-pat",
			chairId: "c-guard",
			startsAt: "2026-12-29T07:00:00.000Z",
			endsAt: "2026-12-29T07:30:00.000Z",
			status: "planned",
		});

		const menuNullHtml = renderToStaticMarkup(
			React.createElement(GridAppointmentPatientActions, {
				appointment: appt,
				pName: "Пациент",
				patObj: null,
				onAppointmentClick: () => {},
				onCloseMenu: () => {},
			}),
		);
		assert.equal(menuNullHtml.includes('data-testid="menu-call-btn-appt-null-pat"'), false);

		const menuWithPhoneHtml = renderToStaticMarkup(
			React.createElement(GridAppointmentPatientActions, {
				appointment: appt,
				pName: "Пациент",
				patObj: { id: "p1", phone: "+7 999 000-11-22" },
				onAppointmentClick: () => {},
				onCloseMenu: () => {},
			}),
		);
		assert.ok(menuWithPhoneHtml.includes('data-testid="menu-call-btn-appt-null-pat"'));
		assert.ok(menuWithPhoneHtml.includes("Позвонить (+7 999 000-11-22)"));

		const chair = createTestChair({ id: "c-guard", name: "Кресло 1" });
		const dash = createTestDashboard({
			patients: [],
			clinicSettings: { staff: [], chairs: [chair] },
		});
		const mobileHtml = renderToStaticMarkup(
			React.createElement(ScheduleMobileGridMode, {
				chairs: [chair],
				appointments: [appt],
				effectiveDateKey: "2026-12-29",
				selectedDoctorId: null,
				dashboard: dash,
				patientName: () => "Без карточки",
				appointmentLabels: { planned: "Запланирован" },
				toDateTimeLocalValue: (iso) => iso.slice(0, 16),
				timezone: "Europe/Moscow",
				onSelectMobileAppt: () => {},
			}),
		);
		assert.ok(mobileHtml.includes("schedule-mobile-grid-card-appt-null-pat"));
		assert.equal(mobileHtml.includes('href="tel:'), false);
	});
});
