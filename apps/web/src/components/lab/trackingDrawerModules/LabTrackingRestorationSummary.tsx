import React, { useMemo } from "react";
import { formatKopecksToRub } from "@dental/shared";
import { money } from "../../../AppHelpers";
import { WheelerToothArch } from "../../odontogram/WheelerToothArch";
import type { ToothData, ToothState } from "../../odontogram/ToothChart";
import type { RestorativeMaterialKey } from "../../odontogram/anatomicalGeometriesTypes";
import { DentalLabFinancialGate } from "../DentalLabFinancialGate";
import type { FinancialGateCheckResult, DoctorClinicalOverride } from "../dentalLabFinancialGateEngine";
import { formatLabOrderTeethOrJaw, type DentalLabOrderData } from "../labMath";

function parseLabOrderTeethNumbers(order: DentalLabOrderData): number[] {
	const result = new Set<number>();
	const pushValid = (n: number) => {
		if (Number.isInteger(n) && n >= 11 && n <= 85) {
			result.add(n);
		}
	};
	if (Array.isArray(order.selectedTeeth)) {
		for (const n of order.selectedTeeth) pushValid(n);
	}
	if (Array.isArray(order.teeth)) {
		for (const n of order.teeth) pushValid(n);
	}
	const rawStr = (order.toothFdi || "").trim();
	if (rawStr) {
		const rangeRegex = /(\d{2})\s*[-–—]\s*(\d{2})/g;
		let match: RegExpExecArray | null = null;
		while ((match = rangeRegex.exec(rawStr)) !== null) {
			const start = Number.parseInt(match[1] ?? "", 10);
			const end = Number.parseInt(match[2] ?? "", 10);
			if (Number.isInteger(start) && Number.isInteger(end) && start <= end && end - start <= 16) {
				for (let t = start; t <= end; t += 1) pushValid(t);
			}
		}
		const singleMatches = rawStr.match(/\b\d{2}\b/g);
		if (singleMatches) {
			for (const token of singleMatches) {
				pushValid(Number.parseInt(token, 10));
			}
		}
	}
	return [...result].sort((a, b) => a - b);
}

function resolveLabPreviewVisual(order: DentalLabOrderData): {
	state: ToothState;
	material: RestorativeMaterialKey;
} {
	const typeRaw = (order.constructionType || order.workType || "").toLowerCase();
	const matRaw = (order.material || order.materialName || "").toLowerCase();
	const material: RestorativeMaterialKey = matRaw.includes("золот") || matRaw.includes("gold")
		? "gold"
		: matRaw.includes("e-max") || matRaw.includes("emax") || matRaw.includes("керам")
			? "ceramic_emax"
			: matRaw.includes("метал") || matRaw.includes("кобальт") || matRaw.includes("pfm")
				? "pfm_crown"
				: "zirconia";

	if (typeRaw.includes("мост") || typeRaw.includes("bridge")) {
		return { state: "Bridge", material };
	}
	if (typeRaw.includes("имплант") || typeRaw.includes("implant")) {
		return { state: "Implant", material: "titanium" };
	}
	if (typeRaw.includes("винир") || typeRaw.includes("veneer")) {
		return { state: "Veneer", material };
	}
	if (typeRaw.includes("вклад") || typeRaw.includes("inlay") || typeRaw.includes("onlay")) {
		return { state: "Inlay", material };
	}
	return { state: "Crown", material };
}

export interface LabTrackingRestorationSummaryProps {
	order: DentalLabOrderData;
	financialSplit: {
		totalKopecks: number;
		clinicAmountRub: number;
		doctorAmountRub: number;
	};
	financialGateResult: FinancialGateCheckResult;
	gateOverride: DoctorClinicalOverride | null;
	onConfirmOverride: (override: DoctorClinicalOverride) => void;
	onOpenInstallmentModal: () => void;
}

