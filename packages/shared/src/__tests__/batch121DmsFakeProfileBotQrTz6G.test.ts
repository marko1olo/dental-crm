import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_CLINIC_PROFILE,
	DEFAULT_STATUTORY_INSURANCE_CONTRACTS,
	convertRecordsToDmsRegistryData,
	generateBilateralAcceptanceActHtml,
	generateDmsA4PrintableHtml,
	generateDmsClaimXml,
	generateDmsConsolidatedInvoiceHtml,
} from "../insurance/catalogs/index.js";
import { generateDmsAcceptanceActA4Html } from "../insurance/registryModules/registryActBuilder.js";
import { BotDialogManager } from "../messaging/omnichannel/botDialogManager.js";
import {
	DYNAMIC_MESSAGE_MACROS,
	getDefaultMacroPreviewValues,
} from "../communications/messageTemplates.js";
import { buildFnsQrString } from "../fiscal/offlineBatch/zReportExtractor.js";

const FORBIDDEN_PHANTOM_REQUISITES = [
	"7701984210",
	"1027700198421",
	"Арбат",
	"Смирнов В.А.",
	"Иванова Е.С.",
	"ДЕНТЕ",
] as const;

const FORBIDDEN_TEMPLATE_BRANDS = [
	"ДЕНТЕ Премиум",
	"dente-8472",
	"dente.clinic",
	"+7 (495) 123-45-67",
] as const;

