import { useState, useCallback, useEffect } from "react";
import { z } from "zod";
import { denteClinicalReadHeaders } from "../../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { isPlainRecord } from "../../../../utils/typeGuards";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { fetchLabOrdersRequest } from "../../../../services/labOrdersApi";
import type { DentalLabOrderData } from "../../labMath";
import { useAppStore } from "../../../../store/appStore";
import { CANONICAL_DEMO_LAB_ORDERS } from "../constants";
import { onClinicEvent } from "../../../../lib/clinicEventBus";
import { buildPendingLabOrderDraftStorageKey } from "../../labStorageKeys";
import { getPendingLabOrderDraft } from "../../../radiology/mpr/exports/cbctAttachmentMemoryStore";

const labOrderStageKeySchema = z.enum([
	"sent",
	"in_progress",
	"fitting",
	"ready",
	"completed",
	"sent_to_lab",
	"fitting_scheduled",
	"delivered_completed",
	"correction_remake",
	"model_cad_design",
	"framework_wax_milling",
	"sintering_ceramic_layering",
	"fitting_in_mouth",
	"final_glaze",
	"delivered_to_clinic",
	"impression_scan",
	"cad_modeling",
	"milling_casting",
	"framework_fitting",
	"ceramic_layering",
	"ready_in_clinic",
	"patient_fixation",
]);

const numericOrStringRubSchema = z
	.union([z.number(), z.string().transform((v) => Number(v))])
	.refine((n) => Number.isFinite(n))
	.nullable()
	.optional();

const optStr = () => z.string().nullish().transform((v) => v ?? undefined);
const optBool = () => z.boolean().nullish().transform((v) => v ?? undefined);
const optNum = () => z.number().nullish().transform((v) => v ?? undefined);

const partialLabOrderSchema = z.object({
	id: z.string().optional(),
	orderNumber: z.union([z.string(), z.number()]).nullish().transform((v) => v ?? undefined),
	patientId: optStr(),
	patientName: optStr(),
	doctorId: z.string().nullable().optional(),
	doctorName: z.string().nullable().optional(),
	laboratoryName: z.string().nullable().optional(),
	labName: z.string().nullable().optional(),
	technicianName: z.string().nullable().optional(),
	labPhone: z.string().nullable().optional(),
	technicianPhone: z.string().nullable().optional(),
	secureToken: optStr(),
	portalToken: z.string().nullable().optional(),
	toothFdi: z.union([z.string(), z.number().transform((n) => String(n))]).nullable().optional(),
	selectedTeeth: z.array(z.number()).optional(),
	teeth: z.array(z.number()).optional(),
	jawScope: z.enum(["upper", "lower", "both"]).nullable().optional(),
	constructionType: optStr(),
	workType: z.string().nullable().optional(),
	materialId: z.string().nullable().optional(),
	material: z.string().nullable().optional(),
	impressionType: z.string().nullable().optional(),
	colorVita: z.string().nullable().optional(),
	shadeSystem: z.enum(["classical", "3d_master", "bleach"]).nullish().transform((v) => v ?? undefined),
	shadeCervical: optStr(),
	shadeBody: optStr(),
	shadeIncisal: optStr(),
	shadeStump: z.string().nullable().optional(),
	translucency: optStr(),
	mamelons: optBool(),
	opalescence: optBool(),
	calcifications: optBool(),
	occlusalScheme: optStr(),
	contactTightness: optStr(),
	surfaceTexture: optStr(),
	cementGapMicrons: optNum(),
	status: optStr(),
	stage: z.string().nullable().optional(),
	scheduledVisitDate: z.string().nullable().optional(),
	fittingDate: z.string().nullable().optional(),
	fittingCollisionWarning: optStr(),
	currentStage: labOrderStageKeySchema.nullish().transform((v) => v ?? undefined),
	stageHistory: z.array(z.object({
		stage: labOrderStageKeySchema,
		timestamp: z.string(),
		note: z.string().optional(),
	})).optional(),
	dueDate: z.string().nullable().optional(),
	frameworkTrialDate: z.string().nullable().optional(),
	ceramicTrialDate: z.string().nullable().optional(),
	deliveryDate: z.string().nullable().optional(),
	treatmentPlanId: z.string().nullable().optional(),
	stageId: z.string().nullable().optional(),
	stageNumber: z.number().nullable().optional(),
	stageTitle: z.string().nullable().optional(),
	includeImpressionBilling: optBool(),
	clinicalNotes: z.string().nullable().optional(),
	labComments: z.string().nullable().optional(),
	attachedImageUrl: z.string().nullable().optional(),
	priceRub: numericOrStringRubSchema,
	labCostRub: numericOrStringRubSchema,
	costRub: numericOrStringRubSchema,
	costKopecks: z.number().nullable().optional(),
	labCostKopecks: z.number().nullable().optional(),
	clinicSharePct: optNum(),
	doctorSharePct: optNum(),
	doctorDeductionRub: z.number().nullable().optional(),
	paidFromCashOperationId: z.string().nullable().optional(),
	isUrgent: optBool(),
	urgent: optBool(),
	isLockedInstalled: optBool(),
	isPartialDelivery: optBool(),
	isWarranty: optBool(),
	isWarrantyRemake: optBool(),
	isWarrantyRework: optBool(),
	warrantyLiabilityType: z.string().nullable().optional(),
	reworkReason: optStr(),
	originalOrderId: optStr(),
	originalOrderNumber: optStr(),
	createdAt: optStr(),
	updatedAt: optStr(),
	order_number: z.string().nullable().optional(),
	patient_id: z.string().nullable().optional(),
	patient_name: z.string().nullable().optional(),
	doctor_id: z.string().nullable().optional(),
	doctor_name: z.string().nullable().optional(),
	clinicName: z.string().nullable().optional(),
	clinic_name: z.string().nullable().optional(),
	lab_name: z.string().nullable().optional(),
	workTypeId: z.string().nullable().optional(),
	materialName: z.string().nullable().optional(),
	shadeCode: z.string().nullable().optional(),
	stumpShadeCode: z.string().nullable().optional(),
	patientPriceRub: numericOrStringRubSchema,
	patientPriceKopecks: z.number().nullable().optional(),
	priceKopecks: z.number().nullable().optional(),
	orderDateIso: z.string().nullable().optional(),
	expectedLabDateIso: z.string().nullable().optional(),
	scheduledVisitDateIso: z.string().nullable().optional(),
	fittingDateIso: z.string().nullable().optional(),
	appointmentId: z.string().nullable().optional(),
});

