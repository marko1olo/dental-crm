/**
 * wave116BloatPurification.test.ts — Unit-тесты ликвидации госпитального блоата из схемы 025/у,
 * гармонизации формулировок внутреннего контроля качества и очистки хардкода ВК (Wave 116, Mandates 8a–8q).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dentalMedicalCard043uPayloadSchema } from "@dental/shared";
import { generateForm036uEntry } from "../components/documents/sickLeave/sickLeaveElnEngine.js";

describe("Wave 116: Hospital Bloat & Commission Purification (Mandates 8a–8q)", () => {
	const __filename = fileURLToPath(import.meta.url);
	const __dirname = path.dirname(__filename);
	const repoRoot = path.resolve(__dirname, "../../../..");

	it("1. CmoQualityAuditModal: ликвидирован госпитальный блоат комиссий ВК 785н (файл отсутствует)", () => {
		const modalPath = path.join(
			repoRoot,
			"apps/web/src/components/cmo/CmoQualityAuditModal.tsx",
		);
		assert.ok(!fs.existsSync(modalPath), "CmoQualityAuditModal ликвидирован по Мандатам 8e, 8i, 8k");
	});

	it("2. sickLeaveElnEngine: отсутствие захардкоженных членов комиссий Смирнова и Кузнецовой", () => {
		// Тестирование функции generateForm036uEntry на пустые динамические члены комиссии
		const dummyPatient = {
			patientFio: "Петров Василий Иванович",
			patientBirthDate: "1985-05-12",
			patientSnils: "123-456-789 00",
		};
		const dummyForm: Parameters<typeof generateForm036uEntry>[0] = {
			elnNumber: "999123456789",
			issueDate: "2026-09-10",
			diagnosisText: "Острый пульпит",
			icd10Code: "K04.0",
			regimeType: "ambulatory",
			periods: [{ dateFrom: "2026-09-10", dateTo: "2026-09-26", doctorFio: "Врач В.В." }],
			isVkRequired: true,
			vkProtocol: {
				protocolNumber: "ВК-101",
				protocolDate: "2026-09-10",
				chairpersonFio: "Председатель П.П.",
			},
		};

		const entry = generateForm036uEntry(dummyForm, dummyPatient, "СТ-001");
		assert.ok(entry);
		assert.deepStrictEqual(entry.membersSign, []);
		assert.ok(!JSON.stringify(entry).includes("Смирнов П.А."));
		assert.ok(!JSON.stringify(entry).includes("Кузнецова О.Д."));
	});

	it("3. Мандат 8i и 8s: схема 025/у полностью ликвидирована в пользу Формы 043/у Минздрава РФ", async () => {
		const sharedExports = await import("@dental/shared");
		assert.equal(
			"outpatientMedicalCard025uPayloadSchema" in sharedExports,
			false,
			"outpatientMedicalCard025uPayloadSchema должна быть полностью ликвидирована из @dental/shared",
		);

		// Проверяем каноническую амбулаторную стоматологическую схему Формы 043/у
		const minimal043u = {
			formNumber: "043/у" as const,
			organization: {
				fullName: "ООО Стоматология",
				shortName: "ООО Стоматология",
				address: null,
				phone: null,
				ogrn: null,
				inn: null,
				licenseNumber: null,
				licenseIssueDate: null,
				licenseAuthority: null,
			},
			patient: {
				fullName: "Иванов И.И.",
				medicalCardNumber: "СТ-1",
				birthDate: null,
				sex: null,
				phone: null,
				address: null,
				documentSeriesNumber: null,
				snils: null,
			},
			doctor: {
				fullName: "Врач В.В.",
				specialty: null,
				position: null,
			},
			visitDate: "2026-01-01",
			complaint: "Жалобы на боль в зубе",
			anamnesis: "Соматически здоров",
			objectiveStatus: "Кариозная полость",
			diagnosisText: "Кариес эмали",
			diagnosisIcd10: "K02.1",
			clinicalToothRows: [
				{
					toothOrArea: "16",
					surfaces: ["occlusal" as const],
					status: "completed" as const,
					diagnosisOrFinding: "Кариес эмали",
					indication: "Лечение кариеса",
					plannedAction: "Пломбирование",
				},
			],
		};

		const parsed = dentalMedicalCard043uPayloadSchema.safeParse(minimal043u);
		assert.ok(
			parsed.success,
			`Каноническая стоматологическая схема 043/у должна валидироваться без стационарного блоата: ${parsed.error?.message}`,
		);
	});
});
