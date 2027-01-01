import { formatClinicTime } from "@dental/shared/intl";
import { activeStaffUiLocaleState } from "../../../../i18n/activeLocaleState.js";
import { getEffectiveClinicTimezoneFromStore } from "../../../../lib/effectiveClinicTimezone.js";
import { AtolKkt10Emulator, ShtrihMKktEmulator } from "../../../../services/hardware/hardwareEmulators.js";
import type { TestReceiptResult } from "./kktTypes.js";

export async function printEmulatorReceipt(
	protocol: "atol" | "shtrih",
	cashier: string,
	options?: {
		readonly clinicTimezone?: string | null | undefined;
		readonly locale?: string | undefined;
	},
): Promise<{ result: TestReceiptResult | null; error?: string | undefined }> {
	await new Promise((r) => setTimeout(r, 300));
	const tz = getEffectiveClinicTimezoneFromStore({
		explicitTimezone: options?.clinicTimezone,
	});
	const locale = options?.locale?.trim() || activeStaffUiLocaleState.current;
	if (protocol === "atol") {
		const emulator = new AtolKkt10Emulator();
		const res = emulator.printFiscalReceipt({
			type: "sell",
			taxationType: "usn_income",
			operator: { name: cashier },
			items: [{ name: "Тестовая медицинская услуга (Первичный осмотр)", price: 10.0, quantity: 1, amount: 10.0, tax: { type: "vat_none" } }],
			total: 10.0,
			payments: [{ type: "cash", sum: 10.0 }],
		});
		if (res.success && res.fiscalDocumentNumber) {
			return {
				result: {
					docNum: String(res.fiscalDocumentNumber),
					fpd: res.fiscalSign ? String(res.fiscalSign) : null,
					qrString: res.qrCode || "",
					totalRub: 10.0,
					timestamp: formatClinicTime(new Date(), { timeZone: tz, locale }),
				},
			};
		}
		return { result: null, error: res.errorDescription };
	}
	const shtrih = new ShtrihMKktEmulator();
	const res = shtrih.printReceipt({
		operatorName: cashier,
		operationType: 1,
		totalKopecks: 1000,
		items: [{ name: "Тестовая медицинская услуга (Первичный осмотр)", priceKopecks: 1000, quantity: 1, vatRate: 6, paymentMethod: 4, paymentSubject: 4 }],
		cashKopecks: 1000,
	});
	if (res.success && res.fiscalDocNum) {
		return {
			result: {
				docNum: res.fiscalDocNum,
				fpd: res.fiscalSign || null,
				qrString: res.qrString || "",
				totalRub: 10.0,
				timestamp: formatClinicTime(new Date(), { timeZone: tz, locale }),
			},
		};
	}
	return { result: null, error: res.error };
}