describe("Batch121 6G: DMS Fake Clinic Profile, Bot Dialog CSPRNG, Template Examples & QR Timezone", () => {
	it("1. DEFAULT_CLINIC_PROFILE is empty on Day 1 and leaks zero phantom requisites into DMS acts/XML", () => {
		assert.equal(DEFAULT_CLINIC_PROFILE.name, "");
		assert.equal(DEFAULT_CLINIC_PROFILE.inn, "");
		assert.equal(DEFAULT_CLINIC_PROFILE.ogrn, "");
		assert.equal(DEFAULT_CLINIC_PROFILE.address, "");
		assert.equal(DEFAULT_CLINIC_PROFILE.chiefDoctor, "");
		assert.equal(DEFAULT_CLINIC_PROFILE.headNurse, "");

		const bilateralHtml = generateBilateralAcceptanceActHtml({
			records: [
				{
					id: "r1",
					visitDate: "2026-12-30",
					patientFullName: "Пациент Тестовый",
					policyNumber: "POL-123",
					serviceName: "Осмотр",
					quantity: 1,
					unitPriceRub: 1500,
					dmsCoveredRub: 1500,
					patientPaidRub: 0,
				},
			],
		});
		const claimXml = generateDmsClaimXml({
			records: [],
			clinicTimezone: "Europe/Moscow",
			referenceDate: "2026-12-30T10:00:00.000Z",
		});
		const consolidatedHtml = generateDmsConsolidatedInvoiceHtml({
			records: [],
			clinicTimezone: "Europe/Moscow",
			referenceDate: "2026-12-30T10:00:00.000Z",
		});
		const contract = DEFAULT_STATUTORY_INSURANCE_CONTRACTS[0];
		assert.ok(contract);
		const a4Html = generateDmsA4PrintableHtml([], DEFAULT_CLINIC_PROFILE, contract, "2026", "Р-1");
		const registryData = convertRecordsToDmsRegistryData(
			[],
			DEFAULT_CLINIC_PROFILE,
			contract,
			"2026",
			"Р-1",
			{ clinicTimezone: "Europe/Moscow", referenceDate: "2026-12-30T10:00:00.000Z" },
		);
		const acceptanceActHtml = generateDmsAcceptanceActA4Html(registryData);

		for (const output of [bilateralHtml, claimXml, consolidatedHtml, a4Html, acceptanceActHtml]) {
			for (const forbidden of FORBIDDEN_PHANTOM_REQUISITES) {
				assert.equal(
					output.includes(forbidden),
					false,
					`DMS output leaked phantom requisite "${forbidden}"`,
				);
			}
		}

		// Day-1 HTML uses honest explicit placeholders instead of blank ", ИНН ."
		assert.ok(bilateralHtml.includes("Исполнитель: Не указано, ИНН не указан."));
		assert.ok(bilateralHtml.includes("<strong>ОТ ИСПОЛНИТЕЛЯ:</strong> Не указано"));
		assert.equal(bilateralHtml.includes("Исполнитель: , ИНН ."), false);
		assert.ok(a4Html.includes("<b>Не указано</b> (ИНН не указан)"));
		assert.ok(a4Html.includes('<div class="clinic-title">Не указано</div>'));
		assert.ok(acceptanceActHtml.includes("<b>Не указано</b>"));

		// Explicit clinic XML tags stay empty (no synthetic placeholder text inside <ИНН>)
		assert.ok(claimXml.includes("<Наименование></Наименование>"));
		assert.ok(claimXml.includes("<ИНН></ИНН>"));

		// Explicit real clinic profile is preserved verbatim and escaped
		const explicitHtml = generateBilateralAcceptanceActHtml({
			records: [],
			clinicInfo: {
				name: "ООО «Клиника Пример»",
				inn: "7707083893",
				ogrn: "1027700132195",
				address: "г. Казань, ул. Баумана, д. 10",
				chiefDoctor: "Орлова М.С.",
			},
		});
		assert.ok(explicitHtml.includes("Исполнитель: ООО «Клиника Пример», ИНН 7707083893."));
		assert.equal(explicitHtml.includes("Не указано"), false);
	});

	it("2. BotDialogManager creates unique CSPRNG dialogIds without calling Math.random()", () => {
		const originalRandom = Math.random;
		let mathRandomCalls = 0;
		Math.random = () => {
			mathRandomCalls += 1;
			return 0.5;
		};

		try {
			const manager = new BotDialogManager();
			const ids = new Set<string>();
			for (let i = 0; i < 20; i += 1) {
				const ctx = manager.getOrCreateContext("telegram", "org-b121", `user-${i}`);
				assert.match(ctx.dialogId, /^dlg_\d+_[0-9a-z]{5}$/);
				assert.equal(ids.has(ctx.dialogId), false, `Duplicate dialogId: ${ctx.dialogId}`);
				ids.add(ctx.dialogId);
			}
		} finally {
			Math.random = originalRandom;
		}
		assert.equal(mathRandomCalls, 0, "BotDialogManager must not call Math.random()");
	});

	it("3. buildFnsQrString formats midnight boundaries accurately in 3 timezones + default MSK", () => {
		const base = {
			issuedAtIso: "2026-12-31T22:30:00.000Z",
			totalRubFormatted: "1500.00",
			fnSerial: "7380440700123456",
			fiscalDocNumber: 42,
			fiscalSign: "1234567890",
			operationType: "income" as const,
		};

		assert.equal(
			buildFnsQrString({ ...base, timeZone: "UTC" }),
			"t=20261231T2230&s=1500.00&fn=7380440700123456&i=42&fp=1234567890&n=1",
		);
		assert.equal(
			buildFnsQrString({ ...base, timeZone: "Europe/Samara" }),
			"t=20270101T0230&s=1500.00&fn=7380440700123456&i=42&fp=1234567890&n=1",
		);
		assert.equal(
			buildFnsQrString({ ...base, timeZone: "Asia/Vladivostok" }),
			"t=20270101T0830&s=1500.00&fn=7380440700123456&i=42&fp=1234567890&n=1",
		);
		// Undefined / invalid timeZone / raw offset safely resolves to Europe/Moscow (+03:00)
		assert.equal(
			buildFnsQrString(base),
			"t=20270101T0130&s=1500.00&fn=7380440700123456&i=42&fp=1234567890&n=1",
		);
		assert.equal(
			buildFnsQrString({ ...base, timeZone: "Invalid/Zone" }),
			"t=20270101T0130&s=1500.00&fn=7380440700123456&i=42&fp=1234567890&n=1",
		);
		assert.equal(
			buildFnsQrString({ ...base, timeZone: "+04:00" }),
			"t=20270101T0130&s=1500.00&fn=7380440700123456&i=42&fp=1234567890&n=1",
		);
		// Return receipt sets n=2; blank fnSerial returns ""
		assert.equal(
			buildFnsQrString({ ...base, timeZone: "Europe/Samara", operationType: "income_return" }),
			"t=20270101T0230&s=1500.00&fn=7380440700123456&i=42&fp=1234567890&n=2",
		);
		assert.equal(buildFnsQrString({ ...base, fnSerial: "   " }), "");
		assert.throws(
			() => buildFnsQrString({ ...base, issuedAtIso: "not-a-date" }),
			RangeError,
		);
	});

	it("4. messageTemplates macro examples contain zero branded domains or fake phone numbers", () => {
		const previews = getDefaultMacroPreviewValues();
		assert.equal(previews["clinic_name"], "Ваша клиника");
		assert.equal(previews["clinic_phone"], "+7 (000) 000-00-00");
		assert.equal(previews["sbp_payment_link"], "https://sbp.nspk.ru/pay?id=example-payment");
		assert.equal(previews["portal_link"], "https://clinic.example/portal/p-example");

		for (const macro of DYNAMIC_MESSAGE_MACROS) {
			for (const forbidden of FORBIDDEN_TEMPLATE_BRANDS) {
				assert.equal(
					macro.example.includes(forbidden),
					false,
					`Macro ${macro.key} leaked "${forbidden}"`,
				);
			}
		}
	});
});
