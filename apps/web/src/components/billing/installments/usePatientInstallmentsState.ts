/**
 * apps/web/src/components/billing/installments/usePatientInstallmentsState.ts
 *
 * State and mutation management for PatientInstallmentsModal.
 * Strictly <= 120 lines per Mandate 8b.
 */

import { useState, useEffect, useRef } from "react";
import {
	type InstallmentPlan, type FiscalReceipt54FzResult, type TreatmentPresetType,
	generateInstallmentReminder,
	recordInstallmentPayment, TREATMENT_INSTALLMENT_PRESETS,
} from "../installmentsEngine.js";
import {
	kopecksToRubles,
	parseStrictRublesToKopecks,
	percentageOfKopecks,
	basisPointsFromPercent,
} from "@dental/shared";
import {
	isPlainRecord,
	readApiErrorMessage,
} from "../../../lib/apiResponseHandler.js";
import { fetchCashBoxesRawRequest } from "../../../services/cashboxApi.js";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders.js";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { showToast } from "../../GlobalToast.js";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext.js";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone.js";
import { usePatientInstallmentsApi, isUuid } from "../usePatientInstallmentsApi.js";
import type { PatientInstallmentsModalProps, InstallmentsSubView } from "./installmentsTypes.js";

function toInstallmentMonths(months: number): 3 | 6 | 10 | 12 | 18 | 24 {
	if (months === 3 || months === 6 || months === 10 || months === 12 || months === 18 || months === 24) return months;
	if (months <= 4) return 3;
	if (months <= 8) return 6;
	if (months <= 11) return 10;
	if (months <= 15) return 12;
	if (months <= 20) return 18;
	return 24;
}

export interface ClinicCashBoxItem {
	readonly id: string;
	readonly type: string;
	readonly isMain?: boolean | undefined;
	readonly isCashless?: boolean | undefined;
	readonly isLocked?: boolean | undefined;
}

export function pickCashBoxIdForMethod(
	boxes: readonly ClinicCashBoxItem[],
	method: "card" | "cash" | "sbp",
): string | undefined {
	const available = boxes.filter((b) => !b.isLocked);
	if (available.length === 0) return undefined;
	if (method === "cash") {
		return (
			available.find((b) => b.type === "main" && !b.isCashless)?.id ??
			available.find((b) => b.type === "extra" && !b.isCashless)?.id ??
			available.find((b) => b.isMain && !b.isCashless)?.id
		);
	}
	if (method === "sbp") {
		return (
			available.find((b) => b.type === "sbp")?.id ??
			available.find((b) => b.type === "cashless")?.id ??
			available.find(
				(b) =>
					b.isCashless &&
					b.type !== "dms" &&
					b.type !== "account" &&
					b.type !== "expenses",
			)?.id
		);
	}
	return (
		available.find((b) => b.type === "cashless")?.id ??
		available.find(
			(b) =>
				b.isCashless &&
				b.type !== "dms" &&
				b.type !== "account" &&
				b.type !== "sbp" &&
				b.type !== "expenses",
		)?.id
	);
}

