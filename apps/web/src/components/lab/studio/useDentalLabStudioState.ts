/**
 * apps/web/src/components/lab/studio/useDentalLabStudioState.ts
 *
 * State, live API sync, and action handlers for DentalLabStudioModal.
 */

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { z } from "zod";
import { generateUuidV7, kopecksToRubles, formatDateKeyInTimeZone, shiftCalendarDay, todayDateKeyInTimeZone, type DsdAnalysisData } from "@dental/shared";
import { parseStrictFiniteNumber, parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import {
	CANONICAL_LAB_STAGES,
	getClinicLaboratories, getPartnerLaboratories,
	SEED_LAB_ORDERS, type DentalLabOrderEntry, type DentalLabStage,
	addWorkingDaysRu, calcNetRevenueKopecks, getMaterialMeta, isOrderOverdue,
	mapDbStatusToStage, STAGE_TO_DB_STATUS,
} from "../dentalLabCatalogData";
import type { ReadyInClinicLabOrder } from "../DentalLabReadyInClinicModal";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";
import type { ProstheticWarrantyPassportWithNullableProtocol } from "../../orthopedics/OrthopedicPassportA4Modal";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	consumePendingLabShadePreset,
	resolveCustomLabNamesStorageKey,
	resolveDefaultLabNameStorageKey,
} from "../labStorageKeys";
import {
	fetchLabOrdersRequest,
	patchLabOrderStatusRequest,
} from "../../../services/labOrdersApi";
import { showToast } from "../../GlobalToast";
import type { DentalLabOrderData } from "../labMath";
import {
	getLabApiBaseUrl,
	parseOrderTeeth,
	resolveOrderMaterialId,
	resolveOrderShade,
	resolveOrderLab,
	resolveOrderDueDate,
	resolveOrderNotes,
} from "../orderHelpers/dentalLabOrderMappers";

export type LabFilterTab = "all" | "in_work" | "in_clinic" | "overdue";
export type LabStudioMainTab = "new_order" | "registry" | "print_blank";

export interface UseDentalLabStudioParams {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialToothFdi?: string | number | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly initialTab?: LabStudioMainTab | "main" | "shades" | "stages" | "print" | undefined;
	readonly onOrderCreated?: ((order: DentalLabOrderEntry) => void) | undefined;
	readonly onOrderSaved?: ((order?: DentalLabOrderData | DentalLabOrderEntry) => void) | undefined;
	readonly onSaveOrder?: ((order?: DentalLabOrderData | DentalLabOrderEntry) => void) | undefined;
	readonly initialOrder?: DentalLabOrderData | DentalLabOrderEntry | null | undefined;
	readonly editingOrder?: DentalLabOrderData | DentalLabOrderEntry | null | undefined;
	readonly initialTeeth?: number[] | undefined;
	readonly initialMaterial?: string | undefined;
	readonly initialShade?: string | undefined;
	readonly initialNotes?: string | undefined;
	readonly dsdAnalysis?: Partial<DsdAnalysisData> | undefined;
	readonly currentToothNumber?: string | number | undefined;
}

const prostheticWarrantyPassportPayloadSchema = z.object({
	orderNumber: z.string().min(1),
	batchCode: z.string().min(1).nullable(),
	patientFullName: z.string().min(1),
	clinicName: z.string().min(1),
	doctorFullName: z.string().min(1),
	technicianLabName: z.string().min(1).nullable(),
	toothFdi: z.string().min(1),
	restorationType: z.string().min(1),
	frameworkMaterial: z.string().min(1),
	shade: z.string().min(1),
	shadeStump: z.string().nullable().optional(),
	cementationProtocol: z.string().min(1).nullable(),
	warrantyYears: z.number(),
	warrantyMonths: z.number().optional(),
	fixationDate: z.string(),
	expirationDate: z.string(),
	gostStandard: z.string().optional().default("ГОСТ Р 51087-97 / Стандарты СтАР"),
	sanpinDisinfectionMark: z.string().optional().default("СанПиН 3.3686-21: Дезинфекция оттисков и протезов выполнена"),
	isDraft: z.boolean().optional(),
	draftNotice: z.string().optional(),
	certificateNumber: z.string().optional(),
	integritySha256: z.string().optional(),
});

interface LabDoctorRef {
	readonly id?: string | undefined;
	readonly fullName?: string | undefined;
	readonly name?: string | undefined;
}

interface LabPatientRef {
	readonly id: string;
	readonly fullName: string;
	readonly phone?: string | undefined;
}

function toLabDoctorRef(raw: unknown): LabDoctorRef | null {
	if (!isPlainRecord(raw)) return null;
	return {
		id: readOptionalStringProp(raw, "id"),
		fullName: readOptionalStringProp(raw, "fullName"),
		name: readOptionalStringProp(raw, "name"),
	};
}

function toLabPatientRef(raw: unknown): LabPatientRef | null {
	if (!isPlainRecord(raw)) return null;
	const id = readOptionalStringProp(raw, "id");
	if (!id) return null;
	const fullName =
		readOptionalStringProp(raw, "fullName") ||
		readOptionalStringProp(raw, "name") ||
		`${readOptionalStringProp(raw, "lastName") || ""} ${readOptionalStringProp(raw, "firstName") || ""}`.trim();
	const phone = readOptionalStringProp(raw, "phone");
	return { id, fullName, phone };
}

