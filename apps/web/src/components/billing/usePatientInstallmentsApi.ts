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
import { type Kopecks, generateUuidV7, toExactKopecks } from "@dental/shared";
import {
	isExpiredInClinicTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	parseStrictKopecksBigInt,
	parseStrictRublesToKopecks,
} from "../../utils/strictNumberParsing.js";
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
import {
	createInstallmentContractRawRequest,
	fetchInstallmentContractByIdRawRequest,
	fetchInstallmentContractsRawRequest,
	payInstallmentTrancheRawRequest,
	type InstallmentTranchePaymentMethod,
} from "../../services/cashboxApi.js";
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
	readonly amountRub: number | string;
	readonly paidAmountRub?: number | string | null | undefined;
	readonly paidAmountKopecks?: number | string | null | undefined;
	readonly dueDate: string | Date;
	readonly isPaid: boolean;
	readonly isOverdue?: boolean | undefined;
	readonly status: string;
	readonly paidAt?: string | Date | null | undefined;
	readonly cashOperationId?: string | null | undefined;
}

export interface ServerContractRecord {
	readonly id: string;
	readonly contractNumber: string;
	readonly patientId: string;
	readonly treatmentPlanId?: string | null | undefined;
	readonly totalAmountRub: number | string;
	readonly downPaymentRub: number | string;
	readonly monthsCount: number;
	readonly paidAmountRub: number | string;
	readonly remainingAmountRub: number | string;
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
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly tranches: ServerTrancheRecord[];
}

export interface PayInstallmentTrancheResult {
	readonly success: true;
	readonly isDuplicate: boolean;
	readonly isFullyPaid: boolean;
	readonly paymentKopecks: number | null;
	readonly message: string | null;
	readonly updatedPlan: InstallmentPlan | null;
}

function readCaseInsensitiveHeader(
	headers: Readonly<Record<string, string>>,
	targetName: string,
): string | undefined {
	const lowered = targetName.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === lowered && value.trim().length > 0) {
			return value.trim();
		}
	}
	return undefined;
}

function stripHeaderCaseInsensitive(
	headers: Readonly<Record<string, string>>,
	targetName: string,
): Record<string, string> {
	const lowered = targetName.toLowerCase();
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() !== lowered) {
			out[key] = value;
		}
	}
	return out;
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

export function parseContractMoneyKopecks(
	value: number | string | null | undefined,
	field: string,
): Kopecks | null {
	const parsed = parseStrictRublesToKopecks(value);
	if (parsed !== null) return parsed;
	clientLogger.warn(
		`[usePatientInstallmentsApi] Некорректная денежная сумма в поле ${field}`,
		{ field, value },
		{ module: "Billing" },
	);
	return null;
}

function requireContractMoneyKopecks(
	value: number | string | null | undefined,
	field: string,
): Kopecks {
	const parsed = parseContractMoneyKopecks(value, field);
	if (parsed === null) {
		throw new Error(
			"Не удалось прочитать сумму по договору рассрочки из ответа сервера. Обновите окно или обратитесь в поддержку.",
		);
	}
	return parsed;
}