function toPartialLabOrderData(raw: unknown): (Partial<DentalLabOrderData> & { id: string }) | null {
	if (!isPlainRecord(raw)) return null;
	const parsed = partialLabOrderSchema.safeParse(raw);
	if (!parsed.success || typeof parsed.data.id !== "string") return null;
	const { patientId: maybePatientId, laboratoryName, ...rest } = parsed.data;
	return {
		...rest,
		...(rest.labName !== undefined
			? { labName: rest.labName }
			: laboratoryName !== undefined
				? { labName: laboratoryName }
				: {}),
		...(maybePatientId !== undefined ? { patientId: maybePatientId } : {}),
		id: parsed.data.id,
	};
}

export function toDentalLabOrderData(raw: unknown, requirePatientId = false): DentalLabOrderData | null {
	if (!isPlainRecord(raw)) return null;
	const parsed = partialLabOrderSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[useLabOrdersData] Skipped malformed lab order payload", parsed.error.issues, { module: "DentalLab" });
		return null;
	}
	const resolvedPatientId = parsed.data.patientId ?? parsed.data.patient_id ?? "";
	if (requirePatientId && !parsed.data.patientId && !parsed.data.patient_id) return null;
	const { laboratoryName, ...rest } = parsed.data;
	return {
		...rest,
		...(rest.labName !== undefined
			? { labName: rest.labName }
			: laboratoryName !== undefined
				? { labName: laboratoryName }
				: {}),
		patientId: resolvedPatientId,
	};
}

export interface UseLabOrdersDataParams {
	readonly initialOrders?: readonly DentalLabOrderData[] | undefined;
	readonly onOrdersChanged?: ((orders: readonly DentalLabOrderData[]) => void) | undefined;
	readonly onOpenOrderFromEvent?: (draft: DentalLabOrderData) => void;
}

export interface LabOrdersFetchResult {
	readonly orders: DentalLabOrderData[];
	readonly usedDemoFallback: boolean;
	readonly error: string | null;
}

