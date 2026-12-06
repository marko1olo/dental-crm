import { useState, useCallback, useEffect } from "react";
import { z } from "zod";
import { denteClinicalReadHeaders } from "../../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { isPlainRecord } from "../../../../utils/typeGuards";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { DentalLabOrderData } from "../../labMath";
import { useAppStore } from "../../../../store/appStore";
import { CANONICAL_DEMO_LAB_ORDERS } from "../constants";
import { onClinicEvent } from "../../../../lib/clinicEventBus";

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

const partialLabOrderSchema = z.object({
	id: z.string().optional(),
	orderNumber: z.union([z.string(), z.number()]).optional(),
	patientId: z.string().optional(),
	patientName: z.string().optional(),
	doctorId: z.string().nullable().optional(),
	doctorName: z.string().nullable().optional(),
	labName: z.string().nullable().optional(),
	technicianName: z.string().nullable().optional(),
	labPhone: z.string().nullable().optional(),
	technicianPhone: z.string().nullable().optional(),
	secureToken: z.string().optional(),
	portalToken: z.string().nullable().optional(),
	toothFdi: z.union([z.string(), z.number().transform((n) => String(n))]).nullable().optional(),
	selectedTeeth: z.array(z.number()).optional(),
	teeth: z.array(z.number()).optional(),
	jawScope: z.enum(["upper", "lower", "both"]).nullable().optional(),
	constructionType: z.string().optional(),
	workType: z.string().nullable().optional(),
	materialId: z.string().nullable().optional(),
	material: z.string().nullable().optional(),
	impressionType: z.string().nullable().optional(),
	colorVita: z.string().nullable().optional(),
	shadeSystem: z.enum(["classical", "3d_master", "bleach"]).optional(),
	shadeCervical: z.string().optional(),
	shadeBody: z.string().optional(),
	shadeIncisal: z.string().optional(),
	shadeStump: z.string().nullable().optional(),
	translucency: z.string().optional(),
	mamelons: z.boolean().optional(),
	opalescence: z.boolean().optional(),
	calcifications: z.boolean().optional(),
	occlusalScheme: z.string().optional(),
	contactTightness: z.string().optional(),
	surfaceTexture: z.string().optional(),
	cementGapMicrons: z.number().optional(),
	status: z.string().optional(),
	stage: z.string().nullable().optional(),
	scheduledVisitDate: z.string().nullable().optional(),
	fittingDate: z.string().nullable().optional(),
	fittingCollisionWarning: z.string().optional(),
	currentStage: labOrderStageKeySchema.optional(),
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
	includeImpressionBilling: z.boolean().optional(),
	clinicalNotes: z.string().nullable().optional(),
	labComments: z.string().nullable().optional(),
	attachedImageUrl: z.string().nullable().optional(),
	priceRub: z.number().nullable().optional(),
	labCostRub: z.number().nullable().optional(),
	costRub: z.number().nullable().optional(),
	costKopecks: z.number().nullable().optional(),
	labCostKopecks: z.number().nullable().optional(),
	clinicSharePct: z.number().optional(),
	doctorSharePct: z.number().optional(),
	doctorDeductionRub: z.number().nullable().optional(),
	paidFromCashOperationId: z.string().nullable().optional(),
	isUrgent: z.boolean().optional(),
	urgent: z.boolean().optional(),
	isLockedInstalled: z.boolean().optional(),
	isPartialDelivery: z.boolean().optional(),
	isWarranty: z.boolean().optional(),
	isWarrantyRemake: z.boolean().optional(),
	isWarrantyRework: z.boolean().optional(),
	warrantyLiabilityType: z.string().nullable().optional(),
	reworkReason: z.string().optional(),
	originalOrderId: z.string().optional(),
	originalOrderNumber: z.string().optional(),
	createdAt: z.string().optional(),
	updatedAt: z.string().optional(),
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
	patientPriceRub: z.number().nullable().optional(),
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
	const { patientId: maybePatientId, ...rest } = parsed.data;
	return {
		...rest,
		...(maybePatientId !== undefined ? { patientId: maybePatientId } : {}),
		id: parsed.data.id,
	};
}

function toDentalLabOrderData(raw: unknown, requirePatientId = false): DentalLabOrderData | null {
	if (!isPlainRecord(raw)) return null;
	const parsed = partialLabOrderSchema.safeParse(raw);
	if (!parsed.success) return null;
	const resolvedPatientId = parsed.data.patientId ?? parsed.data.patient_id ?? "";
	if (requirePatientId && !parsed.data.patientId && !parsed.data.patient_id) return null;
	return { ...parsed.data, patientId: resolvedPatientId };
}

export interface UseLabOrdersDataParams {
	readonly initialOrders?: readonly DentalLabOrderData[] | undefined;
	readonly onOrdersChanged?: ((orders: readonly DentalLabOrderData[]) => void) | undefined;
	readonly onOpenOrderFromEvent?: (draft: DentalLabOrderData) => void;
}

export function useLabOrdersData({ initialOrders, onOrdersChanged, onOpenOrderFromEvent }: UseLabOrdersDataParams) {
	const isDemo = isDemoShowcaseMode() || (typeof window !== "undefined" && window.location.search.includes("demo=true"));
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
			const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
			const timeoutId = controller ? setTimeout(() => controller.abort(), 2500) : null;
			let res: Response;
			try {
				res = await fetch("/api/lab/orders", {
					headers: denteClinicalReadHeaders(),
					...(controller ? { signal: controller.signal } : {}),
				});
			} finally {
				if (timeoutId) clearTimeout(timeoutId);
			}
			if (!res.ok) {
				if (isDemoShowcaseMode() || (typeof window !== "undefined" && window.location.search.includes("demo=true"))) {
					setOrders([...CANONICAL_DEMO_LAB_ORDERS]);
					onOrdersChanged?.(CANONICAL_DEMO_LAB_ORDERS);
					return;
				}
				throw new Error(`Ошибка загрузки нарядов ЗТЛ: ${res.status}`);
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
			if (list.length === 0 && (isDemoShowcaseMode() || (typeof window !== "undefined" && window.location.search.includes("demo=true")))) {
				setOrders([...CANONICAL_DEMO_LAB_ORDERS]);
				onOrdersChanged?.(CANONICAL_DEMO_LAB_ORDERS);
				return;
			}
			setOrders(list);
			onOrdersChanged?.(list);
		} catch (err: unknown) {
			if (isDemoShowcaseMode() || (typeof window !== "undefined" && window.location.search.includes("demo=true"))) {
				setOrders([...CANONICAL_DEMO_LAB_ORDERS]);
				onOrdersChanged?.(CANONICAL_DEMO_LAB_ORDERS);
				return;
			}
			setError(err instanceof Error ? err.message : "Не удалось загрузить наряды ЗТЛ");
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
				try {
					const raw = window.localStorage.getItem("dente_pending_lab_order_draft");
					if (raw) {
						const parsed: unknown = JSON.parse(raw);
						draft = toDentalLabOrderData(parsed) ?? undefined;
					}
				} catch (err) {
					clientLogger.warn("[useLabOrdersData] Failed to parse pending lab order draft", err, { module: "DentalLab" });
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
