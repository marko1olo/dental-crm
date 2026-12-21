import { useCallback, useEffect, useMemo, useState } from "react";
import type { Dashboard, Patient } from "@dental/shared";
import { rubAmountForInput } from "../../../rubAmountInput.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import type { PendingCheckout } from "../types.js";
import {
	resolveEffectiveBillingSummary,
	resolveEffectivePatient,
} from "../useFinanceView.js";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { subscribeClinicHashRoute } from "../../../router/hashRouteBus";
import { resolveActiveClinicQueryOrgId } from "../../../lib/query/index.js";

const PENDING_CHECKOUT_BASE_KEY = "dente_pending_checkout";

export function buildPendingCheckoutStorageKey(orgId?: string | null): string {
	const safeOrg = (orgId ?? "").trim();
	return safeOrg ? `${PENDING_CHECKOUT_BASE_KEY}:${safeOrg}` : PENDING_CHECKOUT_BASE_KEY;
}

export function readScopedPendingCheckout(orgId?: string | null): PendingCheckout | null {
	if (typeof window === "undefined") return null;
	const safeOrg = (orgId ?? "").trim();
	const scopedKey = buildPendingCheckoutStorageKey(safeOrg);
	try {
		const scopedRaw =
			window.sessionStorage?.getItem(scopedKey) ||
			window.localStorage?.getItem(scopedKey);
		const legacyRaw =
			scopedKey !== PENDING_CHECKOUT_BASE_KEY
				? window.sessionStorage?.getItem(PENDING_CHECKOUT_BASE_KEY) ||
					window.localStorage?.getItem(PENDING_CHECKOUT_BASE_KEY)
				: null;
		const raw = scopedRaw || legacyRaw;
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return null;
		const parsedOrgId = Reflect.get(parsed, "organizationId");
		if (
			typeof parsedOrgId === "string" &&
			parsedOrgId.trim() &&
			safeOrg &&
			parsedOrgId.trim() !== safeOrg
		) {
			return null;
		}
		return parsed as PendingCheckout;
	} catch (err) {
		clientLogger.warn("[FinancePendingCheckout] Не удалось прочитать dente_pending_checkout", err, {
			module: "Finance",
		});
		return null;
	}
}

export function clearScopedPendingCheckout(orgId?: string | null): void {
	if (typeof window === "undefined") return;
	const scopedKey = buildPendingCheckoutStorageKey(orgId);
	window.sessionStorage?.removeItem(scopedKey);
	window.localStorage?.removeItem(scopedKey);
	if (scopedKey !== PENDING_CHECKOUT_BASE_KEY) {
		window.sessionStorage?.removeItem(PENDING_CHECKOUT_BASE_KEY);
		window.localStorage?.removeItem(PENDING_CHECKOUT_BASE_KEY);
	}
}

export interface UseFinancePendingCheckoutAndPaymentParams {
	readonly billingSummary: Dashboard["billingSummary"] | null;
	readonly dashboard?: Dashboard | undefined;
	readonly documentPatient: Patient | null;
	readonly paymentAmount?: string | undefined;
	readonly onRecordPayment: () => boolean | void | Promise<boolean | void>;
	readonly setPaymentAmount?: ((val: string) => void) | undefined;
	readonly setSelectedPatientId?: ((id: string) => void) | undefined;
	readonly activePatient?: Patient | null | undefined;
	readonly selectedPatientId?: string | undefined;
	readonly onOpenSplitPayment?: (() => void) | undefined;
}

/**
 * useFinancePendingCheckoutAndPayment — Синхронизация отложенного чека из визита,
 * авто-расчет эффективной суммы долга и привязка активного пациента.
 * Делегирует вычисления каноническим резолверам useFinanceView (устранение 150 строк дублирования).
 */
