import { useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { readApiErrorMessage } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import {
	introduceCashToCashboxApi,
	withdrawCashFromCashboxApi,
} from "../cashShiftService";
import { showToast } from "../../GlobalToast";

export interface UseMobileShiftCashOperationsParams {
	readonly cashInDrawerRub: number;
	readonly shiftNumber?: number | undefined;
	readonly setIsCashInSheetOpen: (val: boolean) => void;
	readonly setIsCashOutSheetOpen: (val: boolean) => void;
}

export function useMobileShiftCashOperations({
	cashInDrawerRub,
	shiftNumber,
	setIsCashInSheetOpen,
	setIsCashOutSheetOpen,
}: UseMobileShiftCashOperationsParams) {
	const [cashInAmount, setCashInAmount] = useState<number>(3000);
	const [cashInReason, setCashInReason] = useState<string>("Разменная монета на начало смены");
	const [isSubmittingCashIn, setIsSubmittingCashIn] = useState(false);
	const [cashOutMode, setCashOutMode] = useState<"full" | "keep_float" | "z_only">("keep_float");
	const [isSubmittingCashOut, setIsSubmittingCashOut] = useState(false);

	const handleConfirmCashIn = async () => {
		if (isSubmittingCashIn) return;
		if (cashInAmount <= 0) {
			showToast("Укажите корректную сумму внесения", "warning");
			return;
		}
		setIsSubmittingCashIn(true);
		try {
			await introduceCashToCashboxApi({
				amountRub: cashInAmount,
				reasonText: cashInReason,
				typeAlias: "change_float",
			});
			showToast(`Внесено в кассу: ${cashInAmount} ₽ (${cashInReason})`, "success");
			setIsCashInSheetOpen(false);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось провести внесение наличных";
			showToast(msg, "error");
		} finally {
			setIsSubmittingCashIn(false);
		}
	};

	const handleConfirmCashOutAndZReport = async () => {
		if (isSubmittingCashOut) return;
		setIsSubmittingCashOut(true);
		try {
			const withdrawAmount =
				cashOutMode === "full"
					? cashInDrawerRub
					: cashOutMode === "keep_float"
						? Math.max(0, cashInDrawerRub - 3000)
						: 0;

			if (withdrawAmount > 0) {
				await withdrawCashFromCashboxApi({
					amountRub: withdrawAmount,
					reasonText: "Инкассация выручки за смену в главную кассу",
					typeAlias: "encashment",
				});
			}

			const resClose = await fetch("/api/cashbox/shift/close", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					...(shiftNumber !== undefined ? { shiftNumber } : {}),
					force: true,
				}),
			});
			if (!resClose.ok) {
				const message = await readApiErrorMessage(resClose, "Ошибка закрытия смены");
				throw new Error(message);
			}

			showToast(`Фискальный Z-отчёт смены снят. Инкассировано: ${withdrawAmount} ₽`, "success");
			setIsCashOutSheetOpen(false);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось закрыть смену и снять Z-отчёт";
			showToast(msg, "error");
		} finally {
			setIsSubmittingCashOut(false);
		}
	};

	return {
		cashInAmount,
		setCashInAmount,
		cashInReason,
		setCashInReason,
		isSubmittingCashIn,
		cashOutMode,
		setCashOutMode,
		isSubmittingCashOut,
		handleConfirmCashIn,
		handleConfirmCashOutAndZReport,
	};
}
