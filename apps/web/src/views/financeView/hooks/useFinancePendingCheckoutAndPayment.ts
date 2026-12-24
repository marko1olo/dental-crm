import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { kopecksToRubles, rublesToKopecks, type Dashboard, type Patient } from "@dental/shared";
import { rubAmountForInput } from "../../../rubAmountInput.js";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import type { PendingCheckout, PendingCheckoutService } from "../types.js";
import {
	resolveEffectiveBillingSummary,
	resolveEffectivePatient,
} from "../useFinanceView.js";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { subscribeClinicHashRoute } from "../../../router/hashRouteBus";
import { resolveActiveClinicQueryOrgId } from "../../../lib/query/index.js";

const PENDING_CHECKOUT_BASE_KEY = "dente_pending_checkout";
const PENDING_INVOICES_QUEUE_ENDPOINT = "/api/invoices/pending";
const QUEUE_LOAD_ERROR_MESSAGE =
	"Не удалось загрузить очередь оплаты — нет связи с сервером. Данные счетов сохранены.";

function readOptionalNonEmptyString(rec: Record<string, unknown>, key: string): string | undefined {
	const value = rec[key];
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function readOptionalFiniteNumber(rec: Record<string, unknown>, key: string): number | undefined {
	const value = rec[key];
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())) {
		const parsed = Number(value.trim());
		return Number.isFinite(parsed) ? parsed : undefined;
	}
	return undefined;
}

function parseServerInvoiceServices(rawItems: unknown, fallbackTitle: string, totalDueRub: number): PendingCheckoutService[] {
	if (Array.isArray(rawItems)) {
		const mapped: PendingCheckoutService[] = [];
		for (const item of rawItems) {
			if (!isPlainRecord(item)) continue;
			const name = readOptionalNonEmptyString(item, "name") ?? readOptionalNonEmptyString(item, "title");
			if (!name) continue;
			const priceRub =
				readOptionalFiniteNumber(item, "totalAmountRub") ??
				readOptionalFiniteNumber(item, "priceRub") ??
				readOptionalFiniteNumber(item, "unitPriceRub");
			const qty = readOptionalFiniteNumber(item, "quantity") ?? 1;
			mapped.push({
				name,
				quantity: qty > 0 ? qty : 1,
				...(priceRub !== undefined ? { priceRub } : {}),
			});
		}
		if (mapped.length > 0) return mapped;
	}
	return [
		{
			name: fallbackTitle,
			priceRub: totalDueRub,
			quantity: 1,
		},
	];
}

export function parseIssuedInvoicesQueuePayload(raw: unknown): PendingCheckout[] {
	const unwrapped = unwrapApiEnvelope(raw);
	const candidates: unknown = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.invoices)
			? unwrapped.invoices
			: isPlainRecord(raw) && Array.isArray(raw.invoices)
				? raw.invoices
				: isPlainRecord(raw) && Array.isArray(raw.data)
					? raw.data
					: [];

	if (!Array.isArray(candidates)) return [];

	const result: PendingCheckout[] = [];
	for (const entry of candidates) {
		if (!isPlainRecord(entry)) continue;
		const id = readOptionalNonEmptyString(entry, "id");
		const patientId = readOptionalNonEmptyString(entry, "patientId");
		if (!id || !patientId) continue;

		const status = readOptionalNonEmptyString(entry, "status");
		if (status && status !== "issued" && status !== "partially_paid") {
			continue;
		}

		const totalKopecksRaw = readOptionalFiniteNumber(entry, "totalAmountKopecks");
		const remainingKopecksRaw = readOptionalFiniteNumber(entry, "remainingAmountKopecks");
		const paidKopecksRaw = readOptionalFiniteNumber(entry, "paidAmountKopecks");
		const remainingRubRaw = readOptionalFiniteNumber(entry, "remainingAmountRub");
		const totalRubRaw = readOptionalFiniteNumber(entry, "totalAmountRub");

		let dueKopecks: number | undefined;
		if (remainingKopecksRaw !== undefined) {
			dueKopecks = Math.max(0, Math.round(remainingKopecksRaw));
		} else if (totalKopecksRaw !== undefined) {
			const paid = paidKopecksRaw !== undefined ? Math.max(0, Math.round(paidKopecksRaw)) : 0;
			dueKopecks = Math.max(0, Math.round(totalKopecksRaw) - paid);
		} else if (remainingRubRaw !== undefined) {
			dueKopecks = rublesToKopecks(Math.max(0, remainingRubRaw));
		} else if (totalRubRaw !== undefined) {
			dueKopecks = rublesToKopecks(Math.max(0, totalRubRaw));
		}

		if (dueKopecks === undefined || dueKopecks <= 0) {
			continue;
		}

		const totalDueRub = kopecksToRubles(dueKopecks);
		const invoiceLabel =
			readOptionalNonEmptyString(entry, "invoiceNumber") ??
			readOptionalNonEmptyString(entry, "number");
		const fallbackTitle = invoiceLabel
			? `Стоматологические услуги (${invoiceLabel})`
			: "Стоматологические услуги";
		const patientName = readOptionalNonEmptyString(entry, "patientName") ?? "";
		const patientPhone = readOptionalNonEmptyString(entry, "patientPhone");
		const visitId = readOptionalNonEmptyString(entry, "visitId");
		const createdAt = readOptionalNonEmptyString(entry, "createdAt");
		const parsedTimestamp = createdAt ? Date.parse(createdAt) : Number.NaN;

		result.push({
			patientId,
			patientName,
			...(patientPhone ? { patientPhone } : {}),
			...(visitId ? { visitId } : {}),
			invoiceId: id,
			services: parseServerInvoiceServices(entry.items, fallbackTitle, totalDueRub),
			totalDueRub,
			totalDueKopecks: dueKopecks,
			...(invoiceLabel ? { receiptNumber: invoiceLabel } : {}),
			timestamp: Number.isFinite(parsedTimestamp) ? parsedTimestamp : Date.now(),
			source: "server",
		});
	}

	return result;
}

