/**
 * apps/web/src/components/patients/family/familyWalletModal/useFamilySpendMutation.ts
 * Spend mutation operation for family wallet. Mandate 8b: <= 120 lines.
 */
import {
	generateUuidV7,
	getCurrencySpec,
	majorToMinorUnits,
} from "@dental/shared";
import { useCallback, useRef, useState } from "react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
	type FormatDisplayMoneyOptions,
} from "../../../../i18n/formatDisplayMoney";
import { spendFamilyWalletApi } from "../../../../services/patientsApi";
import { showToast } from "../../../GlobalToast";
import type { UseFamilySpendMutationArgs } from "./types";
import { validatePositiveFamilyAmountDraft } from "./useFamilyTopupMutation";

export type { UseFamilySpendMutationArgs } from "./types";

export function useFamilySpendMutation(args: UseFamilySpendMutationArgs) {
	const {
		patientId,
		familyData,
		familyBalanceNumeric,
		spendingPermissions,
		notifyChanged,
		currencyCode,
		locale,
	} = args;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const [submitting, setSubmitting] = useState(false);
	const inFlightRef = useRef(false);
	const [spendAmount, setSpendAmount] = useState("");
	const [spendPatientId, setSpendPatientId] = useState(patientId);
	const [spendNote, setSpendNote] = useState("");

	const handleExecuteSpend = useCallback(async () => {
		if (inFlightRef.current || submitting) return;
		if (!familyData?.id) return showToast("Семья не зарегистрирована", "error");
		const amountCheck = validatePositiveFamilyAmountDraft(
			spendAmount,
			effectiveCurrency,
			effectiveLocale,
		);
		if (!amountCheck.ok) return showToast(amountCheck.errorMessage, "error");

		const moneyOpts: FormatDisplayMoneyOptions = {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		};
		const spec = getCurrencySpec(effectiveCurrency);
		const familyBalanceMinorUnits =
			Number.isFinite(familyBalanceNumeric) && familyBalanceNumeric > 0
				? majorToMinorUnits(
						familyBalanceNumeric.toFixed(spec.minorUnitDigits),
						effectiveCurrency,
					)
				: 0n;
		if (amountCheck.minorUnits > familyBalanceMinorUnits)
			return showToast(
				`Недостаточно средств. Баланс: ${formatMajorDisplayMoney(familyBalanceNumeric, moneyOpts)}`,
				"error",
			);
		if (spendPatientId && spendingPermissions[spendPatientId] === false)
			return showToast("Списание запрещено", "error");

		inFlightRef.current = true;
		setSubmitting(true);
		try {
			const targetPatientId = spendPatientId || patientId;
			const payerId = familyData.headPatientId || patientId;
			const clientMutationId = generateUuidV7();

			await spendFamilyWalletApi(
				{
					familyGroupId: familyData.id,
					patientId: targetPatientId,
					payerPatientId: payerId,
					amountRub: amountCheck.majorAmount,
					amountKopecks: Number(amountCheck.minorUnits),
					clientMutationId,
				},
				{ idempotencyKey: clientMutationId },
			);

			showToast(
				`Списано ${formatMinorDisplayMoney(amountCheck.minorUnits, moneyOpts)} с семейного баланса`,
				"success",
			);
			setSpendAmount("");
			setSpendNote("");
			await notifyChanged();
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось списать средства",
				"error",
			);
		} finally {
			inFlightRef.current = false;
			setSubmitting(false);
		}
	}, [
		effectiveCurrency,
		effectiveLocale,
		familyBalanceNumeric,
		familyData?.headPatientId,
		familyData?.id,
		notifyChanged,
		patientId,
		spendAmount,
		spendPatientId,
		spendingPermissions,
		submitting,
	]);

	return {
		spendSubmitting: submitting,
		spendAmount,
		setSpendAmount,
		spendPatientId,
		setSpendPatientId,
		spendNote,
		setSpendNote,
		handleExecuteSpend,
	};
}
