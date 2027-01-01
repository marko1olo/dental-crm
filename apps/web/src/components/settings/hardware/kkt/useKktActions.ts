import { useState } from "react";
import { formatClinicTime } from "@dental/shared/intl";
import { getEffectiveClinicTimezoneFromStore } from "../../../../lib/effectiveClinicTimezone.js";
import { activeStaffUiLocaleState } from "../../../../i18n/activeLocaleState.js";
import { KktLanPrinterService } from "../../../../services/hardware/kktLanPrinter.js";
import { showToast } from "../../../GlobalToast.js";
import type { KktDeviceHealthStatus, CircuitBreakerTelemetry } from "../../../../services/hardware/hardwareTypes.js";
import type { TestReceiptResult } from "./kktTypes.js";
import { printEmulatorReceipt } from "./kktEmulatorService.js";
import { recordKktComDisconnect } from "../../../../services/telemetry/zeroPhiFrictionTracker.js";

interface KktOptions {
	protocol: "atol" | "shtrih";
	host: string;
	port: number;
	cashier: string;
	isEmulatorMode: boolean;
	initialLastReceipt?: TestReceiptResult | null | undefined;
	clinicTimezone?: string | null | undefined;
	locale?: string | undefined;
}

export interface KktPrintFeedbackOutcome {
	readonly receipt: TestReceiptResult;
	readonly toastMessage: string;
	readonly toastType: "success" | "warning";
}

export function buildLiveKktPrintFeedback(
	printRes: {
		readonly fiscalDocNum?: string | undefined;
		readonly fiscalSign?: string | undefined;
		readonly qrString?: string | undefined;
	},
	totalRub: number,
	timestamp: string,
): KktPrintFeedbackOutcome {
	const rawDocNum = printRes.fiscalDocNum?.trim() || "";
	const rawFpd = printRes.fiscalSign?.trim() || "";
	const hasDocNum = rawDocNum.length > 0;
	const hasFpd = rawFpd.length > 0;
	const fiscalMissing = !hasDocNum || !hasFpd;
	const receipt: TestReceiptResult = {
		docNum: hasDocNum ? rawDocNum : null,
		fpd: hasFpd ? rawFpd : null,
		qrString: printRes.qrString?.trim() || "",
		totalRub,
		timestamp,
		fiscalMissing,
	};
	if (fiscalMissing) {
		return {
			receipt,
			toastMessage:
				"Принтер принял задание, но не вернул номер чека и фискальный признак — проверьте бумажный чек или ленту ОФД.",
			toastType: "warning",
		};
	}
	return {
		receipt,
		toastMessage: `Фискальный чек №${rawDocNum} напечатан на ККТ`,
		toastType: "success",
	};
}

export function formatKktReceiptTimestamp(
	value: Date | string | number,
	options?: {
		readonly clinicTimezone?: string | null | undefined;
		readonly locale?: string | undefined;
	},
): string {
	const tz = getEffectiveClinicTimezoneFromStore({
		explicitTimezone: options?.clinicTimezone,
	});
	const locale = options?.locale?.trim() || activeStaffUiLocaleState.current;
	return formatClinicTime(value, { timeZone: tz, locale });
}

