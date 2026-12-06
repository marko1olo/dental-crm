import { useCallback, useEffect, useState } from "react";
import { generateUuidV7, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { showToast } from "../../../GlobalToast";
import { isPlainRecord, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { useOfflineStore } from "../../../../store/offlineStore";
import type { DepositOperationRecord, OperationMode, PaymentMethod, TargetWallet } from "./types";
import type { PatientGeneralInfo } from "../PatientGeneralInfoTab";

async function safeReadJsonBody(res: Response): Promise<unknown> {
	try {
		const text = await res.text();
		if (!text.trim()) return null;
		return JSON.parse(text);
	} catch (err) {
		clientLogger.warn("[useDepositOperations] Failed to parse JSON response", err, { status: res.status });
		return null;
	}
}

function toPaymentMethod(value: unknown): PaymentMethod {
	switch (value) {
		case "cash":
		case "card":
		case "sbp":
			return value;
		default:
			return "card";
	}
}

function extractApiErrorMessage(raw: unknown, fallback: string): string {
	if (isPlainRecord(raw)) {
		if (typeof raw.message === "string" && raw.message) return raw.message;
		if (typeof raw.error === "string" && raw.error) return raw.error;
	}
	return fallback;
}

function isNetworkFailure(err: unknown): boolean {
	if (err instanceof TypeError) return true;
	const msg = err instanceof Error ? err.message.toLowerCase() : "";
	return msg.includes("failed to fetch") || msg.includes("network") || msg.includes("err_internet_disconnected");
}

function mapMethodToLabel(method: string): string {
	switch (method) {
		case "card":
			return "Банковская карта";
		case "cash":
			return "Наличные";
		case "sbp":
			return "СБП (QR-код)";
		case "family_wallet":
		case "pool":
			return "Семейный счёт";
		case "other":
			return "Бонусы / Зачёт";
		default:
			return "Безналичный расчёт";
	}
}

export async function fetchDepositOperationsHistory(
	patient: PatientGeneralInfo | null | undefined,
): Promise<{ records: DepositOperationRecord[]; error: string | null }> {
	if (!patient?.id) {
		return { records: [], error: null };
	}

	let warningError: string | null = null;
	const headers = { "Content-Type": "application/json", ...denteClinicalReadHeaders() };
	const billingPromise = fetch(`/api/billing/payments?patientId=${encodeURIComponent(patient.id)}`, { headers });
	const familyPromise = patient.familyGroupId
		? fetch(`/api/finance/family/${encodeURIComponent(patient.familyGroupId)}/history`, { headers })
		: Promise.resolve(null);

	const [billingHttpRes, familyHttpRes] = await Promise.all([billingPromise, familyPromise]);

	if (!billingHttpRes.ok) {
		throw new Error(`Ошибка загрузки истории операций аванса (HTTP ${billingHttpRes.status})`);
	}

	const billingRes = await safeReadJsonBody(billingHttpRes);
	let familyRes: unknown = null;
	if (familyHttpRes) {
		if (!familyHttpRes.ok) {
			clientLogger.warn("[useDepositOperations] Семейная история недоступна", { status: familyHttpRes.status });
			warningError = `Не удалось загрузить семейную историю (HTTP ${familyHttpRes.status})`;
		} else {
			familyRes = await safeReadJsonBody(familyHttpRes);
		}
	}

	const records: DepositOperationRecord[] = [];
	const seenIds = new Set<string>();

	// 1. Семейная история операций
	const familyPayload = unwrapApiEnvelope(familyRes);
	if (Array.isArray(familyPayload)) {
		for (const item of familyPayload) {
			if (!isPlainRecord(item) || typeof item.id !== "string" || seenIds.has(item.id)) continue;
			seenIds.add(item.id);
			const rawDate = typeof item.date === "string" || typeof item.date === "number" ? item.date : Date.now();
			const dateObj = new Date(rawDate);
			const isTopup = item.operationType === "topup";
			const isRefund = item.operationType === "refund";
			const amtKop =
				typeof item.amountKopecks === "number"
					? Math.abs(item.amountKopecks)
					: rublesToKopecks(Math.abs(Number(item.amountRub) || 0));
			const amtRub = kopecksToRubles(amtKop);
			const rawMethod = typeof item.method === "string" ? item.method : "card";
			const noteText = typeof item.note === "string" ? item.note : "";

			records.push({
				id: item.id,
				date: dateObj.toLocaleDateString("ru-RU"),
				time: dateObj.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
				type: isTopup ? "family_share" : isRefund ? "charge" : "charge",
				typeLabelRu: isTopup ? "Семейный аванс (+)" : isRefund ? "Возврат аванса (-)" : "Списание аванса (-)",
				amountRub: amtRub,
				amountKopecks: amtKop,
				method: rawMethod === "pool" || rawMethod === "family" ? "family" : toPaymentMethod(rawMethod),
				methodLabelRu: mapMethodToLabel(rawMethod),
				status: "completed",
				note: noteText || (isTopup ? "Пополнение семейного счёта" : "Списание с семейного депозита"),
			});
		}
	}

	// 2. Персональные проводки пациента из billing
	const unwrappedBilling = unwrapApiEnvelope(billingRes);
	const billingItems = Array.isArray(unwrappedBilling) ? unwrappedBilling : [];

	for (const p of billingItems) {
		if (!isPlainRecord(p) || typeof p.id !== "string" || seenIds.has(p.id)) continue;
		seenIds.add(p.id);

		const rawKop =
			typeof p.amountKopecks === "number"
				? p.amountKopecks
				: rublesToKopecks(Number(p.amountRub) || 0);
		const isNegative = rawKop < 0 || p.status === "refunded";
		const isPlanned = p.status === "planned";
		const rawMethod = typeof p.method === "string" ? p.method : "card";
		const isDepositMethod = rawMethod === "family_wallet" || rawMethod === "deposit";
		const amtKop = Math.abs(rawKop);
		const amtRub = kopecksToRubles(amtKop);
		const paidOrCreated =
			typeof p.paidAt === "string" && p.paidAt
				? p.paidAt
				: typeof p.createdAt === "string" && p.createdAt
					? p.createdAt
					: Date.now();
		const dateObj = new Date(paidOrCreated);
		const noteText = typeof p.note === "string" ? p.note : "";

		// Классификация: положительный planned или внесение — topup, отрицательный или зачет family_wallet — charge
		const isTopup = !isNegative && (isPlanned || (!isDepositMethod && rawKop > 0));

		records.push({
			id: p.id,
			date: dateObj.toLocaleDateString("ru-RU"),
			time: dateObj.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
			type: isTopup ? "deposit" : "charge",
			typeLabelRu: isTopup ? "Внесение аванса (+)" : "Списание аванса (-)",
			amountRub: amtRub,
			amountKopecks: amtKop,
			method: toPaymentMethod(rawMethod),
			methodLabelRu: mapMethodToLabel(rawMethod),
			status: "completed",
			note: noteText || (isTopup ? "Внесение аванса на лицевой счёт" : "Зачёт средств в счёт лечения"),
		});
	}

	return { records, error: warningError };
}

export interface SubmitDepositOperationParams {
	readonly patient: PatientGeneralInfo | null | undefined;
	readonly amount: number;
	readonly mode: OperationMode;
	readonly target: TargetWallet;
	readonly method: PaymentMethod;
}

export async function executeDepositOperationRequest(params: SubmitDepositOperationParams): Promise<{
	readonly queuedOffline: boolean;
	readonly mutationId: string;
	readonly amountKopecks: number;
	readonly amountRub: number;
	readonly delta: number;
}> {
	const { patient, amount, mode, target, method } = params;
	const mutationId = generateUuidV7();
	const isTopup = mode === "topup";
	const amountKopecks = rublesToKopecks(amount);
	const amountRub = kopecksToRubles(amountKopecks);
	const delta = isTopup ? amountRub : -amountRub;

	let pendingEndpoint = "/api/finance/payments";
	let pendingPayload: Record<string, unknown> = {};

	try {
		if (target === "family" && patient?.familyGroupId) {
			const endpoint = isTopup ? "/api/finance/family/topup" : "/api/finance/family/pay";
			const familyBody = isTopup
				? {
						familyGroupId: patient.familyGroupId,
						patientId: patient.id,
						amountRub,
						amountKopecks,
						method: method === "sbp" ? "online" : method,
						clientMutationId: mutationId,
						comment: "Пополнение семейного аванса",
					}
				: {
						familyGroupId: patient.familyGroupId,
						patientId: patient.id,
						amountRub,
						amountKopecks,
						clientMutationId: mutationId,
					};
			pendingEndpoint = endpoint;
			pendingPayload = familyBody;
			const resp = await fetch(endpoint, {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": mutationId,
				}),
				body: JSON.stringify(familyBody),
			});
			if (!resp.ok) {
				const errBody = await safeReadJsonBody(resp);
				throw new Error(extractApiErrorMessage(errBody, `Ошибка операции с семейным авансом (код ${resp.status})`));
			}
		} else if (patient?.id) {
			if (isTopup) {
				const topupPayload = {
					patientId: patient.id,
					amountRub,
					amountKopecks,
					method,
					clientMutationId: mutationId,
					note: "Внесение аванса на лицевой счёт",
				};
				pendingEndpoint = "/api/finance/payments";
				pendingPayload = topupPayload;
				const resp = await fetch("/api/finance/payments", {
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": mutationId,
					}),
					body: JSON.stringify(topupPayload),
				});
				if (!resp.ok) {
					const errBody = await safeReadJsonBody(resp);
					throw new Error(extractApiErrorMessage(errBody, `Ошибка проведения финансовой операции (код ${resp.status})`));
				}
			} else {
				const refundMethod = method === "sbp" ? "sbp" : method === "cash" ? "cash" : "card";
				const refundPayload = {
					amountRub,
					method: refundMethod,
					reasonText: `Списание аванса с лицевого счёта: ${patient.fullName || "Пациент"}`,
					patientId: patient.id,
					clientMutationId: mutationId,
				};
				pendingEndpoint = "/api/cashbox/refund";
				pendingPayload = refundPayload;
				const refundResp = await fetch("/api/cashbox/refund", {
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": mutationId,
					}),
					body: JSON.stringify(refundPayload),
				});
				if (!refundResp.ok) {
					const errBody = await safeReadJsonBody(refundResp);
					throw new Error(extractApiErrorMessage(errBody, `Ошибка списания аванса (код ${refundResp.status})`));
				}
			}
		}
		return { queuedOffline: false, mutationId, amountKopecks, amountRub, delta };
	} catch (err: unknown) {
		if (isNetworkFailure(err) && patient?.id) {
			await useOfflineStore.getState().enqueue({
				mutationId,
				idempotencyKey: mutationId,
				entityType: "payment",
				entityId: patient.id,
				action: "create",
				endpoint: pendingEndpoint,
				payload: pendingPayload,
			});
			return { queuedOffline: true, mutationId, amountKopecks, amountRub, delta };
		}
		throw err;
	}
}