export function mapServerContractToInstallmentPlan(serverData: {
	readonly contract: ServerContractRecord;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly tranches: readonly ServerTrancheRecord[];
	readonly clinicTimezone?: string | null | undefined;
}): InstallmentPlan {
	const c = serverData.contract;
	const resolvedTz = resolveClinicTimeZone(serverData.clinicTimezone);
	const tranches = serverData.tranches || [];
	const schedule: InternalInstallmentScheduleItem[] = tranches.map((t) => {
		const amountKop = requireContractMoneyKopecks(t.amountRub, "tranche.amountRub");
		const isPaid = Boolean(t.isPaid);
		let paidKop: Kopecks;
		if (t.paidAmountKopecks !== undefined && t.paidAmountKopecks !== null) {
			const parsedBig = parseStrictKopecksBigInt(t.paidAmountKopecks);
			if (parsedBig === null || parsedBig < 0n || parsedBig > BigInt(Number.MAX_SAFE_INTEGER)) {
				throw new Error(
					"Не удалось прочитать оплаченную сумму по взносу рассрочки из ответа сервера.",
				);
			}
			paidKop = toExactKopecks(Number(parsedBig));
		} else if (t.paidAmountRub !== undefined && t.paidAmountRub !== null) {
			paidKop = requireContractMoneyKopecks(t.paidAmountRub, "tranche.paidAmountRub");
		} else {
			paidKop = isPaid ? amountKop : toExactKopecks(0);
		}
		const isTranchePaid = isPaid || (amountKop > 0 && paidKop >= amountKop);
		const isOverdue =
			!isTranchePaid &&
			(t.isOverdue === true ||
				t.status === "overdue" ||
				isExpiredInClinicTimeZone(t.dueDate, resolvedTz));
		const status: InstallmentItemStatus = isTranchePaid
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
			paidKopecks: paidKop,
			status,
			...(t.paidAt ? { paidAtIso: new Date(t.paidAt).toISOString() } : {}),
		};
	});

	const evalResult = evaluateInstallmentStatus(
		schedule,
		new Date().toISOString(),
	);

	const firstRegularTranche = [...schedule]
		.filter((item) => item.paymentNumber >= 1)
		.sort((a, b) => a.paymentNumber - b.paymentNumber)[0];

	return {
		id: c.id,
		contractNumber: c.contractNumber,
		patientId: c.patientId,
		patientName: serverData.patientName?.trim() || "",
		patientPhone: serverData.patientPhone || "",
		doctorName: serverData.doctorName?.trim() || "",
		treatmentTitle: "Лечение по рассрочке клиники (0%)",
		totalAmountKopecks: requireContractMoneyKopecks(c.totalAmountRub, "contract.totalAmountRub"),
		downPaymentKopecks: requireContractMoneyKopecks(c.downPaymentRub, "contract.downPaymentRub"),
		monthsCount: c.monthsCount,
		monthlyPaymentKopecks: firstRegularTranche?.amountKopecks ?? toExactKopecks(0),
		startDateIso: new Date(c.signedAt).toISOString(),
		schedule: evalResult.updatedSchedule,
		paidAmountKopecks: requireContractMoneyKopecks(c.paidAmountRub, "contract.paidAmountRub"),
		remainingDebtKopecks: requireContractMoneyKopecks(c.remainingAmountRub, "contract.remainingAmountRub"),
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
	readonly clinicTimezone?: string | null | undefined;
	readonly getMutationHeaders?: () => Record<string, string>;
	readonly getReadHeaders?: () => Record<string, string>;
}) {
	const { patientId, clinicTimezone, getMutationHeaders, getReadHeaders } = options;
	const [isLoading, setIsLoading] = useState(false);
	const [lastError, setLastError] = useState<string | null>(null);
	const activeFetchIdRef = useRef(0);
	const payInFlightRef = useRef(false);
	const createInFlightRef = useRef(false);
	const clinicTzRef = useRef(clinicTimezone);
	clinicTzRef.current = clinicTimezone;
	const getReadHeadersRef = useRef(getReadHeaders);
	const getMutationHeadersRef = useRef(getMutationHeaders);
	getReadHeadersRef.current = getReadHeaders;
	getMutationHeadersRef.current = getMutationHeaders;

	const fetchActiveContract = useCallback(async (signal?: AbortSignal): Promise<InstallmentPlan | null> => {
		if (!patientId || !isUuid(patientId) || signal?.aborted) return null;
		const fetchId = activeFetchIdRef.current + 1;
		activeFetchIdRef.current = fetchId;
		setIsLoading(true);
		setLastError(null);
		try {
			const headers = getReadHeadersRef.current
				? getReadHeadersRef.current()
				: denteClinicalReadHeaders();
			const res = await fetchInstallmentContractsRawRequest(patientId, {
				headers,
				...(signal ? { signal } : {}),
			});
			if (signal?.aborted) return null;
			if (!res.ok) {
				const errMsg = await readApiErrorMessage(res, "Ошибка загрузки договоров рассрочки");
				clientLogger.warn("[usePatientInstallmentsApi] Ошибка загрузки договоров рассрочки", { status: res.status, message: errMsg }, { module: "Billing" });
				setLastError(errMsg);
				showToast(errMsg, "error");
				return null;
			}
			const contractList = await parseJsonEnvelope(
				res,
				isContractSummaryList,
				"Некорректный ответ сервера при загрузке договоров рассрочки",
			);
			if (signal?.aborted || contractList.length === 0) return null;

			const preferred =
				contractList.find(
					(entry) =>
						entry.contract.status === "active" ||
						entry.contract.status === "overdue",
				) ?? contractList[0];
			if (!preferred?.contract?.id) return null;
			const detailRes = await fetchInstallmentContractByIdRawRequest(preferred.contract.id, {
				headers,
				...(signal ? { signal } : {}),
			});
			if (signal?.aborted) return null;
			if (!detailRes.ok) {
				const errMsg = await readApiErrorMessage(detailRes, "Ошибка загрузки деталей договора рассрочки");
				clientLogger.warn("[usePatientInstallmentsApi] Ошибка загрузки деталей договора рассрочки", { status: detailRes.status, message: errMsg }, { module: "Billing" });
				setLastError(errMsg);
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

			return mapServerContractToInstallmentPlan({
				...normalizedDetail,
				clinicTimezone: clinicTzRef.current,
			});
		} catch (err: unknown) {
			if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
				return null;
			}
			const msg =
				err instanceof Error && err.message
					? err.message
					: "Не удалось загрузить договор рассрочки — проверьте связь и откройте окно снова.";
			clientLogger.warn("[usePatientInstallmentsApi] Не удалось загрузить активный договор рассрочки", err, {
				module: "Billing",
			});
			setLastError(msg);
			showToast(msg, "error");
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
			patientName?: string | undefined;
			patientPhone?: string | undefined;
			totalAmountRub: number;
			downPaymentRub: number;
			monthsCount: 3 | 6 | 10 | 12 | 18 | 24;
			cashBoxId?: string | undefined;
			notes?: string;
		}): Promise<InstallmentPlan | null> => {
			if (!isUuid(params.patientId) || createInFlightRef.current) return null;
			createInFlightRef.current = true;
			setIsLoading(true);
			setLastError(null);
			try {
				const existingMutationHeaders = getMutationHeadersRef.current
					? getMutationHeadersRef.current()
					: denteClinicalMutationHeaders();
				const existingKey = readCaseInsensitiveHeader(
					existingMutationHeaders,
					"Idempotency-Key",
				);
				const cleanHeaders = stripHeaderCaseInsensitive(
					existingMutationHeaders,
					"Idempotency-Key",
				);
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
						headers: cleanHeaders,
						idempotencyKey: existingKey || generateUuidV7(),
					},
				);
				if (!res.ok) {
					const errMsg = await readApiErrorMessage(
						res,
						"Ошибка оформления рассрочки",
					);
					clientLogger.warn("[usePatientInstallmentsApi] Ошибка создания договора рассрочки", { status: res.status, errMsg }, { module: "Billing" });
					setLastError(errMsg);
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
					patientName: payload.patientName ?? params.patientName,
					patientPhone: payload.patientPhone ?? params.patientPhone,
					doctorName: payload.doctorName,
					tranches: payload.tranches ?? [],
					clinicTimezone: clinicTzRef.current,
				});
			} catch (err: unknown) {
				const msg =
					err instanceof Error && err.message
						? err.message
						: "Сетевой сбой при оформлении рассрочки. Повторите попытку.";
				clientLogger.warn("[usePatientInstallmentsApi] Не удалось создать договор рассрочки", err, {
					module: "Billing",
				});
				setLastError(msg);
				showToast(msg, "error");
				return null;
			} finally {
				createInFlightRef.current = false;
				setIsLoading(false);
			}
		},
		[],
	);

	const payTranche = useCallback(
		async (
			trancheId: string,
			options?:
				| {
						readonly cashBoxId?: string | undefined;
						readonly paymentMethod?: InstallmentTranchePaymentMethod | undefined;
						readonly amountPaidKopecks?: number | undefined;
						readonly patientName?: string | undefined;
						readonly patientPhone?: string | undefined;
				  }
				| string,
		): Promise<PayInstallmentTrancheResult | null> => {
			if (!isUuid(trancheId) || payInFlightRef.current) return null;
			const cashBoxId = typeof options === "string" ? options : options?.cashBoxId;
			const paymentMethod = typeof options === "object" ? options?.paymentMethod : undefined;
			const amountPaidKopecks = typeof options === "object" ? options?.amountPaidKopecks : undefined;
			const patientName = typeof options === "object" ? options?.patientName : undefined;
			const patientPhone = typeof options === "object" ? options?.patientPhone : undefined;
			payInFlightRef.current = true;
			setIsLoading(true);
			setLastError(null);
			try {
				const existingMutationHeaders = getMutationHeadersRef.current
					? getMutationHeadersRef.current()
					: denteClinicalMutationHeaders();
				const existingKey = readCaseInsensitiveHeader(
					existingMutationHeaders,
					"Idempotency-Key",
				);
				const cleanHeaders = stripHeaderCaseInsensitive(
					existingMutationHeaders,
					"Idempotency-Key",
				);
				const res = await payInstallmentTrancheRawRequest(
					trancheId,
					{
						...(cashBoxId !== undefined ? { cashBoxId } : {}),
						...(paymentMethod !== undefined ? { paymentMethod } : {}),
						...(amountPaidKopecks !== undefined ? { amountPaidKopecks } : {}),
					},
					{
						headers: cleanHeaders,
						idempotencyKey: existingKey || generateUuidV7(),
					},
				);
				if (!res.ok) {
					const errMsg = await readApiErrorMessage(
						res,
						"Ошибка оплаты транша рассрочки",
					);
					setLastError(errMsg);
					throw new Error(errMsg);
				}
				let rawJson: unknown = null;
				try {
					rawJson = await res.json();
				} catch (parseErr: unknown) {
					clientLogger.warn(
						"[usePatientInstallmentsApi] Не удалось прочитать JSON ответа оплаты транша",
						parseErr,
						{ module: "Billing" },
					);
				}
				const unwrapped = rawJson !== null ? unwrapApiEnvelope(rawJson) : null;
				const rec = isPlainRecord(unwrapped) ? unwrapped : null;
				const updatedPlan =
					rec &&
					isServerContractRecord(rec.contract) &&
					Array.isArray(rec.tranches) &&
					rec.tranches.every(isServerTrancheRecord)
						? mapServerContractToInstallmentPlan({
								contract: rec.contract,
								patientName:
									typeof rec.patientName === "string"
										? rec.patientName
										: patientName,
								patientPhone:
									typeof rec.patientPhone === "string"
										? rec.patientPhone
										: patientPhone,
								tranches: rec.tranches,
								clinicTimezone: clinicTzRef.current,
							})
						: null;
				return {
					success: true,
					isDuplicate: Boolean(rec?.isDuplicate),
					isFullyPaid: Boolean(rec?.isFullyPaid),
					paymentKopecks:
						typeof rec?.paymentKopecks === "number" && Number.isFinite(rec.paymentKopecks)
							? rec.paymentKopecks
							: null,
					message: typeof rec?.message === "string" ? rec.message : null,
					updatedPlan,
				};
			} catch (err: unknown) {
				const msg =
					err instanceof Error && err.message
						? err.message
						: "Ошибка оплаты транша рассрочки";
				setLastError(msg);
				clientLogger.warn("[usePatientInstallmentsApi] Не удалось оплатить транш рассрочки", err, {
					module: "Billing",
				});
				throw err;
			} finally {
				payInFlightRef.current = false;
				setIsLoading(false);
			}
		},
		[],
	);

	return useMemo(
		() => ({
			isLoading,
			lastError,
			fetchActiveContract,
			createContract,
			payTranche,
		}),
		[isLoading, lastError, fetchActiveContract, createContract, payTranche],
	);
}