function readOrderString(order: unknown, ...keys: string[]): string | undefined {
	if (!isPlainRecord(order)) return undefined;
	for (const key of keys) {
		const value = order[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return undefined;
}

function readOrderNumber(order: unknown, ...keys: string[]): number | undefined {
	if (!isPlainRecord(order)) return undefined;
	for (const key of keys) {
		const value = order[key];
		if (typeof value === "number" && Number.isFinite(value)) return value;
	}
	return undefined;
}

function readOrderBoolean(order: unknown, ...keys: string[]): boolean {
	if (!isPlainRecord(order)) return false;
	for (const key of keys) {
		if (Boolean(order[key])) return true;
	}
	return false;
}

function readOrderStage(order: unknown): DentalLabStage | undefined {
	if (!isPlainRecord(order) || typeof order.stage !== "string") return undefined;
	return CANONICAL_LAB_STAGES.find((stageItem) => stageItem.id === order.stage)?.id;
}

export function useDentalLabStudioState(params: UseDentalLabStudioParams) {
	const {
		isOpen, onClose, initialToothFdi, patientName, doctorName, patientId, doctorId,
		initialTab = "new_order", onOrderCreated, onOrderSaved, onSaveOrder, initialTeeth,
		initialMaterial, initialShade, initialNotes,
		currentToothNumber, initialOrder, editingOrder,
	} = params;

	const targetOrder = editingOrder || initialOrder || null;
	const { hasDentalLab } = useWorkspaceProfile();
	const storeSelectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const storeActiveDoctorName = useAppStore((s) => s.activeDoctorName);
	const dashboard = useAppStore((s) => s.dashboard);

	const currentAuthDoctor = useMemo(() => {
		const rawDoc = dashboard && "activeDoctor" in dashboard
			? toLabDoctorRef(dashboard.activeDoctor)
			: null;
		if (rawDoc?.id) return rawDoc;
		const docsList = dashboard && "doctors" in dashboard && Array.isArray(dashboard.doctors)
			? dashboard.doctors.map(toLabDoctorRef).filter((doc): doc is LabDoctorRef => doc !== null)
			: [];
		return docsList.length > 0 && docsList[0]?.id ? docsList[0] : null;
	}, [dashboard]);

	const dashboardPatientRefs = useMemo(() => {
		if (!dashboard?.patients || !Array.isArray(dashboard.patients)) return [];
		return dashboard.patients.map(toLabPatientRef).filter((p): p is LabPatientRef => p !== null);
	}, [dashboard?.patients]);

	const effectivePatientId = patientId || storeSelectedPatientId || undefined;
	const activePatient = useMemo(
		() => (!effectivePatientId ? null : dashboardPatientRefs.find((p) => p.id === effectivePatientId) || null),
		[effectivePatientId, dashboardPatientRefs],
	);
	const effectivePatientName = targetOrder?.patientName || patientName || activePatient?.fullName || (isDemoShowcaseMode() ? "Ковалев Дмитрий Сергеевич" : "");
	const effectiveDoctorName = readOrderString(targetOrder, "doctorName") || doctorName || currentAuthDoctor?.fullName || currentAuthDoctor?.name || storeActiveDoctorName || (isDemoShowcaseMode() ? "Д-р Смирнова Е. В. (Ортопед)" : "");
	const effectiveDoctorId = readOrderString(targetOrder, "doctorId") || doctorId || currentAuthDoctor?.id || undefined;
	const clinicTimezone = dashboard?.clinicSettings?.profile?.timezone;

	const [patientInput, setPatientInput] = useState<string>(() => targetOrder?.patientName || effectivePatientName);
	const lastPatientContextRef = useRef<string>(`${effectivePatientId || ""}|${effectivePatientName || ""}|${targetOrder?.id || ""}`);

	useEffect(() => {
		const nextContextKey = `${effectivePatientId || ""}|${effectivePatientName || ""}|${targetOrder?.id || ""}`;
		const contextChanged = lastPatientContextRef.current !== nextContextKey;
		if (contextChanged) lastPatientContextRef.current = nextContextKey;
		if (targetOrder) {
			const ordPatName = targetOrder.patientName || readOrderString(targetOrder, "patient_name");
			if (typeof ordPatName === "string" && ordPatName.trim()) {
				setPatientInput(ordPatName.trim());
				return;
			}
		}
		if (contextChanged) setPatientInput(effectivePatientName || "");
		else if (effectivePatientName && !patientInput) setPatientInput(effectivePatientName);
	}, [targetOrder, effectivePatientId, effectivePatientName, patientInput]);

	const availablePatients = useMemo(
		() => dashboardPatientRefs.filter((p) => Boolean(p.fullName)),
		[dashboardPatientRefs],
	);

	const matchedPatient = useMemo(() => !patientInput ? null : availablePatients.find((p) => p.fullName.toLowerCase() === patientInput.trim().toLowerCase()) || null, [patientInput, availablePatients]);
	const currentPatientName = patientInput.trim() || effectivePatientName || (isDemoShowcaseMode() ? "Ковалев Дмитрий Сергеевич" : "");
	const currentPatientId = matchedPatient?.id || effectivePatientId;

	const [customLabs, setCustomLabs] = useState<string[]>(() => {
		if (typeof window === "undefined" || typeof localStorage === "undefined") return [];
		try {
			const saved = localStorage.getItem(resolveCustomLabNamesStorageKey(dashboard?.clinicSettings?.profile?.organizationId));
			const parsed: unknown = saved ? JSON.parse(saved) : [];
			return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
		} catch (err) {
			clientLogger.warn("[DentalLabStudioModal] Failed to parse custom labs from localStorage", err, { module: "DentalLab" });
			return [];
		}
	});

	const [orders, setOrders] = useState<DentalLabOrderEntry[]>(() => isDemoShowcaseMode() ? [...SEED_LAB_ORDERS] : []);

	const existingOrderLabs = useMemo(() => {
		const set = new Set<string>();
		orders.forEach((o) => {
			if (o.laboratoryName && typeof o.laboratoryName === "string" && o.laboratoryName.trim()) set.add(o.laboratoryName.trim());
		});
		return Array.from(set);
	}, [orders]);

	const baseClinicLabs = useMemo(() => {
		const clinicLabs = getClinicLaboratories();
		if (clinicLabs.length > 0) return clinicLabs;
		return getPartnerLaboratories().map((p) => p.name);
	}, []);

	const allLaboratories = useMemo(() => {
		const unique = Array.from(new Set([...baseClinicLabs, ...existingOrderLabs, ...customLabs].filter(Boolean)));
		return unique.length === 0 ? ["Собственная лаборатория клиники"] : unique;
	}, [baseClinicLabs, existingOrderLabs, customLabs]);

	const normalizedInitialTab: LabStudioMainTab = initialTab === "print" || initialTab === "print_blank" ? "print_blank" : initialTab === "registry" ? "registry" : "new_order";
	const [activeMainTab, setActiveMainTab] = useState<LabStudioMainTab>(normalizedInitialTab);
	useEffect(() => {
		if (initialTab) {
			const norm: LabStudioMainTab = initialTab === "print" || initialTab === "print_blank" ? "print_blank" : initialTab === "registry" ? "registry" : "new_order";
			setActiveMainTab(norm);
		}
	}, [initialTab]);

	const [activeFilter, setActiveFilter] = useState<LabFilterTab>("all");
	const [searchQuery, setSearchQuery] = useState("");
	const [selectedOrderForPrint, setSelectedOrderForPrint] = useState<DentalLabOrderEntry | null>(null);
	const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
	const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const showTimedFeedback = useCallback((message: string, durationMs = 2500) => {
		if (feedbackTimerRef.current !== null) clearTimeout(feedbackTimerRef.current);
		setFeedbackToast(message);
		feedbackTimerRef.current = setTimeout(() => {
			setFeedbackToast(null);
			feedbackTimerRef.current = null;
		}, durationMs);
	}, []);

	useEffect(() => () => {
		if (feedbackTimerRef.current !== null) {
			clearTimeout(feedbackTimerRef.current);
			feedbackTimerRef.current = null;
		}
	}, []);

	const targetOrderTeeth = useMemo(() => parseOrderTeeth(targetOrder), [targetOrder]);
	const parsedInitialToothNum = parseStrictFiniteNumber(initialToothFdi ?? currentToothNumber);
	const initialToothNum =
		parsedInitialToothNum !== null && Number.isInteger(parsedInitialToothNum) && parsedInitialToothNum >= 11 && parsedInitialToothNum <= 85
			? parsedInitialToothNum
			: 0;
	const [selectedTeeth, setSelectedTeeth] = useState<number[]>(() => {
		if (targetOrderTeeth.length > 0) return targetOrderTeeth;
		if (initialTeeth && Array.isArray(initialTeeth) && initialTeeth.length > 0) return initialTeeth;
		return initialToothNum ? [initialToothNum] : [];
	});
	const [selectedMaterialId, setSelectedMaterialId] = useState<string>(() => {
		const fromOrder = resolveOrderMaterialId(targetOrder);
		if (fromOrder) return fromOrder;
		const trimmedInitialMaterial = initialMaterial?.trim();
		if (trimmedInitialMaterial) {
			return resolveOrderMaterialId({ material: trimmedInitialMaterial }) || "";
		}
		return "";
	});
	const [selectedShade, setSelectedShade] = useState<string>(() => resolveOrderShade(targetOrder) || initialShade?.trim() || "");
	const [selectedLab, setSelectedLab] = useState<string>(() => {
		const orderLab = resolveOrderLab(targetOrder);
		if (orderLab) return orderLab;
		const defaultClinicLabs = getClinicLaboratories();
		const fallbackLab = defaultClinicLabs.length > 0 ? (defaultClinicLabs[0] ?? "") : "";
		if (typeof window === "undefined" || typeof localStorage === "undefined") return fallbackLab;
		try {
			const savedDefault = localStorage.getItem(resolveDefaultLabNameStorageKey(dashboard?.clinicSettings?.profile?.organizationId));
			if (savedDefault) return savedDefault;
		} catch (storageErr) {
			clientLogger.warn("[DentalLabStudioModal] Could not read default lab from storage", storageErr, { module: "DentalLab" });
		}
		return fallbackLab;
	});

	useEffect(() => {
		if (!selectedLab && allLaboratories.length > 0) setSelectedLab(allLaboratories[0] ?? "");
	}, [allLaboratories, selectedLab]);

	const [isUrgent, setIsUrgent] = useState(() => Boolean(targetOrder?.isUrgent));
	const [isWarrantyRework, setIsWarrantyRework] = useState(() => readOrderBoolean(targetOrder, "isWarrantyRework", "isWarranty", "isWarrantyRemake"));
	const [isPassportModalOpen, setIsPassportModalOpen] = useState(false);
	const [livePassport, setLivePassport] = useState<ProstheticWarrantyPassportWithNullableProtocol | null>(null);

	const targetOrderStatus = readOrderString(targetOrder, "status");
	const targetOrderStage = readOrderStage(targetOrder);
	const isInstalled = Boolean(
		targetOrder && (
			targetOrderStatus === "installed" ||
			targetOrderStatus === "completed" ||
			readOrderBoolean(targetOrder, "isLockedInstalled") ||
			targetOrderStage === "seated"
		),
	);

	const handleOpenPassport = useCallback(async (order: DentalLabOrderData | DentalLabOrderEntry) => {
		setIsPassportModalOpen(true);
		try {
			const res = await fetch(
				`/api/lab/orders/${encodeURIComponent(order.id || "")}/warranty-passport`,
				{ headers: denteClinicalReadHeaders() },
			);
			if (res.ok) {
				const rawJson: unknown = await res.json();
				const unwrapped = unwrapApiEnvelope(rawJson);
				const container = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(rawJson) ? rawJson : null;
				const candidate = container && "passport" in container ? container.passport : container;
				const parsed = prostheticWarrantyPassportPayloadSchema.safeParse(candidate);
				if (parsed.success) setLivePassport(parsed.data);
			} else {
				clientLogger.warn("[DentalLabStudioModal] Сервер вернул ошибку при загрузке гарантийного паспорта", { status: res.status }, { module: "DentalLab" });
			}
		} catch (err) {
			clientLogger.warn("[DentalLabStudioModal] Не удалось загрузить серверный гарантийный паспорт", err, { module: "DentalLab" });
		}
	}, []);

	const [readyInClinicOrder, setReadyInClinicOrder] = useState<ReadyInClinicLabOrder | null>(null);
	const [isReadyInClinicOpen, setIsReadyInClinicOpen] = useState(false);
	const [is3DViewerOpen, setIs3DViewerOpen] = useState(false);
	const [scanViewerOrder, setScanViewerOrder] = useState<DentalLabOrderEntry | null>(null);
	const [notes, setNotes] = useState(() => {
		const fromOrder = resolveOrderNotes(targetOrder);
		if (fromOrder !== null) return fromOrder;
		const baseNotes = initialNotes?.trim() ?? "";
		const trimmedInitialMaterial = initialMaterial?.trim() ?? "";
		if (!trimmedInitialMaterial || resolveOrderMaterialId({ material: trimmedInitialMaterial })) {
			return baseNotes;
		}
		const unmappedMaterialLabels: Record<string, string> = {
			feldspathic_ceramic: "Полевошпатовая керамика",
			composite: "Композит (макет)",
		};
		const label = unmappedMaterialLabels[trimmedInitialMaterial] ?? trimmedInitialMaterial;
		const prefix = `[Материал из DSD: ${label}]`;
		return baseNotes.includes(label) ? baseNotes : (baseNotes ? `${prefix} ${baseNotes}` : prefix);
	});

	const selectedMaterial = useMemo(
		() => (selectedMaterialId ? getMaterialMeta(selectedMaterialId) : null),
		[selectedMaterialId],
	);
	const calculatedDueDate = useMemo(
		() => formatDateKeyInTimeZone(addWorkingDaysRu(new Date(), selectedMaterial?.defaultDurationDays ?? 5, clinicTimezone), clinicTimezone),
		[selectedMaterial, clinicTimezone],
	);
	const [customDueDate, setCustomDueDate] = useState<string>(() => resolveOrderDueDate(targetOrder, clinicTimezone) || "");

	useEffect(() => {
		if (!targetOrder) return;
		const teeth = parseOrderTeeth(targetOrder);
		if (teeth.length > 0) setSelectedTeeth(teeth);
		const matId = resolveOrderMaterialId(targetOrder);
		if (matId) setSelectedMaterialId(matId);
		const s = resolveOrderShade(targetOrder);
		if (s) setSelectedShade(s);
		const lab = resolveOrderLab(targetOrder);
		if (lab) {
			setSelectedLab(lab);
			setCustomLabs((prev) => (prev.includes(lab) || getClinicLaboratories().includes(lab) ? prev : [...prev, lab]));
		}
		const date = resolveOrderDueDate(targetOrder, clinicTimezone);
		if (date) setCustomDueDate(date);
		const n = resolveOrderNotes(targetOrder);
		if (n != null) setNotes(n);
		if (typeof targetOrder.isUrgent === "boolean") setIsUrgent(targetOrder.isUrgent);
		setIsWarrantyRework(readOrderBoolean(targetOrder, "isWarrantyRework", "isWarranty", "isWarrantyRemake"));
	}, [targetOrder]);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const pending = consumePendingLabShadePreset();
		if (pending) {
			const s = pending.shade || pending.afterShade || pending.shadeCode || pending.color;
			if (s) setSelectedShade(String(s));
		}
		return onClinicEvent("lab:apply-shade", (detail) => {
			if (!detail || typeof detail !== "object") return;
			const shade =
				("shade" in detail ? detail.shade : undefined) ||
				("afterShade" in detail ? detail.afterShade : undefined) ||
				("shadeCode" in detail ? detail.shadeCode : undefined) ||
				("color" in detail ? detail.color : undefined);
			if (shade) setSelectedShade(String(shade));
		});
	}, []);

	const effectiveDueDate = customDueDate || calculatedDueDate;
	const teethCount = selectedTeeth.length > 0 ? selectedTeeth.length : 1;
	const totalLabCostKopecks = selectedMaterial ? selectedMaterial.baseLabCostKopecks * teethCount : 0;
	const rawPatientPriceKopecks = selectedMaterial ? selectedMaterial.defaultPatientPriceKopecks * teethCount : 0;
	const totalPatientPriceKopecks = isWarrantyRework ? 0 : rawPatientPriceKopecks;
	const netClinicRevenueKopecks = calcNetRevenueKopecks(totalPatientPriceKopecks, totalLabCostKopecks);

	useEffect(() => {
		if (!targetOrder) return;
		const mappedEntry: DentalLabOrderEntry = {
			id: String(targetOrder.id || "edit-order"),
			orderNumber: String(targetOrder.orderNumber ?? "ЗТЛ-НОВЫЙ"),
			patientName: String(targetOrder.patientName || effectivePatientName || ""),
			doctorName: String(targetOrder.doctorName || effectiveDoctorName || ""),
			teeth: parseOrderTeeth(targetOrder),
			materialId: resolveOrderMaterialId(targetOrder) || selectedMaterialId,
			shadeCode: resolveOrderShade(targetOrder) || selectedShade,
			stage: readOrderStage(targetOrder) || mapDbStatusToStage(readOrderString(targetOrder, "status")),
			labCostKopecks: Number(readOrderNumber(targetOrder, "labCostKopecks", "costKopecks") ?? totalLabCostKopecks),
			patientPriceKopecks: Number(readOrderNumber(targetOrder, "patientPriceKopecks") ?? totalPatientPriceKopecks),
			laboratoryName: resolveOrderLab(targetOrder) || selectedLab,
			createdAt: String(readOrderString(targetOrder, "createdAt") || new Date().toISOString()),
			dueDate: resolveOrderDueDate(targetOrder, clinicTimezone) || calculatedDueDate,
			notes: resolveOrderNotes(targetOrder) || undefined,
			isUrgent: Boolean(targetOrder.isUrgent),
			isWarranty: Boolean(targetOrder.isWarranty || targetOrder.isWarrantyRework),
			isWarrantyRework: Boolean(targetOrder.isWarrantyRework || targetOrder.isWarranty),
		};
		setSelectedOrderForPrint(mappedEntry);
	}, [targetOrder, effectivePatientName, effectiveDoctorName, calculatedDueDate, selectedMaterialId, selectedShade, totalLabCostKopecks, totalPatientPriceKopecks, selectedLab]);

	useEffect(() => {
		if (!isOpen || typeof window === "undefined") return;
		let isCancelled = false;
		const abortController = new AbortController();
		async function loadLiveOrders() {
			try {
				const res = await fetchLabOrdersRequest(undefined, {
					apiUrlPrefix: getLabApiBaseUrl(),
					signal: abortController.signal,
				});
				if (!res.ok) return;
				const data = await res.json();
				const payload = data?.data ?? data;
				const list: unknown[] = Array.isArray(payload) ? payload : (Array.isArray(data?.orders) ? data.orders : []);
				if (list.length > 0 && !isCancelled) {
					const items = list.filter(isPlainRecord);
					setOrders(items.map((item, idx) => {
						const itemMaterialId = String(item.materialId || item.workTypeId || "zirconia_multilayer");
						const rawTeeth = Array.isArray(item.teethFdi) ? item.teethFdi : item.toothFdi ? [item.toothFdi] : [];
						const itemTeeth: readonly number[] = rawTeeth
							.map((t) => parseStrictFiniteNumber(t))
							.filter((t): t is number => t !== null && Number.isInteger(t) && t > 0);
						const fallbackCost = getMaterialMeta(itemMaterialId).baseLabCostKopecks * (itemTeeth.length > 0 ? itemTeeth.length : 1);
						const rawLabCost =
							parseStrictFiniteNumber(item.labCostKopecks) ??
							(typeof item.labCostRub === "number" || typeof item.labCostRub === "string"
								? parseStrictRublesToKopecks(item.labCostRub)
								: null) ??
							0;
						const rawPatientPrice =
							parseStrictFiniteNumber(item.patientPriceKopecks) ??
							(typeof item.priceRub === "number" || typeof item.priceRub === "string"
								? parseStrictRublesToKopecks(item.priceRub)
								: null) ??
							0;
						const rawStatus = typeof item.status === "string" ? item.status : typeof item.stage === "string" ? item.stage : null;
						return {
							id: String(item.id || `live-ord-${idx}`), orderNumber: String(item.orderNumber || item.gostOrderNumber || `ЗТЛ-${100 + idx}`),
							patientName: String(item.patientName || effectivePatientName || ""), doctorName: String(item.doctorName || effectiveDoctorName || ""),
							teeth: itemTeeth, materialId: itemMaterialId,
							shadeCode: String(item.shadeVita || item.shadeCode || item.colorVita || ""), stage: mapDbStatusToStage(rawStatus),
							labCostKopecks: rawLabCost > 0 ? rawLabCost : fallbackCost,
							patientPriceKopecks: Math.max(0, Math.round(rawPatientPrice)),
							laboratoryName: String(item.laboratoryName || item.labName || ""), createdAt: String(item.createdAt || new Date().toISOString()),
							dueDate: String(item.dueDate || calculatedDueDate), notes: String(item.notes || item.clinicalNotes || item.comment || "") || undefined, isUrgent: Boolean(item.isUrgent || item.urgent),
							isWarranty: Boolean(item.isWarranty || item.isWarrantyRework),
							isWarrantyRework: Boolean(item.isWarrantyRework || item.isWarranty),
							attachedImageUrl: typeof item.attachedImageUrl === "string" ? item.attachedImageUrl : typeof item.scanUrl === "string" ? item.scanUrl : undefined,
							patientPhone: typeof item.patientPhone === "string" ? item.patientPhone : undefined,
							doctorId: typeof item.doctorId === "string" ? item.doctorId : undefined,
						};
					}));
					const firstItem = items[0];
					const firstLab = firstItem
						? (typeof firstItem.laboratoryName === "string" ? firstItem.laboratoryName : typeof firstItem.labName === "string" ? firstItem.labName : "")
						: "";
					if (firstLab.trim()) setSelectedLab((prev) => prev || firstLab.trim());
				}
			} catch (err) {
				if (err instanceof Error && err.name === "AbortError") return;
				clientLogger.error("[DentalLabStudioModal] Failed to load live lab orders", err, { module: "DentalLab" });
			}
		}
		void loadLiveOrders();
		return () => {
			isCancelled = true;
			abortController.abort();
		};
	}, [isOpen, effectivePatientName, effectiveDoctorName, calculatedDueDate]);

	const toggleTooth = useCallback((tooth: number) => {
		setSelectedTeeth((prev) => prev.includes(tooth) ? prev.filter((t) => t !== tooth) : [...prev, tooth].sort((a, b) => a - b));
	}, []);

	const resetDraftFields = useCallback(() => {
		setPatientInput("");
		setSelectedTeeth([]);
		setSelectedMaterialId("");
		setSelectedShade("");
		setNotes("");
		setCustomDueDate("");
		setIsUrgent(false);
		setIsWarrantyRework(false);
	}, []);

	const handleCloseModal = useCallback(() => {
		resetDraftFields();
		onClose();
		useUiSurfaceStore.getState().closePrimaryModal("lab_order");
		useUiSurfaceStore.getState().closePrimaryModal("dental_lab");
		useUiSurfaceStore.getState().closePrimaryModal("lab");
	}, [onClose, resetDraftFields]);

	useEffect(() => {
		if (!isOpen || typeof window === "undefined") return;
		const hasSubModalOpen = Boolean(
			(isReadyInClinicOpen && readyInClinicOrder) || is3DViewerOpen || (isPassportModalOpen && targetOrder),
		);
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !hasSubModalOpen) handleCloseModal();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isOpen, isReadyInClinicOpen, readyInClinicOrder, is3DViewerOpen, isPassportModalOpen, targetOrder, handleCloseModal]);

	const handleCreateOrder = useCallback(async () => {
		if (!selectedMaterialId.trim()) {
			const msg = "Выберите материал реставрации";
			showTimedFeedback(msg, 3500);
			showToast(msg, "warning");
			if (typeof document !== "undefined") {
				const selectTrigger = document.getElementById("lab-material-select");
				if (selectTrigger instanceof HTMLElement) {
					selectTrigger.scrollIntoView({ block: "center", behavior: "smooth" });
					selectTrigger.focus({ preventScroll: true });
				}
			}
			return;
		}
		const teethToSave = selectedTeeth.length > 0 ? selectedTeeth : [];
		const isEditMode = Boolean(targetOrder?.id);
		const effectiveOrderNumber = isEditMode && targetOrder?.orderNumber ? String(targetOrder.orderNumber) : `ЗТЛ-${100 + orders.length + 1}`;
		const effectiveEntryId = isEditMode && targetOrder?.id ? String(targetOrder.id) : generateUuidV7();
		const effectiveCreatedAt = isEditMode && readOrderString(targetOrder, "createdAt")
			? String(readOrderString(targetOrder, "createdAt"))
			: new Date().toISOString();
		const effectiveStage: DentalLabStage = isEditMode ? (readOrderStage(targetOrder) ?? "scan_sent") : "scan_sent";

		const newEntry: DentalLabOrderEntry = {
			id: effectiveEntryId, orderNumber: effectiveOrderNumber, patientName: currentPatientName,
			doctorName: effectiveDoctorName, doctorId: effectiveDoctorId,
			patientPhone: activePatient?.phone,
			teeth: teethToSave, materialId: selectedMaterialId, shadeCode: selectedShade, stage: effectiveStage,
			labCostKopecks: totalLabCostKopecks, patientPriceKopecks: totalPatientPriceKopecks,
			laboratoryName: selectedLab, createdAt: effectiveCreatedAt, dueDate: effectiveDueDate,
			notes: notes.trim() || undefined, isUrgent, isWarranty: isWarrantyRework, isWarrantyRework,
		};

		try {
			const trimmedNotes = notes.trim();
			const combinedClinicalNotes = [isUrgent ? "[СРОЧНО]" : "", trimmedNotes].filter(Boolean).join(" ").trim();
			const commonPayload = {
				orderNumber: newEntry.orderNumber,
				...(effectiveDoctorId ? { doctorId: effectiveDoctorId } : {}),
				teethFdi: teethToSave.join(","), materialId: selectedMaterialId, shadeCode: selectedShade, dueDate: effectiveDueDate,
				labCostKopecks: totalLabCostKopecks, patientPriceKopecks: totalPatientPriceKopecks,
				isWarranty: isWarrantyRework, isWarrantyRework,
				...(combinedClinicalNotes ? { clinicalNotes: combinedClinicalNotes } : {}),
				status: isEditMode ? (readOrderString(targetOrder, "status") || "sent") : "sent",
			};
			const payload = isEditMode ? commonPayload : {
				...commonPayload,
				...(currentPatientId ? { patientId: currentPatientId } : {}),
				...(currentPatientName ? { patientName: currentPatientName } : {}),
				...(effectiveDoctorName ? { doctorName: effectiveDoctorName } : {}),
				...(selectedLab ? { laboratoryName: selectedLab } : {}),
			};
			const endpoint = isEditMode ? `${getLabApiBaseUrl()}/api/lab/orders/${effectiveEntryId}` : `${getLabApiBaseUrl()}/api/lab/orders`;
			const res = await fetch(endpoint, {
				method: isEditMode ? "PUT" : "POST",
				headers: { ...denteClinicalMutationHeaders(), "Content-Type": "application/json", "Idempotency-Key": generateUuidV7() },
				body: JSON.stringify(payload),
			});
			if (res.ok) {
				let rawResponse: unknown = null;
				try { rawResponse = await res.json(); } catch (parseErr) {
					clientLogger.warn("[DentalLabStudioModal] Не удалось разобрать JSON ответа сохранения наряда", parseErr, { module: "DentalLab" });
				}
				const unwrapped = unwrapApiEnvelope(rawResponse);
				const resPayload = isPlainRecord(unwrapped)
					? unwrapped
					: isPlainRecord(rawResponse)
						? rawResponse
						: null;
				const orderRecord = isPlainRecord(rawResponse) && isPlainRecord(rawResponse.order)
					? rawResponse.order
					: null;
				const realId =
					(resPayload ? readOptionalStringProp(resPayload, "id") : undefined) ??
					(orderRecord ? readOptionalStringProp(orderRecord, "id") : undefined) ??
					(isPlainRecord(rawResponse) ? readOptionalStringProp(rawResponse, "id") : undefined);
				const effectiveSavedId = String(realId || newEntry.id);
				const confirmedEntry: DentalLabOrderEntry = { ...newEntry, id: effectiveSavedId };
				setOrders((prev) =>
					isEditMode
						? prev.map((ord) => (ord.id === effectiveEntryId || ord.orderNumber === confirmedEntry.orderNumber ? confirmedEntry : ord))
						: [confirmedEntry, ...prev],
				);
				setSelectedOrderForPrint(confirmedEntry);
				if (selectedLab && selectedLab.trim() && typeof window !== "undefined" && typeof localStorage !== "undefined") {
					try {
						const labOrgId = dashboard?.clinicSettings?.profile?.organizationId;
						localStorage.setItem(resolveDefaultLabNameStorageKey(labOrgId), selectedLab.trim());
						if (!customLabs.includes(selectedLab.trim())) {
							const updated = [...customLabs, selectedLab.trim()];
							setCustomLabs(updated);
							localStorage.setItem(resolveCustomLabNamesStorageKey(labOrgId), JSON.stringify(updated));
						}
					} catch (storageErr) {
						clientLogger.warn("[DentalLabStudioModal] Could not save default lab to storage", storageErr, { module: "DentalLab" });
					}
				}
				onOrderCreated?.(confirmedEntry);
				onOrderSaved?.(confirmedEntry);
				onSaveOrder?.(confirmedEntry);
				if (typeof window !== "undefined") {
					const eventDetail = { ...(resPayload ?? {}), id: effectiveSavedId };
					emitClinicEvent(isEditMode ? "lab:order-status-changed" : "lab:order-created", eventDetail);
				}
				showTimedFeedback(`Заказ-наряд ${confirmedEntry.orderNumber} ${isEditMode ? "обновлён" : "создан"}`, 3500);
			} else {
				let parsedErrMsg: string | undefined;
				try {
					const rawErr: unknown = await res.json();
					const unwrappedErr = unwrapApiEnvelope(rawErr);
					parsedErrMsg =
						readOptionalStringProp(unwrappedErr, "message") ??
						readOptionalStringProp(unwrappedErr, "error") ??
						readOptionalStringProp(rawErr, "message") ??
						readOptionalStringProp(rawErr, "error");
				} catch (parseErr) {
					clientLogger.warn("[DentalLabStudioModal] Не удалось разобрать JSON ошибки сохранения наряда", { status: res.status, error: parseErr }, { module: "DentalLab" });
				}
				const errMsg = parsedErrMsg || `Не удалось ${isEditMode ? "обновить" : "создать"} наряд ${newEntry.orderNumber} — проверьте соединение и повторите попытку`;
				showTimedFeedback(errMsg, 3500);
				showToast(errMsg, "error");
			}
		} catch (err) {
			clientLogger.error("[DentalLabStudioModal] Failed to save lab order", err, { module: "DentalLab" });
			const errMsg = `Сетевая ошибка при отправке наряда ${newEntry.orderNumber}`;
			showTimedFeedback(errMsg, 3500);
			showToast(errMsg, "error");
		}
	}, [selectedTeeth, targetOrder, orders.length, currentPatientName, effectiveDoctorName, currentPatientId, effectiveDoctorId, selectedMaterialId,
		selectedShade, totalLabCostKopecks, totalPatientPriceKopecks, selectedLab, effectiveDueDate, notes, isUrgent, isWarrantyRework, activePatient, customLabs, onOrderCreated, onOrderSaved, onSaveOrder, showTimedFeedback]);

	const handleAdvanceStage = useCallback(async (orderId: string, explicitNextStage?: DentalLabStage) => {
		const previousOrders = orders;
		const foundOrder = orders.find((ord) => ord.id === orderId);
		if (!foundOrder) return;
		const curIdx = CANONICAL_LAB_STAGES.findIndex((s) => s.id === foundOrder.stage);
		const nextIdx = Math.min(CANONICAL_LAB_STAGES.length - 1, (curIdx >= 0 ? curIdx : 0) + 1);
		const nextStage = explicitNextStage ?? (CANONICAL_LAB_STAGES[nextIdx]?.id ?? "seated");
		const targetMeta = CANONICAL_LAB_STAGES.find((s) => s.id === nextStage);
		setOrders((prev) => prev.map((ord) => (ord.id === orderId ? { ...ord, stage: nextStage } : ord)));
		showTimedFeedback(`Статус обновлён: ${targetMeta?.labelRu ?? "Зафиксировано"}`, 2500);
		if (typeof window !== "undefined") emitClinicEvent("lab:order-status-changed", { orderId, stage: nextStage, status: STAGE_TO_DB_STATUS[nextStage] || "in_progress" });
		try {
			const res = await patchLabOrderStatusRequest(
				orderId,
				{ status: STAGE_TO_DB_STATUS[nextStage] || "in_progress", stage: nextStage },
				{ apiUrlPrefix: getLabApiBaseUrl() },
			);
			if (!res.ok) {
				clientLogger.warn(`[DentalLabStudioModal] Failed to advance lab order status on server: ${res.status}`, { orderId, status: res.status }, { module: "DentalLab" });
				setOrders(previousOrders);
				showToast("Не удалось обновить этап наряда на сервере", "error");
			}
		} catch (err) {
			clientLogger.error("[DentalLabStudioModal] Error advancing stage", err, { module: "DentalLab" });
			setOrders(previousOrders);
			showToast("Сетевая ошибка при смене этапа наряда", "error");
		}
	}, [orders, showTimedFeedback]);

	const handleMarkInClinic = useCallback(async (orderId: string) => {
		const previousOrders = orders;
		setOrders((prev) => prev.map((ord) => (ord.id === orderId ? { ...ord, stage: "in_clinic" } : ord)));
		showTimedFeedback("Работа отмечена: в клинике", 2500);
		if (typeof window !== "undefined") emitClinicEvent("lab:order-status-changed", { orderId, stage: "in_clinic", status: "received" });
		try {
			const res = await patchLabOrderStatusRequest(
				orderId,
				{ status: "received", stage: "in_clinic" },
				{ apiUrlPrefix: getLabApiBaseUrl() },
			);
			if (!res.ok) {
				clientLogger.warn(`[DentalLabStudioModal] Failed to mark lab order in clinic on server: ${res.status}`, { orderId, status: res.status }, { module: "DentalLab" });
				setOrders(previousOrders);
				showToast("Не удалось зафиксировать поступление работы в клинику", "error");
			}
		} catch (err) {
			clientLogger.error("[DentalLabStudioModal] Error marking in clinic", err, { module: "DentalLab" });
			setOrders(previousOrders);
			showToast("Сетевая ошибка при обновлении статуса наряда", "error");
		}
	}, [orders, showTimedFeedback]);

	const handleCallPatient = useCallback((order: DentalLabOrderEntry) => {
		setReadyInClinicOrder({
			id: order.id, orderNumber: String(order.orderNumber ?? ""), patientName: order.patientName, patientPhone: order.patientPhone,
			doctorName: order.doctorName, doctorId: order.doctorId, toothFdi: Array.isArray(order.teeth) ? order.teeth.join(", ") : "",
			material: getMaterialMeta(order.materialId).titleRu, colorVita: order.shadeCode, patientPriceKopecks: order.patientPriceKopecks, priceRub: kopecksToRubles(order.patientPriceKopecks),
			isWarrantyRework: Boolean(order.isWarrantyRework || order.isWarranty),
		});
		setIsReadyInClinicOpen(true);
		if (typeof window !== "undefined") useModalOrchestratorStore.getState().openStudio({ kind: "patient_card" });
		showTimedFeedback(`Открыто уведомление пациента: ${order.patientName}`, 2500);
	}, [showTimedFeedback]);

	const handleView3DScan = useCallback((order: DentalLabOrderEntry) => { setScanViewerOrder(order); setIs3DViewerOpen(true); }, []);
	const handleOpenNewOrder3DScan = useCallback(() => { setScanViewerOrder(null); setIs3DViewerOpen(true); }, []);
	const handlePrintOrder = useCallback((order: DentalLabOrderEntry) => { setSelectedOrderForPrint(order); setActiveMainTab("print_blank"); showTimedFeedback(`Печать заказ-наряда: ${order.orderNumber}`, 2500); }, [showTimedFeedback]);
	const handlePrintA5Blank = useCallback(() => { setActiveMainTab("print_blank"); showTimedFeedback("Формирование бланка наряда А5 для лаборатории", 2500); if (typeof window !== "undefined") window.print?.(); }, [showTimedFeedback]);
	const handleCourierBlank = useCallback(() => { setActiveMainTab("print_blank"); showTimedFeedback("Накладная курьеру для передачи в лабораторию", 2500); if (typeof window !== "undefined") window.print?.(); }, [showTimedFeedback]);

	const filteredOrders = useMemo(() => orders.filter((ord) => {
		const query = searchQuery.trim().toLowerCase();
		const matchesSearch = !query || ord.patientName.toLowerCase().includes(query) ||
			Boolean(ord.orderNumber && String(ord.orderNumber).toLowerCase().includes(query)) || ord.laboratoryName.toLowerCase().includes(query);
		if (!matchesSearch) return false;
		if (activeFilter === "in_work") return ord.stage === "scan_sent" || ord.stage === "in_production" || ord.stage === "fitting_ready";
		if (activeFilter === "in_clinic") return ord.stage === "in_clinic";
		if (activeFilter === "overdue") return isOrderOverdue(ord, clinicTimezone);
		return true;
	}), [orders, activeFilter, searchQuery, clinicTimezone]);

	const fallbackDraftOrder: DentalLabOrderEntry = useMemo(() => {
		const todayKey = todayDateKeyInTimeZone(clinicTimezone);
		return {
			id: "draft-print-order", orderNumber: "НЗ-ЧЕРНОВИК", patientName: currentPatientName,
			doctorName: effectiveDoctorName || "", laboratoryName: selectedLab || "",
			teeth: selectedTeeth, materialId: selectedMaterialId, shadeCode: selectedShade,
			createdAt: todayKey, dueDate: shiftCalendarDay(todayKey, 5), stage: "scan_sent",
			labCostKopecks: totalLabCostKopecks, patientPriceKopecks: totalPatientPriceKopecks,
			notes: notes || "Анатомическая окклюзия, плотный апроксимальный контакт.", isUrgent,
		};
	}, [clinicTimezone, currentPatientName, effectiveDoctorName, selectedLab, selectedTeeth, selectedMaterialId, selectedShade, totalLabCostKopecks, totalPatientPriceKopecks, notes, isUrgent]);

	const currentPrintOrder: DentalLabOrderEntry = selectedOrderForPrint || orders[0] || (isDemoShowcaseMode() && SEED_LAB_ORDERS[0] ? SEED_LAB_ORDERS[0] : fallbackDraftOrder);
	const printMaterial = currentPrintOrder.materialId ? getMaterialMeta(currentPrintOrder.materialId) : null;

	return {
		hasDentalLab, targetOrder, clinicTimezone, currentPatientName, effectiveDoctorName, currentToothNumber,
		patientInput, setPatientInput, availablePatients, allLaboratories, customLabs, setCustomLabs,
		activeMainTab, setActiveMainTab, activeFilter, setActiveFilter, searchQuery, setSearchQuery,
		feedbackToast, setFeedbackToast, selectedTeeth, setSelectedTeeth, toggleTooth,
		selectedMaterialId, setSelectedMaterialId, selectedMaterial, selectedShade, setSelectedShade,
		selectedLab, setSelectedLab, effectiveDueDate, setCustomDueDate, isUrgent, setIsUrgent,
		isWarrantyRework, setIsWarrantyRework, notes, setNotes, teethCount, totalLabCostKopecks,
		totalPatientPriceKopecks, netClinicRevenueKopecks, isInstalled, isPassportModalOpen, setIsPassportModalOpen,
		livePassport, setLivePassport, handleOpenPassport, readyInClinicOrder, isReadyInClinicOpen, setIsReadyInClinicOpen,
		is3DViewerOpen, setIs3DViewerOpen, scanViewerOrder, filteredOrders, currentPrintOrder, printMaterial,
		handleCloseModal, handleCreateOrder, handleAdvanceStage, handleMarkInClinic, handleCallPatient,
		handleView3DScan, handleOpenNewOrder3DScan, handlePrintOrder, handlePrintA5Blank, handleCourierBlank,
	};
}
