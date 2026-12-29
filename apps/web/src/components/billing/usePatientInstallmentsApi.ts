/**
 * usePatientInstallmentsApi.ts — Real Backend Integration Hook for Clinic 0% Installments.
 *
 * Connects frontend installment workspace to live Fastify routes:
 * - GET /api/installments?patientId=...
 * - GET /api/installments/:id
 * - POST /api/installments
 * - POST /api/installments/tranches/:id/pay
 *
 * Governed by Mandate 8d, 8e, 8n (Zero-Mockup, SSOT Backend Integration).
 */

import { useCallback, useMemo, useRef, useState } from "react";
import {
	type InstallmentItemStatus,
	type InstallmentPlan,
	type InternalInstallmentScheduleItem,
	evaluateInstallmentStatus,
} from "./installmentsEngine.js";
import { generateUuidV7, rublesToKopecks, toExactKopecks } from "@dental/shared";
import { parseStrictRublesToKopecks } from "../../utils/strictNumberParsing.js";
import {
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders.js";
import { createInstallmentContractRawRequest } from "../../services/cashboxApi.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { showToast } from "../GlobalToast.js";

export function isUuid(val?: string | null): boolean {
	return Boolean(
		val &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
				val,
			),
	);
}

export interface ServerTrancheRecord {
	readonly id: string;
	readonly contractId: string;
	readonly trancheNumber: number;
	readonly amountRub: number;
	readonly dueDate: string | Date;
	readonly isPaid: boolean;
	readonly status: string;
	readonly paidAt?: string | Date | null | undefined;
	readonly cashOperationId?: string | null | undefined;
}

export interface ServerContractRecord {
	readonly id: string;
	readonly contractNumber: string;
	readonly patientId: string;
	readonly treatmentPlanId?: string | null | undefined;
	readonly totalAmountRub: number;
	readonly downPaymentRub: number;
	readonly monthsCount: number;
	readonly paidAmountRub: number;
	readonly remainingAmountRub: number;
	readonly status: string;
	readonly signedAt: string | Date;
	readonly notes?: string | null | undefined;
	readonly createdAt: string | Date;
}

function isServerContractRecord(value: unknown): value is ServerContractRecord {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.contractNumber === "string" &&
		typeof value.patientId === "string"
	);
}

function isServerTrancheRecord(value: unknown): value is ServerTrancheRecord {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.contractId === "string" &&
		typeof value.trancheNumber === "number"
	);
}

interface ContractSummaryEntry {
	readonly contract: ServerContractRecord;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
}

function isContractSummaryList(value: unknown): value is ContractSummaryEntry[] {
	const unwrapped = unwrapApiEnvelope(value);
	return (
		Array.isArray(unwrapped) &&
		unwrapped.every((item) => isPlainRecord(item) && isServerContractRecord(item.contract))
	);
}

interface ContractDetailPayload {
	readonly contract: ServerContractRecord;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly tranches: ServerTrancheRecord[];
}

function parseContractDetailPayload(value: unknown): ContractDetailPayload | null {
	const unwrapped = unwrapApiEnvelope(value);
	if (!isPlainRecord(unwrapped) || !isServerContractRecord(unwrapped.contract)) {
		return null;
	}
	const tranches = Array.isArray(unwrapped.tranches)
		? unwrapped.tranches.filter(isServerTrancheRecord)
		: [];
	return {
		contract: unwrapped.contract,
		...(typeof unwrapped.patientName === "string" ? { patientName: unwrapped.patientName } : {}),
		...(typeof unwrapped.patientPhone === "string" ? { patientPhone: unwrapped.patientPhone } : {}),
		...(typeof unwrapped.doctorName === "string" ? { doctorName: unwrapped.doctorName } : {}),
		tranches,
	};
}

function isContractDetailPayload(value: unknown): value is ContractDetailPayload {
	return parseContractDetailPayload(value) !== null;
}

interface CreateContractPayload {
	readonly contract: ServerContractRecord;
	readonly tranches: ServerTrancheRecord[];
}

function isCreateContractPayload(value: unknown): value is CreateContractPayload {
	const unwrapped = unwrapApiEnvelope(value);
	return (
		isPlainRecord(unwrapped) &&
		isServerContractRecord(unwrapped.contract) &&
		(unwrapped.tranches === undefined ||
			(Array.isArray(unwrapped.tranches) && unwrapped.tranches.every(isServerTrancheRecord)))
	);
}

function parseContractMoneyKopecks(value: number | string | null | undefined, field: string) {
	const parsed = parseStrictRublesToKopecks(value);
	if (parsed !== null) return parsed;
	clientLogger.warn(
		`[usePatientInstallmentsApi] Некорректная денежная сумма в поле ${field}`,
		{ field, value },
		{ module: "Billing" },
	);
	return toExactKopecks(0);
}

