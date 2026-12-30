import { useCallback, useRef } from "react";
import { formatShortEntityCode, generateUuidV7, toExactKopecks } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	applyOrthopedicProtocolToVisit,
	type OrthopedicProtocolPreset, type FormatOrthopedicProtocolOptions,
} from "../orthopedicProtocols";
import type { StandardZtlPreset } from "../orthopedicCatalogData";
import { STANDARD_ZTL_ORDER_PRESETS } from "../orthopedicCatalogData";
import type { CanonicalManufacturing5StageItem } from "../../lab/labMath";
import { calculateDueDateStr, type OrthopedicsChairsidePanelProps } from "./orthopedicsChairsideTypes";
import type { OrthopedicsChairsideState } from "./useOrthopedicsChairsideState";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { PARTNER_LABS, getPartnerLaboratories } from "../../lab/dentalLabCatalogData";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { denteQueryClient } from "../../../lib/queryClient";
import { resolveActiveOfflineOrgScope, UNSCOPED_OFFLINE_ORG_SCOPE } from "../../../lib/orgScope";
import { apiQuickWriteoffVisitBundle } from "../../inventory/quickWriteoff/quickWriteoffApiClient";

function resolveBrowserOrigin(): string {
	if (typeof window === "undefined") return "";
	const origin = window.location?.origin;
	return origin && origin !== "null" ? origin : "";
}

export function resolveOrthopedicsOrganizationId(overrideOrgId?: string | undefined): string | null {
	const scoped = resolveActiveOfflineOrgScope(overrideOrgId);
	return scoped !== UNSCOPED_OFFLINE_ORG_SCOPE ? scoped : null;
}

export interface DispatchOrthopedicsWriteoffParams {
	readonly protocol: OrthopedicProtocolPreset;
	readonly organizationId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly teethParts?: readonly string[] | undefined;
	readonly baseUrl?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}

/**
 * Списывает ортопедический комплект материалов в фоне через SSOT quickWriteoffApiClient
 * (бэкенд writeOffBatchDeduction всегда ведёт «списание в минус» без блокировки врача)
 * и отправляет `inventory:reload` + инвалидацию React Query строго после ответа 2xx.
 */