export async function fetchLabOrdersList(options?: {
	readonly fetchImpl?: typeof fetch | undefined;
	readonly headers?: Record<string, string> | undefined;
	readonly timeoutMs?: number | undefined;
}): Promise<LabOrdersFetchResult> {
	const fetchFn = options?.fetchImpl ?? globalThis.fetch;
	const headers = options?.headers ?? denteClinicalReadHeaders();
	const timeoutMs = options?.timeoutMs ?? 8000;
	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
	try {
		let res: Response;
		try {
			res = await fetchLabOrdersRequest(undefined, {
				fetchImpl: fetchFn,
				headers,
				...(controller ? { signal: controller.signal } : {}),
			});
		} finally {
			if (timeoutId) clearTimeout(timeoutId);
		}
		if (!res.ok) {
			if (isDemoShowcaseMode()) {
				return {
					orders: [...CANONICAL_DEMO_LAB_ORDERS],
					usedDemoFallback: true,
					error: null,
				};
			}
			clientLogger.warn("[useLabOrdersData] Failed to load lab orders", { status: res.status }, { module: "DentalLab" });
			throw new Error("Не удалось загрузить наряды лаборатории. Повторите попытку.");
		}
		const rawData: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(rawData);
		const rawList: unknown[] = Array.isArray(unwrapped)
			? unwrapped
			: isPlainRecord(rawData) && Array.isArray(rawData.orders)
				? rawData.orders
				: [];
		const list = rawList
			.map((item) => toDentalLabOrderData(item))
			.filter((item): item is DentalLabOrderData => item !== null);
		if (list.length === 0 && isDemoShowcaseMode()) {
			return {
				orders: [...CANONICAL_DEMO_LAB_ORDERS],
				usedDemoFallback: true,
				error: null,
			};
		}
		return { orders: list, usedDemoFallback: false, error: null };
	} catch (err: unknown) {
		if (isDemoShowcaseMode()) {
			return {
				orders: [...CANONICAL_DEMO_LAB_ORDERS],
				usedDemoFallback: true,
				error: null,
			};
		}
		if (err instanceof Error && err.name === "AbortError") {
			return {
				orders: [],
				usedDemoFallback: false,
				error: "Сервер не ответил вовремя. Повторите загрузку нарядов.",
			};
		}
		clientLogger.warn("[useLabOrdersData] Lab orders request failed", err, { module: "DentalLab" });
		return {
			orders: [],
			usedDemoFallback: false,
			error: err instanceof Error ? err.message : "Не удалось загрузить наряды лаборатории. Повторите попытку.",
		};
	}
}

export function useLabOrdersData({ initialOrders, onOrdersChanged, onOpenOrderFromEvent }: UseLabOrdersDataParams) {
	const isDemo = isDemoShowcaseMode();
	const [orders, setOrders] = useState<DentalLabOrderData[]>(() =>
		initialOrders ? [...initialOrders] : isDemo ? [...CANONICAL_DEMO_LAB_ORDERS] : [],
	);
	const [isLoading, setIsLoading] = useState(!initialOrders && !isDemo);
	const [error, setError] = useState<string | null>(null);
	const labOrderStatuses = useAppStore((state) => (isPlainRecord(state) ? state.labOrderStatuses : undefined));

	const fetchOrders = useCallback(async () => {
		try {
			setOrders((current) => {
				if (current.length === 0) setIsLoading(true);
				return current;
			});
			setError(null);
			const result = await fetchLabOrdersList();
			if (result.error !== null) {
				setError(result.error);
				return;
			}
			setOrders(result.orders);
			onOrdersChanged?.(result.orders);
		} finally {
			setIsLoading(false);
		}
	}, [onOrdersChanged]);

	useEffect(() => {
		if (!initialOrders) void fetchOrders();
	}, [fetchOrders, initialOrders, labOrderStatuses]);

	useEffect(() => {
		return onClinicEvent("lab:open-order", (detail) => {
			let draft: DentalLabOrderData | undefined =
				isPlainRecord(detail) && "id" in detail
					? (toDentalLabOrderData(detail) ?? undefined)
					: undefined;
			if (!draft && typeof window !== "undefined") {
				const memoryDraft = getPendingLabOrderDraft();
				if (memoryDraft) {
					draft = memoryDraft;
				} else {
					try {
						const raw = window.localStorage.getItem(buildPendingLabOrderDraftStorageKey());
						if (raw) {
							const parsed: unknown = JSON.parse(raw);
							draft = toDentalLabOrderData(parsed) ?? undefined;
						}
					} catch (err) {
						clientLogger.warn("[useLabOrdersData] Failed to parse pending lab order draft", err, { module: "DentalLab" });
					}
				}
			}
			if (draft) onOpenOrderFromEvent?.(draft);
		});
	}, [onOpenOrderFromEvent]);

	useEffect(() => {
		return onClinicEvent("lab:order-created", (rawDetail) => {
			let candidate: unknown = rawDetail;
			if (isPlainRecord(rawDetail)) {
				if (isPlainRecord(rawDetail.data)) {
					candidate = rawDetail.data;
				} else if (isPlainRecord(rawDetail.order)) {
					candidate = rawDetail.order;
				}
			}
			const orderObj = toPartialLabOrderData(candidate);
			if (orderObj) {
				setOrders((prev) => {
					const idx = prev.findIndex((o) => o.id === orderObj.id || (orderObj.secureToken && o.secureToken === orderObj.secureToken));
					if (idx >= 0) {
						const next = [...prev];
						const existing = next[idx];
						if (existing) {
							next[idx] = { ...existing, ...orderObj };
						}
						return next;
					}
					if (typeof orderObj.patientId === "string") {
						return [{ ...orderObj, patientId: orderObj.patientId }, ...prev];
					}
					return prev;
				});
			}
			void fetchOrders();
		});
	}, [fetchOrders]);

	return { orders, setOrders, isLoading, error, fetchOrders };
}