export function useDepositOperations(
	patient: PatientGeneralInfo | null | undefined,
	initialPersonalBalance: number,
	initialFamilyBalance: number,
	onUpdateBalance?: (newBalanceRub: number) => void,
	disabled: boolean = false,
) {
	const [personalBalance, setPersonalBalance] = useState<number>(initialPersonalBalance);
	const [familyBalance, setFamilyBalance] = useState<number>(initialFamilyBalance);
	const [operationsLog, setOperationsLog] = useState<DepositOperationRecord[]>([]);
	const [historyError, setHistoryError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

	useEffect(() => {
		setPersonalBalance(initialPersonalBalance);
	}, [initialPersonalBalance]);

	useEffect(() => {
		setFamilyBalance(initialFamilyBalance);
	}, [initialFamilyBalance]);

	const loadOperationsHistory = useCallback(async () => {
		setHistoryError(null);
		try {
			const { records, error } = await fetchDepositOperationsHistory(patient);
			setOperationsLog(records);
			if (error) setHistoryError(error);
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось загрузить историю операций аванса";
			clientLogger.warn("[useDepositOperations] Не удалось загрузить историю операций аванса:", err);
			setHistoryError(msg);
		}
	}, [patient]);

	useEffect(() => {
		void loadOperationsHistory();
	}, [loadOperationsHistory]);

	const executeOperation = useCallback(
		async (amount: number, mode: OperationMode, target: TargetWallet, method: PaymentMethod) => {
			if (disabled || isSubmitting) return;
			if (amount <= 0 || !Number.isFinite(amount)) {
				showToast("Укажите корректную сумму операции", "error");
				return;
			}
			if (mode === "charge" && target === "personal" && personalBalance < amount) {
				showToast(`Недостаточно средств на личном депозите (${personalBalance.toLocaleString("ru-RU")} ₽).`, "warning", 5000);
				return;
			}
			if (mode === "charge" && target === "family" && familyBalance < amount) {
				showToast(`Недостаточно средств на семейном счёте (${familyBalance.toLocaleString("ru-RU")} ₽).`, "warning", 5000);
				return;
			}

			setIsSubmitting(true);
			const isTopup = mode === "topup";
			try {
				const result = await executeDepositOperationRequest({
					patient,
					amount,
					mode,
					target,
					method,
				});
				if (result.queuedOffline) {
					showToast("Нет связи с сервером: операция сохранена в офлайн-очередь и будет проведена автоматически", "info", 5000);
					return;
				}

				if (target === "personal") {
					const nextPersonal = personalBalance + result.delta;
					setPersonalBalance(nextPersonal);
					onUpdateBalance?.(nextPersonal);
				} else {
					setFamilyBalance(familyBalance + result.delta);
				}

				const now = new Date();
				const newRecord: DepositOperationRecord = {
					id: result.mutationId,
					date: now.toLocaleDateString("ru-RU"),
					time: now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
					type: isTopup ? (target === "family" ? "family_share" : "deposit") : "charge",
					typeLabelRu: isTopup ? (target === "family" ? "Семейный аванс (+)" : "Внесение аванса (+)") : "Списание аванса (-)",
					amountRub: result.amountRub,
					amountKopecks: result.amountKopecks,
					method,
					methodLabelRu: mapMethodToLabel(method),
					status: "completed",
					note: isTopup ? `Пополнение ${target === "family" ? "семейного" : "личного"} счёта` : "Зачёт средств в счёт лечения",
				};

				setOperationsLog((prev) => [newRecord, ...prev]);
				const msg = isTopup
					? `Аванс +${result.amountRub.toLocaleString("ru-RU")} ₽ зачислен на ${target === "family" ? "семейный" : "личный"} счёт!`
					: `Списано ${result.amountRub.toLocaleString("ru-RU")} ₽ с ${target === "family" ? "семейного" : "личного"} счёта.`;
				showToast(msg, "success", 4000);
			} catch (err: unknown) {
				const errMsg = err instanceof Error ? err.message : "Ошибка финансовой операции";
				showToast(errMsg, "error");
			} finally {
				setIsSubmitting(false);
			}
		},
		[disabled, isSubmitting, personalBalance, familyBalance, patient, onUpdateBalance],
	);

	return { personalBalance, familyBalance, operationsLog, historyError, isSubmitting, executeOperation, reloadHistory: loadOperationsHistory };
}