export function dispatchOrthopedicsWriteoffInBackground(
	params: DispatchOrthopedicsWriteoffParams,
): Promise<boolean> | null {
	const bundleType = params.protocol.warehouseBundleType;
	if (!bundleType) return null;

	const orgId = resolveOrthopedicsOrganizationId(params.organizationId);
	if (!orgId) {
		clientLogger.warn("Skipped orthopedics warehouse deduction: organizationId is missing", undefined, { module: "useOrthopedicsChairsideActions" });
		return null;
	}

	const baseUrl = params.baseUrl ?? resolveBrowserOrigin();
	if (!baseUrl || baseUrl === "null") {
		clientLogger.warn("Skipped orthopedics warehouse deduction: origin baseUrl is missing", undefined, { module: "useOrthopedicsChairsideActions" });
		return null;
	}

	const teethSuffix = params.teethParts && params.teethParts.length > 0
		? ` (зуб(ы): ${params.teethParts.join(", ")})`
		: "";
	const idempotencyKey = params.idempotencyKey ?? generateUuidV7();

	return apiQuickWriteoffVisitBundle(
		{
			organizationId: orgId,
			getHeaders: (extra) => denteClinicalMutationHeaders(extra),
		},
		bundleType,
		{
			...(params.visitId !== undefined ? { visitId: params.visitId } : {}),
			notes: `Ортопедия: ${params.protocol.shortLabel}${teethSuffix}`,
			idempotencyKey,
			baseUrl,
		},
	)
		.then(async (res) => {
			if (!res.ok) {
				clientLogger.warn("Orthopedics warehouse writeoff failed", { status: res.status, bundleType }, { module: "useOrthopedicsChairsideActions" });
				showToast(
					`Склад: не удалось списать материалы ортопедии (${res.status}) — приём продолжается, проверьте остатки и повторите на складе`,
					"error",
					4000,
				);
				return false;
			}
			let isOverdraft = false;
			let deductedCount: number | null = null;
			try {
				const rawJson: unknown = await res.json();
				const unwrapped = unwrapApiEnvelope(rawJson);
				const record = isPlainRecord(unwrapped) ? unwrapped : null;
				if (record) {
					isOverdraft = record.isOverdraft === true;
					deductedCount = Array.isArray(record.deductedItems) ? record.deductedItems.length : null;
				}
			} catch (parseErr) {
				clientLogger.warn("Orthopedics writeoff response JSON parse failed", parseErr, { module: "useOrthopedicsChairsideActions" });
			}
			emitClinicEvent("inventory:reload", {
				source: "orthopedics-protocol-writeoff",
				bundleType,
				protocolId: params.protocol.id,
			});
			void denteQueryClient.invalidateQueries({ queryKey: ["inventory"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["warehouse"] });
			if (isOverdraft) {
				const countSuffix = deductedCount !== null ? ` (${deductedCount} поз.)` : "";
				showToast(
					`Склад: комплект ортопедии${countSuffix} списан в минус — приём можно продолжать, оформите приход накладной`,
					"warning",
					3500,
				);
			}
			return true;
		})
		.catch((err: unknown) => {
			clientLogger.error("Network error during orthopedics warehouse writeoff", err, { module: "useOrthopedicsChairsideActions" });
			showToast(
				"Склад: нет связи с сервером — материалы ортопедии не списались. Приём продолжается, повторите списание позже",
				"error",
				4000,
			);
			return false;
		});
}

export function useOrthopedicsChairsideActions(
	state: OrthopedicsChairsideState,
	props: OrthopedicsChairsidePanelProps,
) {
	const inFlightRef = useRef(false);

	const handleSelectZtlPreset = useCallback((preset: StandardZtlPreset) => {
		state.setActiveZtlPresetId(preset.id);
		state.setSelectedMaterial(preset.material);
		if (preset.fixationType) state.setFixationType(preset.fixationType);
		if (preset.hasAntagonists !== undefined) state.setHasAntagonists(preset.hasAntagonists);
		state.setDueDate(calculateDueDateStr(preset.turnaroundBusinessDays ?? 5));
		showToast(`Выбран стандарт ЗТЛ: ${preset.name} (${preset.badge})`, "info", 2000);
	}, [state]);

	const handleSelectStage = useCallback(async (stage: CanonicalManufacturing5StageItem) => {
		state.setSelectedStageId(stage.id);
		showToast(`Этап ЗТЛ: ${stage.shortLabelRu} (${stage.descRu})`, "info", 2000);
		if (state.activeOrderId) {
			try {
				const res = await fetch(`/api/lab/orders/${state.activeOrderId}`, {
					method: "PATCH",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": crypto.randomUUID(),
					}),
					body: JSON.stringify({ stage: stage.id }),
				});
				if (!res.ok) {
					clientLogger.warn("Failed to update lab order stage on server", { status: res.status }, { module: "useOrthopedicsChairsideActions" });
					showToast(`Не удалось обновить этап на сервере (${res.status})`, "error", 3000);
				}
			} catch (err) {
				clientLogger.warn("Network error updating lab order stage", err, { module: "useOrthopedicsChairsideActions" });
				showToast("Сетевая ошибка при обновлении этапа ЗТЛ", "error", 3000);
			}
		}
	}, [state]);

	const handleImmediateSendToLab = useCallback(async () => {
		if (inFlightRef.current) return;
		inFlightRef.current = true;
		const teethParts = state.activeTeethInput.split(/[\s,;-]+/).map((p: string) => p.trim()).filter(Boolean);
		const preset = STANDARD_ZTL_ORDER_PRESETS.find((p) => p.id === state.activeZtlPresetId) ?? STANDARD_ZTL_ORDER_PRESETS[0];
		if (!preset) {
			inFlightRef.current = false;
			return;
		}
		state.setIsLabOrderSending(true);
		const partnerLabs = getPartnerLaboratories();
		const defaultLabName =
			partnerLabs.find((l) => l.isDefault)?.name ??
			partnerLabs[0]?.name ??
			PARTNER_LABS.find((l) => l.isDefault)?.name ??
			PARTNER_LABS[0]?.name ??
			"";
		const laboratoryName = props.initialLabOrder?.laboratoryName?.trim()
			|| (typeof window !== "undefined" && window.localStorage?.getItem("dente_default_lab_name")?.trim())
			|| defaultLabName;
		const validPatientId =
			props.patientId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(props.patientId)
				? props.patientId
				: undefined;
		const labOrderPayload = {
			orderNumber: props.initialLabOrder?.orderNumber || undefined,
			teethFdi: teethParts.length > 0 ? teethParts.join(", ") : undefined,
			jawScope: state.jawScope !== "none" ? state.jawScope : "upper",
			construction: preset.constructionType,
			constructionType: preset.constructionType,
			material: state.selectedMaterial,
			colorVita: state.selectedShade,
			stumpShade: state.selectedStumpShade,
			preparationMargin: state.preparationMargin,
			fixationType: state.fixationType,
			hasAntagonists: state.hasAntagonists,
			articulatorType: state.articulatorType,
			hasFacebow: state.hasFacebow,
			attachedImageUrl: state.activeXrayUrl ?? undefined,
			attachedXrayUrl: state.activeXrayUrl ?? undefined,
			laboratoryName,
			dueDate: state.dueDate,
			patientId: validPatientId,
			patientName: props.patientName || undefined,
			priceKopecks: state.isWarrantyRework ? 0 : toExactKopecks(state.grossPriceKopecks),
			patientPriceKopecks: state.isWarrantyRework ? 0 : toExactKopecks(state.grossPriceKopecks),
			amountKopecks: state.isWarrantyRework ? 0 : toExactKopecks(state.grossPriceKopecks),
			labCostKopecks: state.isWarrantyRework && state.warrantyLiabilityType === "lab_defect" ? 0 : toExactKopecks(state.ztlCostKopecks),
			isWarrantyRework: state.isWarrantyRework,
			isWarranty: state.isWarrantyRework,
			warrantyLiabilityType: state.isWarrantyRework ? state.warrantyLiabilityType : undefined,
		};
		if (typeof window !== "undefined") {
			emitClinicEvent("lab:order-created", labOrderPayload);
		}
		try {
			const res = await fetch("/api/lab/orders", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": crypto.randomUUID(),
				}),
				body: JSON.stringify(labOrderPayload),
			});
			if (res.ok) {
				let rawJson: unknown = null;
				try {
					rawJson = await res.json();
				} catch (parseErr) {
					clientLogger.warn("Lab order response JSON parse failed", {
						error: String(parseErr),
					}, { module: "useOrthopedicsChairsideActions" });
				}
				const unwrapped = unwrapApiEnvelope(rawJson);
				const payload = isPlainRecord(unwrapped) ? unwrapped : null;
				const serverOrderId = typeof payload?.id === "string" ? payload.id : undefined;
				const shortServerOrderCode = formatShortEntityCode(serverOrderId, 6);
				const serverOrderNumber =
					(typeof payload?.orderNumber === "string" && payload.orderNumber ? payload.orderNumber : undefined)
					|| (shortServerOrderCode ? `ЗТЛ-${shortServerOrderCode}` : "ЗТЛ");
				if (serverOrderId) state.setActiveOrderId(serverOrderId);
				state.setLabOrderSentNumber(serverOrderNumber);
				showToast(`Наряд ${serverOrderNumber} отправлен в ЗТЛ`, "success", 3000);
			} else {
				showToast(`Ошибка отправки наряда на сервере (${res.status})`, "error", 4000);
			}
		} catch (err) {
			clientLogger.error("Failed to send lab order", err, { module: "useOrthopedicsChairsideActions" });
			showToast("Сетевая ошибка при отправке наряда ЗТЛ", "error", 4000);
		} finally {
			inFlightRef.current = false;
			state.setIsLabOrderSending(false);
		}
	}, [state, props]);

	const handleApplyProtocol = useCallback((protocol: OrthopedicProtocolPreset) => {
		const teethParts = state.activeTeethInput.split(/[\s,;-]+/).map((p: string) => p.trim()).filter(Boolean);
		const options: FormatOrthopedicProtocolOptions = {
			teethFdi: teethParts.length > 0 ? teethParts : undefined,
			toothFdi: teethParts.length === 1 ? teethParts[0] : undefined,
			jawScope: state.jawScope !== "none" ? state.jawScope : undefined,
			material: state.selectedMaterial,
			colorVita: state.selectedShade,
			labOrderId: props.initialLabOrder?.id ?? state.activeOrderId ?? undefined,
		};
		const result = applyOrthopedicProtocolToVisit({ protocol, options, copyToClipboard: true, showNotification: true });
		if (result.services && props.onAddToInvoice) props.onAddToInvoice(result.services);
		void dispatchOrthopedicsWriteoffInBackground({
			protocol,
			organizationId: props.organizationId,
			visitId: props.visitId,
			teethParts,
		});
		state.setAppliedProtocolId(protocol.id);
	}, [state, props]);

	return { handleSelectZtlPreset, handleSelectStage, handleImmediateSendToLab, handleApplyProtocol };
}