export function usePatientInstallmentsState(props: PatientInstallmentsModalProps) {
	const {
		isOpen, patientId = "", patientName = "", patientPhone = "",
		clinicName = "",
		initialPlan, onPlanUpdate,
	} = props;

	const [plan, setPlan] = useState<InstallmentPlan | null>(() => initialPlan ?? null);
	const [isContractLoading, setIsContractLoading] = useState<boolean>(false);
	const [cashBoxes, setCashBoxes] = useState<readonly ClinicCashBoxItem[]>([]);
	const [activeSubView, setActiveSubView] = useState<InstallmentsSubView>("schedule");
	const [selectedPaymentItemId, setSelectedPaymentItemId] = useState<string | null>(null);
	const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<"card" | "cash" | "sbp">("card");
	const [customPayAmountRub, setCustomPayAmountRub] = useState<string>("");
	const [lastReceipt, setLastReceipt] = useState<FiscalReceipt54FzResult | null>(null);
	const [selectedPreset, setSelectedPreset] = useState<TreatmentPresetType>("aligners");
	const [newTotalRubles, setNewTotalRubles] = useState<string>("");
	const [newDownPaymentPercent, setNewDownPaymentPercent] = useState<number>(30);
	const [newMonthsCount, setNewMonthsCount] = useState<number>(10);

	const appLogic = useOptionalAppLogicContext();
	const authRef = useRef(appLogic?.auth);
	authRef.current = appLogic?.auth;
	const onPlanUpdateRef = useRef(onPlanUpdate);
	onPlanUpdateRef.current = onPlanUpdate;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const clinicTimezone = useEffectiveClinicTimezone();
	const hasInitialPlan = Boolean(initialPlan);
	const installmentsApi = usePatientInstallmentsApi({
		patientId,
		clinicTimezone,
		getMutationHeaders: () => authRef.current?.denteClinicalMutationHeaders?.() ?? {},
		getReadHeaders: () => authRef.current?.denteClinicalReadHeaders?.() ?? {},
	});
	const { fetchActiveContract } = installmentsApi;

	useEffect(() => {
		setActiveSubView("schedule");
		setSelectedPaymentItemId(null);
		setCustomPayAmountRub("");
		setNewTotalRubles("");
		setLastReceipt(null);
		setPlan(initialPlan ?? null);
	}, [isOpen, patientId, initialPlan]);

	useEffect(() => {
		if (!isOpen || !patientId || !isUuid(patientId) || hasInitialPlan) {
			return undefined;
		}
		const controller = new AbortController();
		setIsContractLoading(true);
		fetchActiveContract(controller.signal)
			.then((serverPlan) => {
				if (!controller.signal.aborted) {
					setPlan(serverPlan ?? null);
					if (serverPlan) {
						onPlanUpdateRef.current?.(serverPlan);
					}
				}
			})
			.catch((err: unknown) => {
				if (
					controller.signal.aborted ||
					(err instanceof Error && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.warn(
					"[usePatientInstallmentsState] Ошибка загрузки договора рассрочки",
					err,
					{ module: "Billing" },
				);
				showToast(
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить договор рассрочки — проверьте связь и откройте окно снова.",
					"error",
				);
			})
			.finally(() => {
				if (!controller.signal.aborted) {
					setIsContractLoading(false);
				}
			});
		return () => {
			controller.abort();
		};
	}, [isOpen, patientId, hasInitialPlan, fetchActiveContract, orgId, staffToken, clinicToken]);

	useEffect(() => {
		if (!isOpen) return undefined;
		const controller = new AbortController();
		const headers =
			authRef.current?.denteClinicalReadHeaders?.() ?? denteClinicalReadHeaders();
		const loadCashBoxes = async () => {
			try {
				const res = await fetchCashBoxesRawRequest({
					headers,
					signal: controller.signal,
				});
				if (controller.signal.aborted) return;
				if (!res.ok) {
					const errMsg = await readApiErrorMessage(
						res,
						"Не удалось загрузить кассы — попробуйте открыть окно ещё раз",
					);
					clientLogger.warn(
						"[usePatientInstallmentsState] Ошибка загрузки касс",
						{ status: res.status, message: errMsg },
						{ module: "Billing" },
					);
					if (!controller.signal.aborted) {
						showToast(errMsg, "error");
					}
					return;
				}
				const json: unknown = await res.json();
				const raw = isPlainRecord(json) && json.data !== undefined ? json.data : json;
				if (!controller.signal.aborted && Array.isArray(raw)) {
					setCashBoxes(
						raw
							.filter(isPlainRecord)
							.map((b) => ({
								id: String(b.id ?? ""),
								type: String(b.type ?? "main"),
								isMain: Boolean(b.isMain),
								isCashless: Boolean(b.isCashless),
								isLocked: Boolean(b.isLocked),
							}))
							.filter((b) => b.id.length > 0),
					);
				}
			} catch (err: unknown) {
				if (
					controller.signal.aborted ||
					(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.warn(
					"[usePatientInstallmentsState] Сетевая ошибка загрузки касс",
					err,
					{ module: "Billing" },
				);
				if (!controller.signal.aborted) {
					showToast("Нет связи с сервером — не удалось загрузить кассы. Проверьте интернет и откройте окно снова.", "error");
				}
			}
		};
		void loadCashBoxes();
		return () => {
			controller.abort();
		};
	}, [isOpen, orgId, staffToken, clinicToken]);

	const handleInitiateQuickPay = (itemId?: string) => {
		if (!plan) {
			showToast("Сначала оформите договор рассрочки для пациента", "info");
			setActiveSubView("create_preset");
			return;
		}
		const target = itemId ? plan.schedule.find((s) => s.id === itemId) : plan.nextPaymentDueItem || plan.schedule.find((s) => s.paidKopecks < s.amountKopecks);
		if (!target) { showToast("Все платежи по рассрочке уже внесены", "success"); return; }
		setSelectedPaymentItemId(target.id);
		setCustomPayAmountRub(String(kopecksToRubles(target.amountKopecks - target.paidKopecks)));
		setActiveSubView("quick_pay");
	};

	const handleExecutePayment = async () => {
		if (!plan || !selectedPaymentItemId) return;
		const target = plan.schedule.find((s) => s.id === selectedPaymentItemId);
		if (!target) return;
		const parsedKop = parseStrictRublesToKopecks(customPayAmountRub);
		if (parsedKop === null || parsedKop <= 0) {
			showToast("Укажите сумму платежа больше нуля — например, 5 000 или 1 250,50.", "error");
			return;
		}
		const enteredKop = parsedKop;
		try {
			if (!isUuid(selectedPaymentItemId)) {
				throw new Error("Сначала сохраните договор рассрочки, чтобы принять по нему оплату.");
			}
			const cashBoxId = pickCashBoxIdForMethod(cashBoxes, selectedPaymentMethod);
			if (cashBoxes.length > 0 && !cashBoxId) {
				showToast(
					"Для выбранного способа оплаты нет подходящего кассового счёта. Выберите другой способ оплаты или добавьте нужную кассу в настройках.",
					"error",
				);
				return;
			}
			const payResult = await installmentsApi.payTranche(selectedPaymentItemId, {
				amountPaidKopecks: enteredKop,
				paymentMethod: selectedPaymentMethod,
				...(cashBoxId ? { cashBoxId } : {}),
				patientName,
				patientPhone,
			});
			if (!payResult) {
				throw new Error("Не удалось сохранить платёж — проверьте связь и нажмите «Оплатить» ещё раз.");
			}
			if (payResult.isDuplicate) {
				const syncedPlan =
					payResult.updatedPlan ??
					(await fetchActiveContract().catch((reloadErr: unknown) => {
						clientLogger.warn(
							"[usePatientInstallmentsState] Не удалось обновить график рассрочки после повтора оплаты",
							reloadErr,
							{ module: "Billing" },
						);
						return null;
					}));
				if (syncedPlan) {
					setPlan(syncedPlan);
					onPlanUpdateRef.current?.(syncedPlan);
				}
				setActiveSubView("schedule");
				setSelectedPaymentItemId(null);
				setCustomPayAmountRub("");
				showToast(
					"Этот платёж уже был записан раньше — повторно деньги не списаны.",
					"info",
				);
				return;
			}
			try {
				const { updatedPlan, receipt } = recordInstallmentPayment({
					plan, paymentItemId: selectedPaymentItemId, paidAmountKopecks: enteredKop,
					paymentMethod: selectedPaymentMethod, paidAtIso: new Date().toISOString(),
				});
				setPlan(updatedPlan); setLastReceipt(receipt); onPlanUpdate?.(updatedPlan); setActiveSubView("schedule");
				showToast(`Платёж ${receipt.formattedAmount} принят. Чек ${receipt.receiptNumber} сформирован.`, "success");
			} catch (receiptErr) {
				// S55 P1: без реквизитов реальной ККТ чек не выпускается — платёж
				// на сервере зафиксирован, но синтетический чек не показываем.
				if (receiptErr instanceof Error && receiptErr.message.startsWith("FISCAL_RECEIPT_NOT_ISSUED")) {
					try {
						const refreshedPlan = payResult.updatedPlan ?? (await fetchActiveContract());
						if (refreshedPlan) {
							setPlan(refreshedPlan);
							onPlanUpdateRef.current?.(refreshedPlan);
						}
					} catch (reloadErr: unknown) {
						clientLogger.warn(
							"[usePatientInstallmentsState] Не удалось обновить график рассрочки после оплаты",
							reloadErr,
							{ module: "Billing" },
						);
					}
					setActiveSubView("schedule");
					setSelectedPaymentItemId(null);
					setCustomPayAmountRub("");
					showToast(
						"Платёж принят, но чек не напечатался. Проверьте подключение кассы и распечатайте чек из истории оплат.",
						"warning",
					);
					return;
				}
				throw receiptErr;
			}
		} catch (err) {
			showToast(err instanceof Error ? err.message : "Не удалось провести платёж — деньги не списаны, попробуйте ещё раз", "error");
		}
	};

	const reminderData = plan
		? generateInstallmentReminder({ patientName, clinicName, plan })
		: null;

	const handleCreateNewPlan = async () => {
		const totalKop = parseStrictRublesToKopecks(newTotalRubles);
		if (totalKop === null || totalKop <= 0) {
			showToast("Укажите сумму договора больше нуля — например, 120 000.", "error");
			return;
		}
		if (newDownPaymentPercent < 0 || newDownPaymentPercent >= 100) {
			showToast("Первоначальный взнос должен быть меньше 100% суммы договора.", "error");
			return;
		}
		const downPaymentKop = percentageOfKopecks(totalKop, basisPointsFromPercent(newDownPaymentPercent));
		const validMonths = toInstallmentMonths(newMonthsCount);
		const presetCfg = TREATMENT_INSTALLMENT_PRESETS[selectedPreset];

		if (!isUuid(patientId)) {
			showToast("Выберите пациента, чтобы оформить рассрочку", "error");
			return;
		}

		try {
			const cashBoxId = pickCashBoxIdForMethod(cashBoxes, selectedPaymentMethod);
			if (downPaymentKop > 0 && cashBoxes.length > 0 && !cashBoxId) {
				showToast(
					"Для выбранного способа оплаты нет подходящего кассового счёта. Выберите другой способ оплаты или добавьте нужную кассу в настройках.",
					"error",
				);
				return;
			}
			const serverPlan = await installmentsApi.createContract({
				patientId,
				patientName,
				patientPhone,
				totalAmountRub: kopecksToRubles(totalKop),
				downPaymentRub: kopecksToRubles(downPaymentKop),
				monthsCount: validMonths,
				...(cashBoxId ? { cashBoxId } : {}),
				notes: presetCfg.notes,
			});
			if (serverPlan) {
				setPlan(serverPlan);
				onPlanUpdate?.(serverPlan);
				setActiveSubView("schedule");
				showToast(`Договор рассрочки ${serverPlan.contractNumber} оформлен`, "success");
				return;
			}
			showToast("Не удалось сохранить договор рассрочки — данные остались в форме, попробуйте ещё раз", "error");
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось сохранить договор рассрочки — попробуйте ещё раз";
			showToast(msg, "error");
		}
	};

	return {
		plan, setPlan, isContractLoading, activeSubView, setActiveSubView, selectedPaymentItemId, setSelectedPaymentItemId,
		selectedPaymentMethod, setSelectedPaymentMethod, customPayAmountRub, setCustomPayAmountRub,
		lastReceipt, setLastReceipt, selectedPreset, setSelectedPreset, newTotalRubles, setNewTotalRubles,
		newDownPaymentPercent, setNewDownPaymentPercent, newMonthsCount, setNewMonthsCount,
		reminderData, handleInitiateQuickPay, handleExecutePayment, handleCreateNewPlan,
	};
}
