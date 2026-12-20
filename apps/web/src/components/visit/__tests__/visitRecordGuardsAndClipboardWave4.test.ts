import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildEffectiveToothStateByCode } from "../emkTab/visitEmkOdontogramBarHelpers";
import { extractClinicRequisites } from "../view/fastPrintModules/fastPrintDiaryBuilder";
import { ClinicalSupportModals } from "../view/viewModalsModules/ClinicalSupportModals";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { useVisitStore } from "../../../store/visit";
import {
	formatDateIsoInTimeZone,
	formatInClinicTz,
} from "@dental/shared/time/clinicTime";

describe("Slot 3 Wave 4: visit record guards, clinic timezone, and honest clipboard", () => {
	it("buildEffectiveToothStateByCode ignores null, arrays, primitives, and invalid nested tooth values", () => {
		const mixedHistory: unknown = [
			null,
			undefined,
			"corrupted",
			42,
			["nested", "array"],
			{ toothNumber: { bad: true }, state: "caries" },
			{ toothNumber: 16, state: 123 },
			{ toothNumber: 24, state: "caries" },
			{ code: "36", state: "filling" },
		];
		const stateMap = buildEffectiveToothStateByCode({
			activePatient: {
				id: "pat-wave4-test",
				teeth: mixedHistory,
				toothStates: "not-a-record",
				patientHistory: {
					toothStates: {
						"11": 999,
						"12": null,
						"14": "crown",
					},
				},
			},
			patientHistory: ["bad-entry"],
			visitToothStateByCode: {
				"24": "pulpitis",
			},
		});

		assert.equal(stateMap["14"], "crown");
		assert.equal(stateMap["36"], "done");
		assert.equal(stateMap["24"], "pulpitis");
		assert.equal(stateMap["16"], undefined);
		assert.equal(stateMap["11"], undefined);
		assert.equal(stateMap["12"], undefined);
		assert.equal(stateMap["[object Object]"], undefined);
	});

	it("extractClinicRequisites safely handles null, arrays, and primitive nested fields without throwing", () => {
		const cases: unknown[] = [
			null,
			undefined,
			"invalid-dashboard",
			["array-dashboard"],
			{
				clinicSettings: "bad-settings",
				organization: ["bad-org"],
				organizationName: 12345,
			},
			{
				clinicSettings: {
					profile: null,
					clinicName: 99,
					address: [],
				},
				organization: {
					name: { nested: true },
					inn: "7701234567",
				},
			},
		];

		for (const input of cases) {
			const req = extractClinicRequisites(
				Reflect.apply(
					(value: unknown) => value,
					undefined,
					[input],
				),
			);
			assert.equal(req.clinicName, "Стоматологическая клиника");
			assert.equal(req.clinicAddress, "—");
			assert.equal(req.clinicPhone, "—");
			assert.equal(req.clinicOgrn, "—");
			assert.equal(req.license, "—");
		}

		const validReq = extractClinicRequisites({
			clinicSettings: {
				profile: {
					brandName: "ДЕНТЕ Профиль",
					address: "г. Москва, ул. Примерная, 10",
					medicalLicenseNumber: "Л041-01137-77/001",
				},
			},
			organization: {
				name: "ООО ДЕНТЕ",
				phone: "+7 (495) 000-00-01",
				ogrn: "1027700000001",
				inn: "7701000001",
			},
		});
		assert.equal(validReq.clinicName, "ООО ДЕНТЕ");
		assert.equal(validReq.clinicAddress, "г. Москва, ул. Примерная, 10");
		assert.equal(validReq.clinicPhone, "+7 (495) 000-00-01");
		assert.equal(validReq.clinicOgrn, "1027700000001");
		assert.equal(validReq.clinicInn, "7701000001");
		assert.equal(validReq.license, "Л041-01137-77/001");
	});

	it("formatDateIsoInTimeZone and formatInClinicTz roll over midnight in clinic timezone instead of UTC", () => {
		const lateUtcInstant = new Date("2026-12-31T22:30:00.000Z");
		assert.equal(lateUtcInstant.toISOString().slice(0, 10), "2026-12-31");
		assert.equal(formatDateIsoInTimeZone(lateUtcInstant, "Europe/Moscow"), "2027-01-01");
		assert.equal(formatInClinicTz(lateUtcInstant, "Europe/Moscow", "HH:mm"), "01:30");
		assert.equal(formatDateIsoInTimeZone(lateUtcInstant, "Asia/Vladivostok"), "2027-01-01");
		assert.equal(formatInClinicTz(lateUtcInstant, "Asia/Vladivostok", "HH:mm"), "08:30");
		assert.equal(formatDateIsoInTimeZone(lateUtcInstant, "UTC"), "2026-12-31");
	});

	it("copyToClinicClipboard returns false on empty text and rejected clipboard without document, and true on success", async () => {
		assert.equal(await copyToClinicClipboard(""), false);

		const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		let copiedPayload = "";
		try {
			Object.defineProperty(globalThis, "document", { value: undefined, configurable: true });
			Object.defineProperty(globalThis, "navigator", {
				value: {
					clipboard: {
						writeText: async () => {
							throw new Error("Permission denied");
						},
					},
				},
				configurable: true,
			});
			assert.equal(await copyToClinicClipboard("Дневник приёма"), false);

			Object.defineProperty(globalThis, "navigator", {
				value: undefined,
				configurable: true,
			});
			assert.equal(await copyToClinicClipboard("Чековая лента"), false);

			Object.defineProperty(globalThis, "navigator", {
				value: {
					clipboard: {
						writeText: async (text: string) => {
							copiedPayload = text;
						},
					},
				},
				configurable: true,
			});
			assert.equal(await copyToClinicClipboard("Чековая лента #1"), true);
			assert.equal(copiedPayload, "Чековая лента #1");
		} finally {
			if (prevNavigator) {
				Object.defineProperty(globalThis, "navigator", prevNavigator);
			}
			if (prevDocument) {
				Object.defineProperty(globalThis, "document", prevDocument);
			}
		}
	});

	it("ClinicalSupportModals filters out corrupted non-record completedServices in warranty_passport", () => {
		const prevServices = useVisitStore.getState().completedServices;
		try {
			useVisitStore.setState({ completedServices: [] });
			const html = renderToStaticMarkup(
				React.createElement(ClinicalSupportModals, {
					effectiveActiveModal: "warranty_passport",
					isEmergencyModalOpen: false,
					setIsEmergencyModalOpen: () => {},
					isVoiceDictationModalOpen: false,
					setIsVoiceDictationModalOpen: () => {},
					isWarrantyModalOpen: true,
					setIsWarrantyModalOpen: () => {},
					isDoctorShiftModalOpen: false,
					setIsDoctorShiftModalOpen: () => {},
					isInformedConsentModalOpen: false,
					setIsInformedConsentModalOpen: () => {},
					activePatient: {
						id: "pat-w4",
						fullName: "Тестова Елена",
					},
					activeDoctor: {
						id: "doc-w4",
						fullName: "Д-р Смирнов",
					},
					dashboard: Reflect.apply(
						(value: unknown) => value,
						undefined,
						[
							{
								clinicSettings: {
									profile: {
										brandName: "ДЕНТЕ Тест",
										timezone: "Asia/Vladivostok",
									},
								},
							},
						],
					),
					activeAppointment: {
						id: "appt-w4",
						patientId: "pat-w4",
						completedServices: [
							null,
							"bad-service",
							["array-service"],
							{
								name: "Реставрация зуба 16",
								tooth: 16,
								code: "A16.07.002",
								date: "2026-12-30",
							},
						],
					},
					appendToEMKField: () => {},
				}),
			);

			assert.ok(html.includes("Завершенные этапы плана лечения (1 поз.)"));
			assert.ok(!html.includes("(4 поз.)"));
		} finally {
			useVisitStore.setState({ completedServices: prevServices });
		}
	});
});
