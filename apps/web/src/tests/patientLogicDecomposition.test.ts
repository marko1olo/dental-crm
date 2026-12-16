import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { patientAdministrativeProfileSchema, rublesToKopecks, type Patient } from "@dental/shared";
import { matchesPatientSearch } from "../utils/patientSearchUtils";
import { CRITICAL_ALLERGEN_PATTERNS } from "../hooks/appLogic/appLogicModules/useAppEmergencyHandlers";
import { viewFromHash } from "../utils/routeUtils";

describe("Patient Logic & App Modules Decomposition Tests", () => {
	const mockPatients: Patient[] = [
		{
			id: "018f1a2b-3c4d-7e8f-9a0b-1c2d3e4f5a6b",
			fullName: "Иванов Иван Иванович",
			birthDate: "1985-04-12",
			phone: "+7 (999) 111-22-33",
			gender: "male",
			balanceRub: -4500,
			balanceKopecks: rublesToKopecks(-4500),
			createdAt: "2026-01-01T10:00:00Z",
			updatedAt: "2026-01-01T10:00:00Z",
			notes: "Аллергия на пенициллин и новокаин",
			administrativeProfile: patientAdministrativeProfileSchema.parse({
				loyaltyTier: "standard",
			}),
		},
		{
			id: "018f1a2b-3c4d-7e8f-9a0b-1c2d3e4f5a6c",
			fullName: "Петрова Анна Сергеевна",
			birthDate: "1992-08-25",
			phone: "+7 (916) 444-55-66",
			gender: "female",
			cardNumber: "КАРТА-1024",
			balanceRub: 12000,
			balanceKopecks: rublesToKopecks(12000),
			createdAt: "2026-02-01T10:00:00Z",
			updatedAt: "2026-02-01T10:00:00Z",
			notes: "Непереносимость латекса",
			administrativeProfile: patientAdministrativeProfileSchema.parse({
				loyaltyTier: "gold",
			}),
		},
		{
			id: "018f1a2b-3c4d-7e8f-9a0b-1c2d3e4f5a6d",
			fullName: "Сидоров Алексей Михайлович",
			birthDate: "2015-11-03",
			phone: "",
			gender: "male",
			balanceRub: 0,
			balanceKopecks: 0,
			createdAt: "2026-03-01T10:00:00Z",
			updatedAt: "2026-03-01T10:00:00Z",
			administrativeProfile: patientAdministrativeProfileSchema.parse({
				loyaltyTier: "standard",
				legalRepresentativeFullName: "Сидорова Елена Викторовна",
				legalRepresentativePhone: "+7 (903) 777-88-99",
			}),
		},
	];

	const [patient0, patient1, patient2] = mockPatients;
	if (!patient0 || !patient1 || !patient2) {
		throw new Error("Expected 3 mock patients in fixture");
	}

	describe("1. Patient Search & Filter (matchesPatientSearch)", () => {
		it("находит пациента по ФИО в прямом и обратном порядке", () => {
			assert.equal(matchesPatientSearch(patient0, "Иванов Иван"), true);
			assert.equal(matchesPatientSearch(patient0, "Иван Иванов"), true);
			assert.equal(matchesPatientSearch(patient0, "Петрова"), false);
		});

		it("находит пациента по последним цифрам телефона", () => {
			assert.equal(matchesPatientSearch(patient0, "2233"), true);
			assert.equal(matchesPatientSearch(patient1, "5566"), true);
			assert.equal(matchesPatientSearch(patient1, "9999"), false);
		});

		it("находит пациента по номеру карты", () => {
			assert.equal(matchesPatientSearch(patient1, "1024"), true);
			assert.equal(matchesPatientSearch(patient1, "КАРТА"), true);
		});

		it("находит ребенка по телефону или ФИО законного представителя", () => {
			assert.equal(matchesPatientSearch(patient2, "8899"), true);
			assert.equal(matchesPatientSearch(patient2, "Сидорова Елена"), true);
		});

		it("фильтрует должников по отрицательному балансу в копейках и находит их через поиск", () => {
			const debtors = mockPatients.filter((p) => (p.balanceKopecks ?? 0) < 0);
			assert.equal(debtors.length, 1);
			const debtor = debtors[0];
			assert.ok(debtor);
			assert.equal(debtor.fullName, "Иванов Иван Иванович");
			assert.equal(debtor.balanceKopecks, rublesToKopecks(-4500));
			assert.equal(matchesPatientSearch(debtor, "Иванов"), true);
		});
	});

	describe("2. Emergency Triage Allergen Detection (Mandate 8e)", () => {
		it("распознает критические аллергены: пенициллин и новокаин", () => {
			const notes = patient0.notes ?? "";
			const matches = CRITICAL_ALLERGEN_PATTERNS.filter((pattern) =>
				pattern.test(notes),
			)
				.map((pattern) => notes.match(pattern)?.[0] ?? "")
				.filter(Boolean);

			assert.equal(matches.length >= 2, true);
			assert.equal(matches.some((m) => /пенициллин/i.test(m)), true);
			assert.equal(matches.some((m) => /новокаин/i.test(m)), true);
		});

		it("распознает аллергию на латекс", () => {
			const notes = patient1.notes ?? "";
			const hasLatex = CRITICAL_ALLERGEN_PATTERNS.some((pattern) =>
				pattern.test(notes),
			);
			assert.equal(hasLatex, true);
		});

		it("возвращает пустой список предупреждений для пациента без аллергоанамнеза", () => {
			const notes = patient2.notes ?? "";
			const matches = CRITICAL_ALLERGEN_PATTERNS.filter((pattern) =>
				pattern.test(notes),
			);
			assert.equal(matches.length, 0);
		});
	});

	describe("3. Navigation Sync & Routing (viewFromHash)", () => {
		it("разрешает базовый хеш в представление пациентов", () => {
			assert.equal(viewFromHash("#patients"), "patients");
		});

		it("разрешает хеш расписания", () => {
			assert.equal(viewFromHash("#schedule"), "schedule");
		});

		it("разрешает хеш настроек и вложенных вкладок", () => {
			assert.equal(viewFromHash("#settings/clinic"), "settings");
		});

		it("безопасно обрабатывает пустой хеш, возвращая вид по умолчанию", () => {
			assert.equal(viewFromHash(""), "shift");
		});
	});
});