export function LabTrackingRestorationSummary({
	order,
	financialSplit,
	financialGateResult,
	gateOverride,
	onConfirmOverride,
	onOpenInstallmentModal,
}: LabTrackingRestorationSummaryProps): React.JSX.Element {
	const orderTeeth = useMemo(() => parseLabOrderTeethNumbers(order), [order]);
	const previewTeethData = useMemo<readonly ToothData[]>(() => {
		if (orderTeeth.length === 0) return [];
		const visual = resolveLabPreviewVisual(order);
		return orderTeeth.map((toothNumber, index) => ({
			toothNumber,
			state: visual.state,
			material: visual.material,
			...(visual.state === "Bridge" && orderTeeth.length >= 3
				? {
						bridgeRole:
							index === 0 || index === orderTeeth.length - 1
								? ("pillar" as const)
								: ("pontic" as const),
					}
				: {}),
		}));
	}, [order, orderTeeth]);

	return (
		<div className="space-y-4">
			{/* Quick Restoration Summary Card */}
			<div className="p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3">
				<div className="flex items-center justify-between">
					<span className="text-xs font-semibold text-[var(--muted)]">
						Параметры реставрации
					</span>
					<span className="text-xs px-2.5 py-1 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/25 font-bold">
						{formatLabOrderTeethOrJaw(order)}
					</span>
				</div>
				<div className="grid grid-cols-2 gap-3 text-xs">
					<div>
						<span className="text-[var(--muted)] block">Конструкция:</span>
						<strong className="text-sm text-[var(--ink)]">{order.constructionType || "Одиночная коронка"}</strong>
					</div>
					<div>
						<span className="text-[var(--muted)] block">Материал:</span>
						<strong className="text-sm text-[var(--ink)]">{order.material || "Диоксид циркония"}</strong>
					</div>
					<div>
						<span className="text-[var(--muted)] block">Цвет VITA:</span>
						<strong className="text-sm text-[var(--ink)]">{order.colorVita || "Не указан"}{order.shadeStump ? ` (Культя ${order.shadeStump})` : ""}</strong>
					</div>
					<div>
						<span className="text-[var(--muted)] block">Стоимость ЗТЛ:</span>
						<strong className="dente-money text-sm font-bold text-[var(--primary)] font-sans tabular-nums">{formatKopecksToRub(financialSplit.totalKopecks)}</strong>
					</div>
				</div>
				{orderTeeth.length > 0 && (
					<div
						className="pt-2 border-t border-[var(--line)]"
						data-testid="lab-tracking-odontogram-preview"
					>
						<div className="text-xs font-medium text-[var(--ink-muted)] mb-1">
							Схема конструкции на зубной формуле
						</div>
						<WheelerToothArch
							teethData={previewTeethData}
							selectedTeeth={orderTeeth}
							mode="compact_preview"
							renderMode="raster3d"
							zoom={0.46}
							showHistoryChronicleOnSelect={false}
							hideRenderModeSwitcher={true}
							hidePerspectiveSwitcher={true}
						/>
					</div>
				)}
			</div>

			{/* Doctor Clinical Autonomy / Financial Gate Banner */}
			{!financialGateResult.isGatePassed && !gateOverride && (
				<DentalLabFinancialGate
					gateResult={financialGateResult}
					patientName={order.patientName || ""}
					stageTitle={`Наряд ЗТЛ (${order.constructionType || "Протезирование"})`}
					doctorName={order.doctorName || ""}
					variant="banner"
					onConfirmOverride={onConfirmOverride}
					onOpenInstallmentModal={onOpenInstallmentModal}
				/>
			)}

			{/* Financial Breakdown */}
			<div className="p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3">
				<span className="text-xs font-semibold text-[var(--muted)] block">
					Детальный расчёт стоимости
				</span>
				<div className="grid grid-cols-3 gap-3">
					<div className="p-3 bg-[var(--paper)] rounded-xl border border-[var(--line)]">
						<span className="text-[11px] text-[var(--muted)] block">Стоимость ЗТЛ:</span>
						<span className="dente-money text-base font-extrabold text-[var(--ink)] font-sans tabular-nums">
							{formatKopecksToRub(financialSplit.totalKopecks)}
						</span>
					</div>
					<div className="p-3 bg-[var(--primary-soft)] rounded-xl border border-[var(--primary)]/25">
						<span className="text-[11px] text-[var(--primary)] block">Клиника ({order.clinicSharePct ?? 50}%):</span>
						<span className="dente-money text-base font-extrabold text-[var(--ink)] font-sans tabular-nums">
							{money(financialSplit.clinicAmountRub)}
						</span>
					</div>
					<div className="p-3 bg-[var(--warn-bg,rgba(245,158,11,0.1))] rounded-xl border border-[var(--warn-fg,rgba(245,158,11,0.3))]">
						<span className="text-[11px] text-[var(--warn-fg,#d97706)] block">Врач ({order.doctorSharePct ?? 50}%):</span>
						<span className="dente-money text-base font-extrabold text-[var(--ink)] font-sans tabular-nums">
							{money(financialSplit.doctorAmountRub)}
						</span>
					</div>
				</div>
			</div>
		</div>
	);
}
