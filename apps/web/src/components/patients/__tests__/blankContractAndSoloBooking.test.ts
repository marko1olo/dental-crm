import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Dashboard } from "@dental/shared";
import { generatePrimaryIntakePackageHtml } from "../../documents/primaryIntakePackagePrintEngine";
import { appointmentScheduleMissingFields, type AppointmentScheduleDraft } from "../../../AppHelpers";
import { getMockDashboard } from "../../schedule/__tests__/chairDoctorRosterTestHelpers";

describe("Blank Contract Package & Solo Doctor Booking Autonomy (Mandate 8e, 8n)", () => {
	it("prints blank contract package with '_______' placeholders and 0 rubles without 403 or server errors", () => {
		const html = generatePrimaryIntakePackageHtml({
			patient: null,
			clinic: { clinicName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»", legalName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»", inn: "7707083893" },
			intakeNormApplied: true,
		});

		assert.ok(html.includes("<!DOCTYPE html>"));
		assert.ok(html.includes("ДОГОВОР") && html.includes("на оказание платных"));
		assert.ok(html.includes("ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ"));
		assert.ok(html.includes("СОГЛАСИЕ НА ОБРАБОТКУ ПЕРСОНАЛЬНЫХ ДАННЫХ"));
		assert.ok(html.includes("043/у") || html.includes("АНКЕТА"));
		assert.ok(html.includes("________________________________________"));
		assert.ok(html.includes("0 (ноль) рублей") || html.includes("0 ₽") || html.includes("ориентировочная"));
	});

	it("allows booking appointment without mandatory assistant (solo doctor or dynamic assignment)", () => {
		const mockDashboard = getMockDashboard();
		const staff: Dashboard["clinicSettings"]["staff"] = [
			...mockDashboard.clinicSettings.staff.slice(0, 1),
			{
				id: "asst-1",
				fullName: "Медсестра Иванова М.П.",
				role: "assistant",
				specialties: [],
				active: true,
			},
		];
		const chairs: Dashboard["clinicSettings"]["chairs"] = mockDashboard.clinicSettings.chairs.slice(0, 1);
		const patients: Dashboard["patients"] = [
			{
				id: "pat-1",
				organizationId: "org-1",
				status: "active",
				fullName: "Смирнова Анна",
				birthDate: "1990-01-01",
				gender: null,
				phone: "+7 900 000-00-00",
				email: null,
				notes: null,
				balanceRub: 0,
				balanceKopecks: 0,
				administrativeProfile: null,
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: "2026-01-01T00:00:00.000Z",
			},
		];

		const draftWithoutAssistant: AppointmentScheduleDraft = {
			patientId: "pat-1",
			doctorUserId: staff[0]?.id ?? "doc-1",
			assistantUserId: "",
			chairId: chairs[0]?.id ?? "chair-1",
			startsAt: "2026-09-04T14:00:00.000Z",
			endsAt: "2026-09-04T14:30:00.000Z",
			status: "planned",
			reason: "CITO! Острая боль",
			comment: "Экстренный прием",
		};

		const missing = appointmentScheduleMissingFields(draftWithoutAssistant, "small_clinic", staff, {
			chairs,
			patients,
		});

		assert.equal(missing.length, 0);
		assert.ok(!missing.some((m) => m.toLowerCase().includes("ассистент")));
	});
});
