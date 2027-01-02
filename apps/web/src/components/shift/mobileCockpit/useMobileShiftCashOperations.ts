import { useState } from "react";
import { kopecksSub, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
import { readApiErrorMessage } from "../../../lib/apiResponseHandler";
import { closeCashboxShiftRequest } from "../../../services/cashboxApi";
import {
	introduceCashToCashboxApi,
	withdrawCashFromCashboxApi,
} from "../cashShiftService";
import { showToast } from "../../GlobalToast";

export interface UseMobileShiftCashOperationsParams {
	readonly cashInDrawerRub: number | null | undefined;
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
	const { t, formatMoney } = useClinicLocale();
	const [cashInAmount, setCashInAmount] = useState<number>(0);
	const [cashInReason, setCashInReason] = useState<string>(() => t("nav.shiftMobileCashInReasonFloat"));
	const [isSubmittingCashIn, setIsSubmittingCashIn] = useState(false);
	const [cashOutMode, setCashOutMode] = useState<"full" | "keep_float" | "z_only">("keep_float");
	const [keepFloatAmount, setKeepFloatAmount] = useState<number>(0);
	const [isSubmittingCashOut, setIsSubmittingCashOut] = useState(false);

	const handleConfirmCashIn = async () => {
		if (isSubmittingCashIn) return;
		if (cashInAmount <= 0) {
			showToast(t("nav.shiftMobileCashInBadAmount"), "warning");
			return;
		}
		setIsSubmittingCashIn(true);
		try {
			await introduceCashToCashboxApi({
				amountRub: cashInAmount,
				reasonText: cashInReason,
				typeAlias: "change_float",
			});
			showToast(
				t("nav.shiftMobileCashInSuccess", {
					amount: formatMoney(rublesToKopecks(cashInAmount)),
					reason: cashInReason,
				}),
				"success",
			);
			setIsCashInSheetOpen(false);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : t("nav.shiftMobileCashInErr");
			showToast(msg, "error");
		} finally {
			setIsSubmittingCashIn(false);
		}
	};

	const handleConfirmCashOutAndZReport = async () => {
		if (isSubmittingCashOut) return;
		setIsSubmittingCashOut(true);
		try {
			const knownCashRub =
				typeof cashInDrawerRub === "number" && Number.isFinite(cashInDrawerRub)
					? cashInDrawerRub
					: null;
			const withdrawAmount =
				knownCashRub === null
					? 0
					: cashOutMode === "full"
						? Math.max(0, knownCashRub)
						: cashOutMode === "keep_float"
							? kopecksToRubles(
									Math.max(
										0,
										kopecksSub(
											rublesToKopecks(knownCashRub),
											rublesToKopecks(Math.max(0, keepFloatAmount)),
										),
									),
								)
							: 0;

			if (withdrawAmount > 0) {
				await withdrawCashFromCashboxApi({
					amountRub: withdrawAmount,
					reasonText: t("nav.shiftMobileEncashReason"),
					typeAlias: "encashment",
				});
			}

			const resClose = await closeCashboxShiftRequest({
				...(shiftNumber !== undefined ? { shiftNumber } : {}),
				force: true,
			});
			if (!resClose.ok) {
				const message = await readApiErrorMessage(resClose, t("nav.shiftMobileCloseShiftErr"));
				throw new Error(message);
			}

			showToast(
				t("nav.shiftMobileCashOutSuccess", {
					amount: formatMoney(rublesToKopecks(withdrawAmount)),
				}),
				"success",
			);
			setIsCashOutSheetOpen(false);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : t("nav.shiftMobileCashOutErr");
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
		keepFloatAmount,
		setKeepFloatAmount,
		isSubmittingCashOut,
		handleConfirmCashIn,
		handleConfirmCashOutAndZReport,
	};
}
