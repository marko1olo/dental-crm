/**
 * apps/web/src/components/billing/useInvoicesData.ts
 *
 * Custom hook for invoices state management, server synchronization,
 * and multi-tab reactive storage updates.
 *
 * Compliance: Mandates 8b, 8e, 8n.
 */

import { useState, useEffect, useCallback } from "react";
import { z } from "zod";
import {
	invoiceStatusSchema,
	kopecksToRubles,
	normalizeInvoiceStatus,
	resolveInvoiceTotalAmountRub,
	rublesToKopecks,
} from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../store/appStore.js";
import {
	extractInvoicesFromResponse,
	resolveActiveClinicQueryOrgId,
	useInvoicesKeysetQuery,
} from "../../lib/query/index.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import {
	parseStrictFiniteNumber,
	parseStrictRublesInput,
	parseStrictRublesToKopecks,
} from "../../utils/strictNumberParsing.js";
import type { useMemoryLeakGuard } from "../../hooks/useMemoryLeakGuard.js";
import type { BillingInvoice, InvoiceLineItem } from "./invoiceTypes.js";
import {
	loadStoredInvoices,
	mergeServerInvoicesIntoLocal,
	saveStoredInvoices,
} from "./invoicesStorage.js";

const billingInvoiceLineItemSchema = z.object({
	id: z.string(),
	code: z.string().optional(),
	code804n: z.string().optional(),
	serviceCode: z.string().nullable().optional(),
	name: z.string(),
	serviceName: z.string().optional(),
	title: z.string().optional(),
	quantity: z.number(),
	priceRub: z.number(),
	unitPriceRub: z.number().optional(),
	totalRub: z.number().optional(),
	totalAmountRub: z.number().optional(),
	toothNumber: z.union([z.number(), z.string()]).nullable().optional(),
});

const billingInvoiceEventSchema = z.object({
	id: z.string().min(1),
	organizationId: z.string().optional(),
	visitId: z.string().nullable().optional(),
	number: z.string(),
	invoiceNumber: z.string().optional(),
	patientId: z.string(),
	patientName: z.string(),
	patientPhone: z.string().optional(),
	doctorName: z.string(),
	date: z.string(),
	totalAmountRub: z.number(),
	totalAmountKopecks: z.number().optional(),
	paidAmountRub: z.number(),
	paidAmountKopecks: z.number().optional(),
	status: z.union([invoiceStatusSchema, z.literal("warranty_100")]),
	items: z.array(billingInvoiceLineItemSchema),
	createdAt: z.string(),
	paidAt: z.string().optional(),
	paymentMethod: z.string().optional(),
	originalPaymentId: z.string().optional(),
	cashBoxId: z.string().optional(),
	fiscalStatus: z
		.enum([
			"fiscalized",
			"pending",
			"pending_fiscal_sync",
			"offline_buffered",
			"refund",
			"correction",
			"error",
		])
		.optional(),
	isOfflineQueued: z.boolean().optional(),
	notes: z.string().optional(),
});

function extractBillingInvoiceDetail(evt: Event | undefined): BillingInvoice | undefined {
	if (!evt || !("detail" in evt) || evt.detail === undefined || evt.detail === null) {
		return undefined;
	}
	const parsed = billingInvoiceEventSchema.safeParse(evt.detail);
	return parsed.success ? parsed.data : undefined;
}

export function formatInvoiceDateInClinicTz(
	rawDate: unknown,
	rawCreatedAt: unknown,
	clinicTimezone?: string | null,
	now: Date | string | number = new Date(),
): string {
	if (typeof rawDate === "string" && rawDate.trim().length > 0) {
		return rawDate;
	}
	const tz = resolveClinicTimeZone(clinicTimezone);
	if (typeof rawCreatedAt === "string" && rawCreatedAt.trim().length > 0) {
		const parsed = new Date(rawCreatedAt);
		if (Number.isNaN(parsed.getTime())) return "—";
		return formatInClinicTz(parsed, tz, "DD.MM.YYYY");
	}
	const fallbackDate = now instanceof Date ? now : new Date(now);
	if (Number.isNaN(fallbackDate.getTime())) return "—";
	return formatInClinicTz(fallbackDate, tz, "DD.MM.YYYY");
}

export interface UseInvoicesDataParams {
	readonly initialInvoices?: BillingInvoice[] | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly currentDoctorName?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly memoryGuard: ReturnType<typeof useMemoryLeakGuard>;
}

