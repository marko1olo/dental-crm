/**
 * medicalPrescriptionAutonomyWave52.test.tsx
 *
 * Unit tests for Wave 52 / Feature 238:
 * «рецепты_мессенджеры::1_клик_копирование_схемы_приема_лекарств_для_пациента_в_whatsapp_и_телеграм_с_памяткой_безопасности»
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	formatPatientPrescriptionMemo,
	type PatientPrescriptionMemoParams,
} from "../generator/prescriptionEngine.js";
import {
	DENTAL_MEDICATIONS_CATALOG,
	type DentalMedicationPreset,
} from "../generator/prescriptionPresets.js";
import { PrescriptionPrintModal as MedicalPrescriptionModal } from "../PrescriptionPrintModal.js";
import { copyPrescriptionPatientMemo } from "../PrescriptionStudioModal.js";
import { findDrugById } from "../prescriptionCatalogData.js";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";

export const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

export function hasCartoonEmojis(text: string): boolean {
	return CARTOON_EMOJI_REGEX.test(text);
}

describe("Wave 52 (Feature 238): Patient Prescription Memo for Messengers (Order 1094n Form 107-1/u)", () => {
	describe("1. SSR Structure, Touch Targets & Zero-Emoji Mandate (Mandates 8c, 8d)", () => {
		it("renders med-rx-copy-patient-btn in modal footer with touch target >= 44px", () => {
			const html = renderToString(
				<MedicalPrescriptionModal
					isOpen={true}
					onClose={() => {}}
					patientName="Кузнецов Дмитрий Сергеевич"
					doctorName="Д-р Воронова Е.А."
					clinicName="ООО «Денте Стоматология»"
					clinicPhone="+7 (495) 123-45-67"
					disablePortal={true}
				/>,
			);

			assert.ok(
				html.includes('data-testid="med-rx-copy-patient-btn"'),
				"Footer must contain med-rx-copy-patient-btn button",
			);
			assert.ok(
				html.includes("min-h-[44px]"),
				"Button must enforce touch target strictly >= 44px for gloved chairside use",
			);
			assert.ok(
				html.includes("Скопировать для пациента"),
				"Button must display readable Russian text label",
			);
			assert.ok(
				html.includes(
					'title="Скопировать схему приёма и памятку для отправки пациенту в WhatsApp/Telegram"',
				),
				"Button must feature informative tooltip title",
			);
		});

		it("Mandate 8d pt 7: Zero cartoon emojis in rendered modal and buttons", () => {
			const html = renderToString(
				<MedicalPrescriptionModal
					isOpen={true}
					onClose={() => {}}
					patientName="Иванова Светлана Владимировна"
					doctorName="Д-р Смирнов А.П."
					clinicName="Стоматологическая клиника «DENTE»"
					disablePortal={true}
				/>,
			);

			assert.strictEqual(
				hasCartoonEmojis(html),
				false,
				"Rendered prescription modal must NOT contain cartoon emojis (vector Lucide only)",
			);
		});

		it("modal does not render when isOpen=false", () => {
			const html = renderToString(
				<MedicalPrescriptionModal
					isOpen={false}
					onClose={() => {}}
					disablePortal={true}
				/>,
			);

			assert.strictEqual(html, "", "Modal must return null when isOpen=false");
		});
	});

	describe("2. Pure Function formatPatientPrescriptionMemo Formatting & Safety Memo", () => {
		const amoxiclav = (DENTAL_MEDICATIONS_CATALOG.find(
			(m) => m.id === "amoxiclav_875_125",
		) ?? DENTAL_MEDICATIONS_CATALOG[0]) as DentalMedicationPreset;
		const nimesil = (DENTAL_MEDICATIONS_CATALOG.find(
			(m) => m.id === "nimesil_100",
		) ?? DENTAL_MEDICATIONS_CATALOG[1]) as DentalMedicationPreset;
		const chlorhexidine = (DENTAL_MEDICATIONS_CATALOG.find(
			(m) => m.id === "chlorhexidine_005",
		) ?? DENTAL_MEDICATIONS_CATALOG[2]) as DentalMedicationPreset;

		it("formats multi-drug prescription memo with clinic, doctor, patient and cleaned signaRu", () => {
			const params: PatientPrescriptionMemoParams = {
				clinicName: "ООО «Денте Стоматология»",
				clinicPhone: "+7 (495) 777-88-99",
				patientName: "Сидоров Иван Александрович",
				doctorName: "Д-р Соколова М.И.",
				prescriptionDate: "15.05.2026",
				medications: [amoxiclav, nimesil, chlorhexidine],
			};

			const memo = formatPatientPrescriptionMemo(params);

			assert.ok(
				memo.includes("Схема приёма лекарственных препаратов (клиника «ООО «Денте Стоматология»»):"),
				"Header must include clinicName",
			);
			assert.ok(memo.includes("Пациент: Сидоров Иван Александрович"));
			assert.ok(memo.includes("Лечащий врач: Д-р Соколова М.И."));
			assert.ok(memo.includes("Дата назначения: 15.05.2026"));
			assert.ok(memo.includes("Назначенные препараты:"));
			assert.ok(
				memo.includes(`1. ${amoxiclav.tradeNameRu} (${amoxiclav.activeSubstanceRu}, ${amoxiclav.formRu})`),
				"Memo must include drug 1 with substance and form",
			);
			assert.ok(
				memo.includes(`2. ${nimesil.tradeNameRu} (${nimesil.activeSubstanceRu}, ${nimesil.formRu})`),
				"Memo must include drug 2 with substance and form",
			);
			assert.ok(
				memo.includes(`3. ${chlorhexidine.tradeNameRu} (${chlorhexidine.activeSubstanceRu}, ${chlorhexidine.formRu})`),
				"Memo must include drug 3 with substance and form",
			);

			const drugLines = memo.split("\n").filter((l) => l.includes("Способ применения:"));
			assert.strictEqual(drugLines.length, 3, "Each medication must have a Способ применения line");
			for (const line of drugLines) {
				assert.ok(!line.includes("Способ применения: S."), "Must strip leading S. prefix");
				assert.ok(!line.includes("Способ применения: D.S."), "Must strip leading D.S. prefix");
			}

			assert.ok(memo.includes("Памятка: строго соблюдайте назначенную дозировку"));
			assert.ok(memo.includes("+7 (495) 777-88-99"));
			assert.strictEqual(hasCartoonEmojis(memo), false, "Memo text must contain 0 cartoon emojis");
		});

		it("falls back to current date when prescriptionDate is omitted", () => {
			const memo = formatPatientPrescriptionMemo({
				clinicName: "Клиника ДЕНТЕ",
				clinicPhone: "+7 (495) 123-45-67",
				patientName: "Петров П.П.",
				doctorName: "Д-р Иванов И.И.",
				medications: [nimesil],
			});

			const todayRu = new Date().toLocaleDateString("ru-RU");
			assert.ok(memo.includes(`Дата назначения: ${todayRu}`));
		});

		it("correctly cleans various signa prefixes ('S.', 'S ', 'D.S.')", () => {
			const customMed: DentalMedicationPreset = {
				id: "custom_test_drug",
				tradeNameRu: "Тестовый Препарат",
				activeSubstanceRu: "Тестовое Вещество",
				category: "other",
				categoryLabelRu: "Тест",
				latinRp: "Rp.: Test 100mg",
				formRu: "капсулы",
				dosageRu: "100 мг",
				quantityLabel: "N. 10",
				dispenseLatin: "D.t.d. N 10 in caps.",
				signaRu: "D.S. Принимать по 1 капсуле 2 раза в день.",
				validityDays: 60,
			};

			const memo = formatPatientPrescriptionMemo({
				clinicName: "Клиника",
				clinicPhone: "+7 (000) 000-00-00",
				patientName: "Тест",
				doctorName: "Врач",
				medications: [customMed],
			});

			assert.ok(memo.includes("Способ применения: Принимать по 1 капсуле 2 раза в день."));
		});
	});

	describe("3. Patient Memo Copy Action & Toast Feedback (Mandates 8e, 8k, 8n)", () => {
		it("copyPrescriptionPatientMemo copies formatted memo, omits fake phone when blank, and warns on empty selection or clipboard error", async () => {
			const selectedDrugs = ["amoxiclav_875_125", "nimesulide_100", "chlorhexidine_005"]
				.map((id) => findDrugById(id))
				.filter((d): d is NonNullable<typeof d> => Boolean(d));
			assert.ok(selectedDrugs.length > 0, "Canonical dental drugs must resolve");

			const events: Array<{ text?: string; type?: string }> = [];
			const unsub = onClinicEvent("toast:show", (detail) => {
				events.push(detail);
			});

			const prevWin = Reflect.get(globalThis, "window");
			Reflect.set(globalThis, "window", {});
			let copiedText = "";

			try {
				const okRes = await copyPrescriptionPatientMemo({
					selectedDrugs,
					clinicName: "ООО «Денте Стоматология»",
					clinicPhone: "+7 (495) 999-00-11",
					patientName: "Смирнова Екатерина Васильевна",
					doctorName: "Д-р Смирнов Алексей Петрович",
					copyFn: async (text) => {
						copiedText = text;
						return true;
					},
				});

				assert.strictEqual(okRes.status, "copied");
				assert.ok(copiedText.includes("Схема приёма лекарственных препаратов (клиника «ООО «Денте Стоматология»»):"));
				assert.ok(copiedText.includes("Пациент: Смирнова Екатерина Васильевна"));
				assert.ok(copiedText.includes("Лечащий врач: Д-р Смирнов Алексей Петрович"));
				assert.ok(copiedText.includes("Назначенные препараты:"));
				assert.ok(copiedText.includes("Памятка: строго соблюдайте назначенную дозировку"));
				assert.ok(copiedText.includes("+7 (495) 999-00-11"));
				assert.strictEqual(events[0]?.text, "Схема приёма лекарств скопирована для отправки пациенту в мессенджер");
				assert.strictEqual(events[0]?.type, "success");

				// Omitted clinicPhone must NOT fabricate "+7 (495) 123-45-67"
				let noPhoneText = "";
				await copyPrescriptionPatientMemo({
					selectedDrugs: [selectedDrugs[0]!],
					clinicName: "Клиника Соло",
					clinicPhone: "",
					patientName: "Соло Врач Пациент",
					doctorName: "Д-р Соло В.В.",
					copyFn: async (text) => {
						noPhoneText = text;
						return true;
					},
				});
				assert.equal(noPhoneText.includes("+7 (495) 123-45-67"), false);

				// Empty medication list warns without invoking clipboard
				let clipboardCalledOnEmpty = false;
				const emptyRes = await copyPrescriptionPatientMemo({
					selectedDrugs: [],
					clinicName: "Клиника",
					clinicPhone: "",
					patientName: "Тестовый Пациент",
					doctorName: "Врач",
					copyFn: async () => {
						clipboardCalledOnEmpty = true;
						return true;
					},
				});
				assert.strictEqual(emptyRes.status, "empty");
				assert.strictEqual(clipboardCalledOnEmpty, false);
				const warnEvent = events[events.length - 1];
				assert.strictEqual(warnEvent?.text, "Выберите хотя бы один препарат");
				assert.strictEqual(warnEvent?.type, "warning");

				// Clipboard failure emits warning toast
				const failRes = await copyPrescriptionPatientMemo({
					selectedDrugs: [selectedDrugs[0]!],
					clinicName: "Клиника",
					clinicPhone: "",
					patientName: "Тестовый Пациент",
					doctorName: "Врач",
					copyFn: async () => false,
				});
				assert.strictEqual(failRes.status, "failed");
				assert.strictEqual(events[events.length - 1]?.type, "warning");
			} finally {
				unsub();
				Reflect.set(globalThis, "window", prevWin);
			}
		});
	});

	describe("4. Eradication of Legacy Duplicate Component (Wave 199)", () => {
		it("confirms MedicalPrescriptionModal.tsx is physically eradicated", () => {
			const targetPath = path.resolve(process.cwd(), "src/components/prescriptions/generator/MedicalPrescriptionModal.tsx");
			const targetPathAlt = path.resolve(process.cwd(), "apps/web/src/components/prescriptions/generator/MedicalPrescriptionModal.tsx");
			assert.strictEqual(fs.existsSync(targetPath) || fs.existsSync(targetPathAlt), false, "MedicalPrescriptionModal.tsx must be physically deleted from filesystem");
		});
	});
});
