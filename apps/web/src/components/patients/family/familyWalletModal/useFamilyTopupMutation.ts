/**
 * apps/web/src/components/patients/family/familyWalletModal/useFamilyTopupMutation.ts
 * Topup mutation operation and state for family wallet.
 * Mandate 8b: strictly <= 120 lines.
 * Mandates 8e, 8i, 8ao: strict idempotency key & synchronous double-click protection.
 */

import {
	generateUuidV7,
	kopecksToRubles,
	parseKopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useCallback, useRef, useState } from "react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
	type FormatDisplayMoneyOptions,
} from "../../../../i18n/formatDisplayMoney";
import { isPlainRecord, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { topupFamilyWalletApi } from "../../../../services/patientsApi";
import { showToast } from "../../../GlobalToast";
import type { FamilyGroupDetails, TopupPaymentMethod } from "./types";

export interface UseFamilyTopupMutationArgs {
	readonly patientId: string;
	readonly familyData: FamilyGroupDetails | null;
	readonly notifyChanged: (newBalanceRub?: number) => Promise<void>;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function validatePositiveFamilyAmountDraft(
	rawAmount: string,
	currencyCode: WorldCurrencyCode,
	locale?: string | undefined,
):
	| { readonly ok: true; readonly minorUnits: bigint; readonly majorAmount: number }
	| { readonly ok: false; readonly errorMessage: string } {
	const moneyOpts: FormatDisplayMoneyOptions = {
		currencyCode,
		locale,
		trimWholeFraction: true,
	};
	const parsed = parseNonNegativeMajorDraft(rawAmount, currencyCode);
	if (parsed.kind === "invalid") {
		const meta = getCurrencyInputMeta(currencyCode);
		return {
			ok: false,
			errorMessage: `Проверьте сумму (пример: ${meta.example})`,
		};
	}
	if (parsed.kind === "empty" || parsed.minorUnits <= 0n) {
		return {
			ok: false,
			errorMessage: `Укажите сумму больше ${formatMajorDisplayMoney(0, moneyOpts)}`,
		};
	}
	return { ok: true, minorUnits: parsed.minorUnits, majorAmount: parsed.majorAmount };
}

export function useFamilyTopupMutation({
	patientId,
	familyData,
	notifyChanged,
	currencyCode,
	locale,
}: UseFamilyTopupMutationArgs) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const [submitting, setSubmitting] = useState(false);
	const inFlightRef = useRef(false);
	const [topupAmount, setTopupAmount] = useState("");
	const [topupPayerId, setTopupPayerId] = useState(patientId);
	const [topupMethod, setTopupMethod] = useState<TopupPaymentMethod>("card");
	const [topupComment, setTopupComment] = useState("");

	const handleExecuteTopup = useCallback(async () => {
		if (inFlightRef.current || submitting) return;
		if (!familyData?.id) return showToast("Семья не зарегистрирована", "error");
		const amountCheck = validatePositiveFamilyAmountDraft(
			topupAmount,
			effectiveCurrency,
			effectiveLocale,
		);
		if (!amountCheck.ok) return showToast(amountCheck.errorMessage, "error");

		const moneyOpts: FormatDisplayMoneyOptions = {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		};
		inFlightRef.current = true;
		setSubmitting(true);
		try {
			const payerId = topupPayerId || patientId;
			const clientMutationId = generateUuidV7();

			const parsedRaw = await topupFamilyWalletApi(
				{
					familyGroupId: familyData.id,
					amountRub: amountCheck.majorAmount,
					amountKopecks: Number(amountCheck.minorUnits),
					patientId: payerId,
					method: topupMethod === "sbp" ? "online" : topupMethod,
					comment: topupComment.trim() || undefined,
					clientMutationId,
				},
				{ idempotencyKey: clientMutationId },
			);
			const rawRec = isPlainRecord(parsedRaw) ? parsedRaw : null;
			const unwrapped = unwrapApiEnvelope(parsedRaw);
			const resObj = isPlainRecord(unwrapped) ? unwrapped : rawRec;

			showToast(
				`Семейный счёт пополнен на ${formatMinorDisplayMoney(amountCheck.minorUnits, moneyOpts)}`,
				"success",
			);
			setTopupAmount("");
			setTopupComment("");
			const rawNewBal = resObj ? Reflect.get(resObj, "newBalance") : undefined;
			const parsedBalance =
				typeof rawNewBal === "string" && rawNewBal
					? kopecksToRubles(parseKopecks(rawNewBal))
					: undefined;
			await notifyChanged(parsedBalance);
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось пополнить счет";
			showToast(msg, "error");
		} finally {
			inFlightRef.current = false;
			setSubmitting(false);
		}
	}, [
		effectiveCurrency,
		effectiveLocale,
		familyData?.id,
		notifyChanged,
		patientId,
		submitting,
		topupAmount,
		topupComment,
		topupMethod,
		topupPayerId,
	]);

	return {
		topupSubmitting: submitting,
		topupAmount,
		setTopupAmount,
		topupPayerId,
		setTopupPayerId,
		topupMethod,
		setTopupMethod,
		topupComment,
		setTopupComment,
		handleExecuteTopup,
	};
}