export async function fetchIssuedInvoicesQueue(options?: {
	readonly signal?: AbortSignal | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}): Promise<PendingCheckout[]> {
	const fn = options?.fetchFn ?? (typeof fetch === "function" ? fetch : undefined);
	if (!fn) {
		return [];
	}

	const res = await fn(PENDING_INVOICES_QUEUE_ENDPOINT, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	if (!res.ok) {
		clientLogger.warn(
			"[FinancePendingCheckout] Сервер отклонил запрос очереди выставленных счетов",
			{ status: res.status },
			{ module: "Finance" },
		);
		throw new Error(QUEUE_LOAD_ERROR_MESSAGE);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err) {
		clientLogger.warn(
			"[FinancePendingCheckout] Некорректный JSON в ответе очереди выставленных счетов",
			err,
			{ module: "Finance" },
		);
		throw new Error(QUEUE_LOAD_ERROR_MESSAGE);
	}

	return parseIssuedInvoicesQueuePayload(raw);
}

export function getPendingCheckoutKey(item: Pick<PendingCheckout, "invoiceId" | "visitId" | "patientId">): string {
	if (item.invoiceId && item.invoiceId.trim().length > 0) {
		return `inv:${item.invoiceId.trim()}`;
	}
	if (item.visitId && item.visitId.trim().length > 0) {
		return `visit:${item.visitId.trim()}`;
	}
	return `pat:${item.patientId}`;
}

export function mergePendingCheckoutQueue(
	serverItems: readonly PendingCheckout[],
	localItem: PendingCheckout | null,
): PendingCheckout[] {
	const seenInvoiceIds = new Set<string>();
	const seenVisitIds = new Set<string>();
	const merged: PendingCheckout[] = [];

	for (const serverItem of serverItems) {
		const invId = serverItem.invoiceId?.trim();
		if (invId && seenInvoiceIds.has(invId)) continue;
		if (invId) seenInvoiceIds.add(invId);
		const visitId = serverItem.visitId?.trim();
		if (visitId) seenVisitIds.add(visitId);

		let hydrated: PendingCheckout = { ...serverItem, source: "server" };
		const matchesLocal =
			localItem !== null &&
			((Boolean(invId) && localItem.invoiceId?.trim() === invId) ||
				(Boolean(visitId) && localItem.visitId?.trim() === visitId));

		if (matchesLocal && localItem) {
			const hasRealServerItems =
				serverItem.services.length > 1 ||
				(serverItem.services.length === 1 &&
					!(serverItem.services[0]?.name ?? "").startsWith("Стоматологические услуги"));
			hydrated = {
				...hydrated,
				patientName: hydrated.patientName || localItem.patientName,
				patientPhone: hydrated.patientPhone ?? localItem.patientPhone,
				services:
					!hasRealServerItems && localItem.services.length > 0
						? localItem.services
						: hydrated.services,
			};
		}
		merged.push(hydrated);
	}

	if (localItem && typeof localItem.totalDueRub === "number" && localItem.totalDueRub > 0) {
		const localInvId = localItem.invoiceId?.trim();
		const localVisitId = localItem.visitId?.trim();
		const alreadyOnServer =
			(localInvId !== undefined && localInvId.length > 0 && seenInvoiceIds.has(localInvId)) ||
			(localVisitId !== undefined && localVisitId.length > 0 && seenVisitIds.has(localVisitId));
		if (!alreadyOnServer) {
			merged.push({
				...localItem,
				totalDueKopecks:
					localItem.totalDueKopecks ?? rublesToKopecks(localItem.totalDueRub),
				source: "local",
			});
		}
	}

	return merged;
}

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
	readonly fetchFn?: typeof fetch | undefined;
}