export function mapServerContractToInstallmentPlan(serverData: {
	readonly contract: ServerContractRecord;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly tranches: readonly ServerTrancheRecord[];
}): InstallmentPlan {
	const c = serverData.contract;
	const tranches = serverData.tranches || [];
	const schedule: InternalInstallmentScheduleItem[] = tranches.map((t) => {
		const amountKop = parseContractMoneyKopecks(t.amountRub, "tranche.amountRub");
		const isPaid = Boolean(t.isPaid);
		const dueTime = new Date(t.dueDate).getTime();
		const isOverdue = !isPaid && dueTime < Date.now();
		const status: InstallmentItemStatus = isPaid
			? "paid"
			: isOverdue
				? "overdue"
				: "on_schedule";
		return {
			id: t.id,
			paymentNumber: t.trancheNumber,
			title:
				t.trancheNumber === 0
					? "Первоначальный взнос"
					: `Платёж №${t.trancheNumber}`,
			dueDateIso: new Date(t.dueDate).toISOString(),
			amountKopecks: amountKop,
			paidKopecks: isPaid ? amountKop : rublesToKopecks(0),
			status,
			...(t.paidAt ? { paidAtIso: new Date(t.paidAt).toISOString() } : {}),
		};
	});

	const evalResult = evaluateInstallmentStatus(
		schedule,
		new Date().toISOString(),
	);

	return {
		id: c.id,
		contractNumber: c.contractNumber,
		patientId: c.patientId,
		patientName: serverData.patientName?.trim() || "",
		patientPhone: serverData.patientPhone || "",
		doctorName: serverData.doctorName?.trim() || "",
		treatmentTitle: "Лечение по рассрочке клиники (0%)",
		totalAmountKopecks: parseContractMoneyKopecks(c.totalAmountRub, "contract.totalAmountRub"),
		downPaymentKopecks: parseContractMoneyKopecks(c.downPaymentRub, "contract.downPaymentRub"),
		monthsCount: c.monthsCount,
		monthlyPaymentKopecks: schedule[0]?.amountKopecks ?? 0,
		startDateIso: new Date(c.signedAt).toISOString(),
		schedule: evalResult.updatedSchedule,
		paidAmountKopecks: parseContractMoneyKopecks(c.paidAmountRub, "contract.paidAmountRub"),
		remainingDebtKopecks: parseContractMoneyKopecks(c.remainingAmountRub, "contract.remainingAmountRub"),
		overdueDebtKopecks: evalResult.overdueDebtKopecks,
		status: evalResult.status,
		nextPaymentDueItem: evalResult.nextPaymentDueItem,
		daysUntilNextPayment: evalResult.daysUntilNextPayment,
		createdAtIso: new Date(c.createdAt).toISOString(),
		...(c.notes ? { notes: c.notes } : {}),
	};
}

