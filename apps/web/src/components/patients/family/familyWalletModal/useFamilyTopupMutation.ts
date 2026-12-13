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
	safeParseKopecks,
} from "@dental/shared";
import { useCallback, useRef, useState } from "react";
import { money } from "../../../../AppHelpers";
import { isPlainRecord, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { topupFamilyWalletApi } from "../../../../services/patientsApi";
import { showToast } from "../../../GlobalToast";
import type { FamilyGroupDetails, TopupPaymentMethod } from "./types";

export interface UseFamilyTopupMutationArgs {
	readonly patientId: string;
	readonly familyData: FamilyGroupDetails | null;
	readonly notifyChanged: (newBalanceRub?: number) => Promise<void>;
}

export function useFamilyTopupMutation({
	patientId,
	familyData,
	notifyChanged,
}: UseFamilyTopupMutationArgs) {
	const [submitting, setSubmitting] = useState(false);
	const inFlightRef = useRef(false);
	const [topupAmount, setTopupAmount] = useState("");
	const [topupPayerId, setTopupPayerId] = useState(patientId);
	const [topupMethod, setTopupMethod] = useState<TopupPaymentMethod>("card");
	const [topupComment, setTopupComment] = useState("");

	const handleExecuteTopup = useCallback(async () => {
		if (inFlightRef.current || submitting) return;
		const cleanAmount = topupAmount.replace(",", ".").trim();
		const amountKopecks = safeParseKopecks(cleanAmount) ?? 0;
		if (!familyData?.id) return showToast("Семья не зарегистрирована", "error");
		if (!cleanAmount || amountKopecks <= 0)
			return showToast("Укажите сумму > 0 ₽", "error");

		const num = kopecksToRubles(amountKopecks);
		inFlightRef.current = true;
		setSubmitting(true);
		try {
			const payerId = topupPayerId || patientId;
			const clientMutationId = generateUuidV7();

			const parsedRaw = await topupFamilyWalletApi(
				{
					familyGroupId: familyData.id,
					amountRub: num,
					amountKopecks,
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

			showToast(`Семейный счет пополнен на ${money(num)}`, "success");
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