export function useKktActions({
	protocol,
	host,
	port,
	cashier,
	isEmulatorMode,
	initialLastReceipt = null,
	clinicTimezone,
	locale,
}: KktOptions) {
	const [healthStatus, setHealthStatus] = useState<KktDeviceHealthStatus | null>(null);
	const [isChecking, setIsChecking] = useState(false);
	const [isPrinting, setIsPrinting] = useState(false);
	const [circuitTelemetry, setCircuitTelemetry] = useState<CircuitBreakerTelemetry>(() =>
		KktLanPrinterService.getCircuitBreakerTelemetry(),
	);
	const [lastReceipt, setLastReceipt] = useState<TestReceiptResult | null>(initialLastReceipt);

	const handleSaveConfig = () => {
		KktLanPrinterService.setConfig({ protocol, host, port: Number(port), cashierFullName: cashier });
		showToast("Настройки ККТ сохранены", "success");
	};

	const handleCheckHealth = async () => {
		setIsChecking(true);
		try {
			if (isEmulatorMode) {
				const emuStatus: KktDeviceHealthStatus = {
					online: false, paperOk: true, coverClosed: true, fnPresent: false, fnFiscalized: false, latencyMs: 0,
					modelName: protocol === "atol" ? "АТОЛ 27Ф (эмулятор)" : "ШТРИХ-М-01Ф (эмулятор)",
					fnSerial: "", kktSerialNumber: "", shiftNumber: 0, checkedAt: new Date().toISOString(),
				};
				setHealthStatus(emuStatus);
				setCircuitTelemetry(KktLanPrinterService.getCircuitBreakerTelemetry());
				showToast("Режим эмулятора включён — реальная касса не опрашивалась", "info");
				return;
			}
			const res = await KktLanPrinterService.checkDeviceHealth({ host, port: Number(port), protocol });
			setHealthStatus(res);
			setCircuitTelemetry(KktLanPrinterService.getCircuitBreakerTelemetry());
			if (!res.online) {
				recordKktComDisconnect({
					portHint: String(port),
					protocol,
					errorCode: res.error ? "KKT_OFFLINE" : "KKT_TIMEOUT",
				});
			}
			showToast(res.online ? `Связь с ККТ установлена (${res.latencyMs} мс)` : `ККТ недоступна: ${res.error || "Таймаут сокета"}`, res.online ? "success" : "error");
		} catch (err) {
			showToast(`Ошибка проверки ККТ: ${err instanceof Error ? err.message : String(err)}`, "error");
		} finally {
			setIsChecking(false);
		}
	};

	const handlePrintTestReceipt = async () => {
		setIsPrinting(true);
		try {
			if (isEmulatorMode) {
				const emu = await printEmulatorReceipt(protocol, cashier, { clinicTimezone, locale });
				if (emu.result) {
					setLastReceipt(emu.result);
					showToast(`Тестовый чек ${protocol.toUpperCase()} №${emu.result.docNum} сформирован (ФПД: ${emu.result.fpd ?? "нет"})`, "success");
				} else {
					showToast(`Ошибка печати эмулятора: ${emu.error}`, "error");
				}
				return;
			}
			const printRes = await KktLanPrinterService.printReceipt({
				operationType: "income", cashierFullName: cashier,
				items: [{ name: "Тестовая услуга DENTE CRM", priceRub: 10.0, quantity: 1, amountRub: 10.0 }],
				totalRub: 10.0, cashRub: 10.0,
			});
			if (printRes.success) {
				const outcome = buildLiveKktPrintFeedback(
					printRes,
					10.0,
					formatKktReceiptTimestamp(new Date(), { clinicTimezone, locale }),
				);
				setLastReceipt(outcome.receipt);
				showToast(outcome.toastMessage, outcome.toastType);
			} else {
				recordKktComDisconnect({
					portHint: String(port),
					protocol,
					errorCode: "KKT_PRINT_FAILED",
				});
				showToast(`Сбой печати на ККТ: ${printRes.error || "Аппарат оффлайн"}`, "error");
			}
		} catch (err) {
			showToast(`Исключение при печати: ${err instanceof Error ? err.message : String(err)}`, "error");
		} finally {
			setIsPrinting(false);
			setCircuitTelemetry(KktLanPrinterService.getCircuitBreakerTelemetry());
		}
	};

	const handleResetCircuitBreaker = () => {
		KktLanPrinterService.resetCircuitBreaker();
		setCircuitTelemetry(KktLanPrinterService.getCircuitBreakerTelemetry());
		showToast("Подключение к кассовому аппарату сброшено, можно повторить печать", "info");
	};

	return {
		healthStatus, isChecking, isPrinting, circuitTelemetry, lastReceipt,
		handleSaveConfig, handleCheckHealth, handlePrintTestReceipt, handleResetCircuitBreaker,
	};
}