export function usePatientInstallmentsApi(options: {
	readonly patientId?: string | undefined;
	readonly getMutationHeaders?: () => Record<string, string>;
	readonly getReadHeaders?: () => Record<string, string>;
}) {
	const { patientId, getMutationHeaders, getReadHeaders } = options;
	const [isLoading, setIsLoading] = useState(false);
	const activeFetchIdRef = useRef(0);
	const getReadHeadersRef = useRef(getReadHeaders);
	const getMutationHeadersRef = useRef(getMutationHeaders);
	getReadHeadersRef.current = getReadHeaders;
	getMutationHeadersRef.current = getMutationHeaders;

	const fetchActiveContract = useCallback(async (signal?: AbortSignal): Promise<InstallmentPlan | null> => {
		if (!patientId || !isUuid(patientId) || signal?.aborted) return null;
		const fetchId = activeFetchIdRef.current + 1;
		activeFetchIdRef.current = fetchId;
		setIsLoading(true);
		try {
			const headers = getReadHeadersRef.current
				? getReadHeadersRef.current()
				: denteClinicalReadHeaders();
			const res = await fetch(`/api/installments?patientId=${patientId}`, {
				headers,
				...(signal ? { signal } : {}),
			});
			if (signal?.aborted) return null;
			if (!res.ok) {
				const errMsg = await readApiErrorMessage(res, "Ошибка загрузки договоров рассрочки");
				clientLogger.warn("[usePatientInstallmentsApi] Ошибка загрузки договоров рассрочки", { status: res.status, message: errMsg }, { module: "Billing" });
				showToast(errMsg, "error");
				return null;
			}
			const contractList = await parseJsonEnvelope(
				res,
				isContractSummaryList,
				"Некорректный ответ сервера при загрузке договоров рассрочки",
			);
			if (signal?.aborted || contractList.length === 0) return null;

			// Grab the latest contract and fetch detailed tranches
			const latest = contractList[0];
			if (!latest?.contract?.id) return null;
			const detailRes = await fetch(`/api/installments/${latest.contract.id}`, {
				headers,
				...(signal ? { signal } : {}),
			});
			if (signal?.aborted) return null;
			if (!detailRes.ok) {
				const errMsg = await readApiErrorMessage(detailRes, "Ошибка загрузки деталей договора рассрочки");
				clientLogger.warn("[usePatientInstallmentsApi] Ошибка загрузки деталей договора рассрочки", { status: detailRes.status, message: errMsg }, { module: "Billing" });
				showToast(errMsg, "error");
				return null;
			}
			const detailPayload = await parseJsonEnvelope(
				detailRes,
				isContractDetailPayload,
				"Некорректный формат деталей договора рассрочки",
			);
			if (signal?.aborted) return null;
			const normalizedDetail = parseContractDetailPayload(detailPayload);
			if (!normalizedDetail) return null;

			return mapServerContractToInstallmentPlan(normalizedDetail);
		} catch (err: unknown) {
			if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
				return null;
			}
			clientLogger.warn("[usePatientInstallmentsApi] Не удалось загрузить активный договор рассрочки", err, {
				module: "Billing",
			});
			return null;
		} finally {
			if (activeFetchIdRef.current === fetchId) {
				setIsLoading(false);
			}
		}
	}, [patientId]);

	const createContract = useCallback(
		async (params: {
			patientId: string;
			totalAmountRub: number;
			downPaymentRub: number;
			monthsCount: 3 | 6 | 10 | 12 | 18 | 24;
			cashBoxId?: string | undefined;
			notes?: string;
		}): Promise<InstallmentPlan | null> => {
			if (!isUuid(params.patientId)) return null;
			setIsLoading(true);
			try {
				const existingMutationHeaders = getMutationHeadersRef.current
					? getMutationHeadersRef.current()
					: denteClinicalMutationHeaders();
				const existingKey =
					existingMutationHeaders["Idempotency-Key"] ||
					existingMutationHeaders["idempotency-key"];
				const res = await createInstallmentContractRawRequest(
					{
						patientId: params.patientId,
						totalAmountRub: params.totalAmountRub,
						downPaymentRub: params.downPaymentRub,
						monthsCount: params.monthsCount,
						...(params.cashBoxId ? { cashBoxId: params.cashBoxId } : {}),
						notes: params.notes,
					},
					{
						headers: existingMutationHeaders,
						idempotencyKey: existingKey?.trim() || generateUuidV7(),
					},
				);
				if (!res.ok) {
					const errMsg = await readApiErrorMessage(
						res,
						"Ошибка оформления рассрочки",
					);
					clientLogger.warn("[usePatientInstallmentsApi] Ошибка создания договора рассрочки", { status: res.status, errMsg }, { module: "Billing" });
					showToast(errMsg, "error");
					return null;
				}
				const payload = await parseJsonEnvelope(
					res,
					isCreateContractPayload,
					"Сервер вернул некорректный ответ при оформлении рассрочки",
				);
				return mapServerContractToInstallmentPlan({
					contract: payload.contract,
					tranches: payload.tranches ?? [],
				});
			} catch (err: unknown) {
				clientLogger.warn("[usePatientInstallmentsApi] Не удалось создать договор рассрочки", err, {
					module: "Billing",
				});
				showToast(
					err instanceof Error && err.message
						? err.message
						: "Сетевой сбой при оформлении рассрочки. Повторите попытку.",
					"error",
				);
				return null;
			} finally {
				setIsLoading(false);
			}
		},
		[],
	);

	const payTranche = useCallback(
		async (
			trancheId: string,
			options?: { cashBoxId?: string; amountPaidKopecks?: number } | string,
		): Promise<boolean> => {
			if (!isUuid(trancheId)) return false;
			const cashBoxId = typeof options === "string" ? options : options?.cashBoxId;
			const amountPaidKopecks = typeof options === "object" ? options?.amountPaidKopecks : undefined;
			setIsLoading(true);
			try {
				const existingMutationHeaders = getMutationHeadersRef.current
					? getMutationHeadersRef.current()
					: denteClinicalMutationHeaders();
				const headers: Record<string, string> = {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
					...existingMutationHeaders,
				};
				if (!headers["Idempotency-Key"] && !headers["idempotency-key"]) {
					headers["Idempotency-Key"] = generateUuidV7();
				}
				const res = await fetch(`/api/installments/tranches/${trancheId}/pay`, {
					method: "POST",
					headers,
					body: JSON.stringify({ cashBoxId, amountPaidKopecks }),
				});
				if (!res.ok) {
					const errMsg = await readApiErrorMessage(
						res,
						"Ошибка оплаты транша рассрочки",
					);
					throw new Error(errMsg);
				}
				return true;
			} catch (err: unknown) {
				clientLogger.warn("[usePatientInstallmentsApi] Не удалось оплатить транш рассрочки", err, {
					module: "Billing",
				});
				throw err;
			} finally {
				setIsLoading(false);
			}
		},
		[],
	);

	return useMemo(
		() => ({
			isLoading,
			fetchActiveContract,
			createContract,
			payTranche,
		}),
		[isLoading, fetchActiveContract, createContract, payTranche],
	);
}