export function useFinancePendingCheckoutAndPayment(params: UseFinancePendingCheckoutAndPaymentParams) {
	const {
		billingSummary,
		dashboard,
		documentPatient,
		paymentAmount = "",
		onRecordPayment,
		setPaymentAmount,
		setSelectedPatientId,
		activePatient: propsActivePatient,
		selectedPatientId: propsSelectedPatientId,
		onOpenSplitPayment,
	} = params;

	const activeOrgId =
		dashboard?.clinicSettings?.profile?.organizationId?.trim() ||
		resolveActiveClinicQueryOrgId();

	const [pendingCheckout, setPendingCheckout] = useState<PendingCheckout | null>(() =>
		readScopedPendingCheckout(activeOrgId),
	);

	useEffect(() => {
		setPendingCheckout(readScopedPendingCheckout(activeOrgId));
	}, [activeOrgId]);

	useEffect(() => {
		const syncPendingCheckout = () => {
			const parsed = readScopedPendingCheckout(activeOrgId);
			if (parsed) {
				setPendingCheckout(parsed);
				if (parsed.autoOpen && onOpenSplitPayment) {
					onOpenSplitPayment();
				}
			}
		};
		const unsubClinicEv_0 = onClinicEvent("pending-checkout:ready", () => { syncPendingCheckout(); });
		const unsubRoute = subscribeClinicHashRoute(
			() => {
				syncPendingCheckout();
			},
			{ immediate: true },
		);
		return () => {
			unsubClinicEv_0();
			unsubRoute();
		};
	}, [activeOrgId, onOpenSplitPayment]);

	const effectiveBillingSummary = useMemo(
		() => resolveEffectiveBillingSummary({ pendingCheckout, billingSummary }),
		[pendingCheckout, billingSummary],
	);

	const effectivePatient = useMemo(
		() =>
			resolveEffectivePatient({
				pendingCheckout,
				documentPatient,
				activePatient: propsActivePatient,
				selectedPatientId: propsSelectedPatientId,
				dashboard,
			}),
		[pendingCheckout, documentPatient, propsActivePatient, propsSelectedPatientId, dashboard],
	);

	const [localPaymentAmount, setLocalPaymentAmount] = useState<string>(() => {
		if (pendingCheckout?.totalDueRub && pendingCheckout.totalDueRub > 0) {
			return rubAmountForInput(pendingCheckout.totalDueRub);
		}
		if (effectiveBillingSummary?.totalDueRub && effectiveBillingSummary.totalDueRub > 0) {
			return rubAmountForInput(effectiveBillingSummary.totalDueRub);
		}
		return "";
	});

	const effectivePaymentAmount = paymentAmount || localPaymentAmount;

	const handleAmountChange = useCallback(
		(val: string) => {
			setLocalPaymentAmount(val);
			if (typeof setPaymentAmount === "function") {
				setPaymentAmount(val);
			}
		},
		[setPaymentAmount],
	);

	useEffect(() => {
		if (
			pendingCheckout &&
			typeof pendingCheckout.totalDueRub === "number" &&
			pendingCheckout.totalDueRub > 0
		) {
			const target = rubAmountForInput(pendingCheckout.totalDueRub);
			if (paymentAmount !== target && localPaymentAmount !== target) {
				setLocalPaymentAmount(target);
				if (typeof setPaymentAmount === "function") {
					setPaymentAmount(target);
				}
			}
		} else if (
			effectiveBillingSummary?.totalDueRub &&
			effectiveBillingSummary.totalDueRub > 0
		) {
			const target = rubAmountForInput(effectiveBillingSummary.totalDueRub);
			if (!paymentAmount && !localPaymentAmount) {
				setLocalPaymentAmount(target);
				if (typeof setPaymentAmount === "function") {
					setPaymentAmount(target);
				}
			}
		}
	}, [
		pendingCheckout,
		effectiveBillingSummary,
		paymentAmount,
		localPaymentAmount,
		setPaymentAmount,
	]);

	useEffect(() => {
		if (effectivePatient?.id && propsSelectedPatientId !== effectivePatient.id) {
			if (typeof setSelectedPatientId === "function") {
				setSelectedPatientId(effectivePatient.id);
			}
		}
	}, [effectivePatient, propsSelectedPatientId, setSelectedPatientId]);

	const handleRecordPayment = useCallback(async () => {
		const succeeded = await onRecordPayment();
		if (succeeded !== true) {
			return false;
		}
		clearScopedPendingCheckout(activeOrgId);
		setPendingCheckout(null);
		setLocalPaymentAmount("");
		return true;
	}, [activeOrgId, onRecordPayment]);

	return {
		effectiveBillingSummary,
		effectivePatient,
		effectivePaymentAmount,
		handleAmountChange,
		handleRecordPayment,
		pendingCheckout,
		setPendingCheckout,
	};
}