export function useInvoicesData({
	initialInvoices,
	patientId,
	patientName,
	currentDoctorName = "",
	clinicTimezone: propClinicTimezone,
	memoryGuard,
}: UseInvoicesDataParams) {
	const storeClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(propClinicTimezone ?? storeClinicTimezone);
	const [invoices, setInvoices] = useState<BillingInvoice[]>(() => {
		if (initialInvoices && initialInvoices.length > 0) {
			return initialInvoices;
		}
		const stored = loadStoredInvoices();
		return stored.length > 0 ? stored : [];
	});
	const [cursor, setCursor] = useState<{ updatedAt: string | null; id: string | null }>({
		updatedAt: null,
		id: null,
	});
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const invoicesQuery = useInvoicesKeysetQuery({
		orgId: activeOrgId,
		patientId,
		limit: 100,
		cursorUpdatedAt: cursor.updatedAt,
		cursorId: cursor.id,
		enabled: typeof window !== "undefined",
	});

	useEffect(() => {
		if (invoicesQuery.error) {
			clientLogger.warn(
				"[useInvoicesData] Сбой синхронизации счетов с сервером, продолжение с локальными данными",
				invoicesQuery.error,
				{ module: "Billing" },
			);
			return;
		}
		if (!invoicesQuery.data) {
			return;
		}
		const rawList = extractInvoicesFromResponse(invoicesQuery.data);
		if (rawList.length === 0) {
			return;
		}
		const mapped: BillingInvoice[] = rawList.map((raw, idx) => {
			const toAmountValue = (val: unknown): number | string | null | undefined =>
				typeof val === "number" || typeof val === "string" || val === null
					? val
					: undefined;
			const resolvedTotal = resolveInvoiceTotalAmountRub({
				totalAmountRub: toAmountValue(raw.totalAmountRub),
				totalRub: toAmountValue(raw.totalRub ?? raw.priceRub),
				subtotalRub: toAmountValue(raw.subtotalRub),
				discountRub: toAmountValue(raw.discountRub),
			});

			const totalAmountKopecks =
				typeof raw.totalAmountKopecks === "number"
					? raw.totalAmountKopecks
					: typeof raw.totalKopecks === "number"
						? raw.totalKopecks
						: rublesToKopecks(resolvedTotal);

			const invoiceNumber = String(
				raw.number ||
					raw.invoiceNumber ||
					`СЧ-${String(raw.id || idx).slice(-6)}`,
			);
			const total = kopecksToRubles(totalAmountKopecks);
			let paidAmountKopecks = 0;
			if (typeof raw.paidAmountKopecks === "number" && Number.isFinite(raw.paidAmountKopecks)) {
				paidAmountKopecks = raw.paidAmountKopecks;
			} else if (typeof raw.paidAmountRub === "number" || typeof raw.paidAmountRub === "string") {
				const parsedPaidKop = parseStrictRublesToKopecks(raw.paidAmountRub);
				if (parsedPaidKop !== null) {
					paidAmountKopecks = parsedPaidKop;
				} else {
					clientLogger.warn(
						"[useInvoicesData] Некорректная сумма оплаты paidAmountRub в ответе сервера",
						{ invoiceId: raw.id, paidAmountRub: raw.paidAmountRub },
						{ module: "Billing" },
					);
					paidAmountKopecks = raw.status === "paid" ? totalAmountKopecks : 0;
				}
			} else if (raw.status === "paid") {
				paidAmountKopecks = totalAmountKopecks;
			}
			const paid = kopecksToRubles(paidAmountKopecks);
			const normalizedStatus: BillingInvoice["status"] =
				raw.status === "warranty_100"
					? "warranty_100"
					: normalizeInvoiceStatus(
							typeof raw.status === "string" ? raw.status : undefined,
							total,
							paid,
						);

			const rawItemsList = Array.isArray(raw.items) ? raw.items : [];
			const items: InvoiceLineItem[] = rawItemsList.length > 0
				? rawItemsList
						.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
						.map((item, itemIdx) => {
							const parsedQty = parseStrictFiniteNumber(item.quantity);
							const resolvedQty = parsedQty !== null && parsedQty > 0 ? parsedQty : 1;
							const parsedPriceRub =
								typeof item.priceRub === "number" || typeof item.priceRub === "string"
									? parseStrictRublesInput(item.priceRub)
									: null;
							const resolvedPriceRub = parsedPriceRub !== null ? parsedPriceRub : total;
							const itemTotal = typeof item.totalAmountRub === "number"
								? item.totalAmountRub
								: typeof item.totalRub === "number"
									? item.totalRub
									: parsedPriceRub !== null
										? parsedPriceRub * resolvedQty
										: 0;
							return {
								id: typeof item.id === "string" ? item.id : `li-${String(raw.id || idx)}-${itemIdx}`,
								code: typeof item.code === "string" ? item.code : typeof item.serviceCode === "string" ? item.serviceCode : undefined,
								code804n: typeof item.code804n === "string" ? item.code804n : undefined,
								serviceCode: typeof item.serviceCode === "string" ? item.serviceCode : null,
								name: typeof item.name === "string" ? item.name : typeof item.title === "string" ? item.title : "Стоматологические услуги",
								serviceName: typeof item.serviceName === "string" ? item.serviceName : undefined,
								title: typeof item.title === "string" ? item.title : undefined,
								quantity: resolvedQty,
								priceRub: resolvedPriceRub,
								unitPriceRub: typeof item.unitPriceRub === "number" ? item.unitPriceRub : undefined,
								totalRub: typeof item.totalRub === "number" ? item.totalRub : undefined,
								totalAmountRub: itemTotal,
								toothNumber: typeof item.toothNumber === "number" || typeof item.toothNumber === "string" ? item.toothNumber : null,
							};
						})
				: total > 0
					? [
							{
								id: `li-${String(raw.id || idx)}`,
								code: String(raw.code || raw.serviceCode || ""),
								name: String(
									raw.title || raw.name || "Стоматологические услуги",
								),
								quantity: (() => {
									const q = parseStrictFiniteNumber(raw.quantity);
									return q !== null && q > 0 ? q : 1;
								})(),
								priceRub: total,
								totalAmountRub: total,
							},
						]
					: [];

			const fiscalCandidate = typeof raw.fiscalStatus === "string" ? raw.fiscalStatus : undefined;
			const fiscalStatus: BillingInvoice["fiscalStatus"] =
				fiscalCandidate === "fiscalized" ||
				fiscalCandidate === "pending" ||
				fiscalCandidate === "pending_fiscal_sync" ||
				fiscalCandidate === "offline_buffered" ||
				fiscalCandidate === "refund" ||
				fiscalCandidate === "correction" ||
				fiscalCandidate === "error"
					? fiscalCandidate
					: undefined;

			return {
				id: String(raw.id || `inv-${Date.now()}-${idx}`),
				organizationId:
					typeof raw.organizationId === "string"
						? raw.organizationId
						: undefined,
				visitId:
					typeof raw.visitId === "string" ? raw.visitId : null,
				number: invoiceNumber,
				invoiceNumber,
				patientId: String(raw.patientId || patientId || ""),
				patientName: String(raw.patientName || patientName || ""),
				patientPhone:
					typeof raw.patientPhone === "string"
						? raw.patientPhone
						: undefined,
				doctorName: String(raw.doctorName || currentDoctorName),
				date: formatInvoiceDateInClinicTz(raw.date, raw.createdAt, resolvedClinicTz),
				totalAmountRub: total,
				totalAmountKopecks,
				paidAmountRub: paid,
				paidAmountKopecks,
				status: normalizedStatus,
				items,
				createdAt:
					typeof raw.createdAt === "string"
						? raw.createdAt
						: new Date().toISOString(),
				paidAt: typeof raw.paidAt === "string" ? raw.paidAt : undefined,
				paymentMethod:
					typeof raw.paymentMethod === "string"
						? raw.paymentMethod
						: undefined,
				originalPaymentId:
					typeof raw.originalPaymentId === "string"
						? raw.originalPaymentId
						: undefined,
				cashBoxId:
					typeof raw.cashBoxId === "string"
						? raw.cashBoxId
						: undefined,
				fiscalStatus,
				isOfflineQueued:
					typeof raw.isOfflineQueued === "boolean"
						? raw.isOfflineQueued
						: undefined,
				notes: typeof raw.notes === "string" ? raw.notes : undefined,
			};
		});

		if (!memoryGuard.isMounted()) return;
		setInvoices((prev) => {
			const merged = mergeServerInvoicesIntoLocal(prev, mapped);
			saveStoredInvoices(merged);
			return merged;
		});
	}, [invoicesQuery.data, invoicesQuery.error, patientId, patientName, currentDoctorName, resolvedClinicTz, memoryGuard]);

	const loadNextInvoicesPage = useCallback(() => {
		const nextUpdatedAt = invoicesQuery.data?.nextCursorUpdatedAt ?? null;
		const nextId = invoicesQuery.data?.nextCursorId ?? null;
		if (invoicesQuery.data?.hasMore && nextUpdatedAt && nextId) {
			setCursor({ updatedAt: nextUpdatedAt, id: nextId });
		}
	}, [invoicesQuery.data]);

	// Real-time reactive synchronization across tabs and modules (Treatment Plans -> Invoices)
	useEffect(() => {
		if (typeof window === "undefined") return;
		const handleExternalInvoiceUpdate = (evt?: Event) => {
			const customDetail = extractBillingInvoiceDetail(evt);
			const stored = loadStoredInvoices();
			setInvoices((prev) => {
				const map = new Map<string, BillingInvoice>();
				if (customDetail?.id) {
					map.set(customDetail.id, customDetail);
					if (customDetail.number) map.set(customDetail.number, customDetail);
				}
				for (const inv of stored) {
					map.set(inv.id, inv);
					if (inv.number) map.set(inv.number, inv);
				}
				for (const inv of prev) {
					if (!map.has(inv.id) && (!inv.number || !map.has(inv.number))) {
						map.set(inv.id, inv);
						if (inv.number) map.set(inv.number, inv);
					}
				}
				return Array.from(new Set(map.values()));
			});
		};

		const unlisten1 = memoryGuard.safeAddEventListener(
			window,
			"dente-invoices-updated",
			handleExternalInvoiceUpdate,
		);
		const unlisten2 = memoryGuard.safeAddEventListener(
			window,
			"storage",
			handleExternalInvoiceUpdate,
		);
		return () => {
			unlisten1();
			unlisten2();
		};
	}, [memoryGuard]);

	return {
		invoices,
		setInvoices,
		hasMoreInvoices: Boolean(invoicesQuery.data?.hasMore),
		loadNextInvoicesPage,
	};
}