/**
 * useFinancePendingCheckoutAndPayment — Единый SSOT серверной очереди выставленных счетов
 * (GET /api/invoices?status=issued) и локального отложенного чека из визита,
 * с дедупликацией по invoiceId/visitId, честным Error/Retry и мгновенной гидратацией после оплаты.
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
		fetchFn,
	} = params;

	const activeOrgId =
		dashboard?.clinicSettings?.profile?.organizationId?.trim() ||
		resolveActiveClinicQueryOrgId();

	const [localPendingCheckout, setLocalPendingCheckout] = useState<PendingCheckout | null>(() =>
		readScopedPendingCheckout(activeOrgId),
	);
	const [serverQueue, setServerQueue] = useState<PendingCheckout[]>([]);
	const [isLoadingQueue, setIsLoadingQueue] = useState<boolean>(false);
	const [queueError, setQueueError] = useState<string | null>(null);
	const [selectedQueueKey, setSelectedQueueKey] = useState<string | null>(null);
	const abortRef = useRef<AbortController | null>(null);

	const loadServerQueue = useCallback(async () => {
		if (!fetchFn && typeof fetch !== "function") {
			return;
		}
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		setIsLoadingQueue(true);
		setQueueError(null);
		try {
			const items = await fetchIssuedInvoicesQueue({
				signal: controller.signal,
				fetchFn,
			});
			if (controller.signal.aborted) return;
			setServerQueue(items);
		} catch (err) {
			if (controller.signal.aborted) return;
			const msg =
				err instanceof Error && err.message.trim().length > 0
					? err.message
					: QUEUE_LOAD_ERROR_MESSAGE;
			clientLogger.warn("[FinancePendingCheckout] Ошибка загрузки серверной очереди оплаты", err, {
				module: "Finance",
			});
			setQueueError(msg);
		} finally {
			if (!controller.signal.aborted) {
				setIsLoadingQueue(false);
			}
		}
	}, [fetchFn]);

	useEffect(() => {
		setLocalPendingCheckout(readScopedPendingCheckout(activeOrgId));
		setSelectedQueueKey(null);
		void loadServerQueue();
		return () => {
			abortRef.current?.abort();
		};
	}, [activeOrgId, loadServerQueue]);

	useEffect(() => {
		const syncLocalCheckout = () => {
			const parsed = readScopedPendingCheckout(activeOrgId);
			if (parsed) {
				setLocalPendingCheckout(parsed);
				setSelectedQueueKey(getPendingCheckoutKey(parsed));
				if (parsed.autoOpen && onOpenSplitPayment) {
					onOpenSplitPayment();
				}
			}
		};
		const refreshAll = () => {
			syncLocalCheckout();
			void loadServerQueue();
		};
		const unsubReady = onClinicEvent("pending-checkout:ready", refreshAll);
		const unsubVisitCompleted = onClinicEvent("visit:completed", () => {
			void loadServerQueue();
		});
		const unsubInvoiceCreated = onClinicEvent("invoice:created", () => {
			void loadServerQueue();
		});
		const unsubInvoiceSettled = onClinicEvent("invoice:settled", () => {
			void loadServerQueue();
		});
		const unsubInvoicesUpdated = onClinicEvent("invoices:updated", () => {
			void loadServerQueue();
		});
		const unsubCashboxRefresh = onClinicEvent("cashbox:refresh", () => {
			void loadServerQueue();
		});
		const unsubPaymentCompleted = onClinicEvent("payment:completed", () => {
			void loadServerQueue();
		});
		const unsubRoute = subscribeClinicHashRoute(
			() => {
				syncLocalCheckout();
			},
			{ immediate: true },
		);

		const handleFocus = () => {
			void loadServerQueue();
		};
		const handleVisibility = () => {
			if (typeof document !== "undefined" && document.visibilityState === "visible") {
				void loadServerQueue();
			}
		};
		if (typeof window !== "undefined") {
			window.addEventListener("focus", handleFocus);
		}
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", handleVisibility);
		}

		return () => {
			unsubReady();
			unsubVisitCompleted();
			unsubInvoiceCreated();
			unsubInvoiceSettled();
			unsubInvoicesUpdated();
			unsubCashboxRefresh();
			unsubPaymentCompleted();
			unsubRoute();
			if (typeof window !== "undefined") {
				window.removeEventListener("focus", handleFocus);
			}
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", handleVisibility);
			}
		};
	}, [activeOrgId, onOpenSplitPayment, loadServerQueue]);

	const pendingQueue = useMemo(
		() => mergePendingCheckoutQueue(serverQueue, localPendingCheckout),
		[serverQueue, localPendingCheckout],
	);

	const pendingCheckout = useMemo<PendingCheckout | null>(() => {
		if (pendingQueue.length === 0) return null;
		if (selectedQueueKey) {
			const explicit = pendingQueue.find(
				(item) => getPendingCheckoutKey(item) === selectedQueueKey,
			);
			if (explicit) return explicit;
		}
		if (propsSelectedPatientId) {
			const byPatient = pendingQueue.find(
				(item) => item.patientId === propsSelectedPatientId,
			);
			if (byPatient) return byPatient;
		}
		return pendingQueue[0] ?? null;
	}, [pendingQueue, selectedQueueKey, propsSelectedPatientId]);

	const setPendingCheckout = useCallback(
		(next: PendingCheckout | null | ((prev: PendingCheckout | null) => PendingCheckout | null)) => {
			setLocalPendingCheckout((prev) => {
				const resolved = typeof next === "function" ? next(prev) : next;
				if (resolved) {
					setSelectedQueueKey(getPendingCheckoutKey(resolved));
				} else {
					setSelectedQueueKey(null);
				}
				return resolved;
			});
		},
		[],
	);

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

	const selectPendingCheckoutForPayment = useCallback(
		(item: PendingCheckout) => {
			setSelectedQueueKey(getPendingCheckoutKey(item));
			if (item.patientId && typeof setSelectedPatientId === "function") {
				setSelectedPatientId(item.patientId);
			}
			const formattedAmount = rubAmountForInput(item.totalDueRub);
			if (formattedAmount) {
				handleAmountChange(formattedAmount);
			}
			onOpenSplitPayment?.();
		},
		[setSelectedPatientId, handleAmountChange, onOpenSplitPayment],
	);

	const markCheckoutSettled = useCallback(
		(settledInvoiceId?: string | null) => {
			clearScopedPendingCheckout(activeOrgId);
			setLocalPendingCheckout(null);
			setSelectedQueueKey(null);
			setLocalPaymentAmount("");
			if (settledInvoiceId) {
				setServerQueue((prev) => prev.filter((item) => item.invoiceId !== settledInvoiceId));
			}
			void loadServerQueue();
		},
		[activeOrgId, loadServerQueue],
	);

	const handleRecordPayment = useCallback(async () => {
		const succeeded = await onRecordPayment();
		if (succeeded !== true) {
			return false;
		}
		markCheckoutSettled(pendingCheckout?.invoiceId);
		return true;
	}, [onRecordPayment, markCheckoutSettled, pendingCheckout?.invoiceId]);

	return {
		effectiveBillingSummary,
		effectivePatient,
		effectivePaymentAmount,
		handleAmountChange,
		handleRecordPayment,
		isLoadingQueue,
		markCheckoutSettled,
		pendingCheckout,
		pendingQueue,
		queueError,
		reloadPendingQueue: loadServerQueue,
		selectPendingCheckoutForPayment,
		setPendingCheckout,
	};
}
