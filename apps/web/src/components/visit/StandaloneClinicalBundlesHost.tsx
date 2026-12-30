import React, { useMemo, useState } from "react";
import { AlertTriangle, Package, RefreshCw, X } from "lucide-react";
import { kopecksToRubles, type Cashier54FzBundleExport } from "@dental/shared";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { emitClinicEvent, navigateToStudio } from "../../lib/clinicEventBus";
import { extractCatalogItems, useCatalogQuery } from "../../lib/query/index";
import { usePatientStore } from "../../store/patientStore";
import { useVisitStore } from "../../store/visitStore";
import { DenteButton } from "../ui";
import { ChairsideDiagnosisPackageCard } from "./ChairsideDiagnosisPackageCard";
import { ChairsideToothSelector } from "./ChairsideToothSelector";
import type {
	DiagnosisPackageCatalogItem,
	DiagnosisPackageInvoicePayload,
} from "./useDiagnosisPackage";

export interface StandaloneClinicalBundlesHostProps {
	readonly onClose: () => void;
}

function buildServiceDedupKey(
	code: string | undefined,
	tooth: string | number | undefined,
	title: string | undefined,
): string {
	return `${(code ?? "").trim().toUpperCase()}::${tooth !== undefined && tooth !== null ? String(tooth).trim() : ""}::${(title ?? "").trim().toLowerCase()}`;
}

export function applyDiagnosisBundleToVisit(
	formattedLines: readonly string[],
	invoicePayload: DiagnosisPackageInvoicePayload,
): { readonly addedServicesCount: number; readonly addedLinesCount: number } {
	const store = useVisitStore.getState();

	let addedLinesCount = 0;
	if (formattedLines.length > 0) {
		store.setVisitNoteForm((prev) => {
			const existingLines = (prev.treatmentPlan ?? "")
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean);
			const existingSet = new Set(existingLines);
			const freshLines = formattedLines
				.map((line) => line.trim())
				.filter((line) => line.length > 0 && !existingSet.has(line));
			addedLinesCount = freshLines.length;
			if (freshLines.length === 0) return prev;
			const base = (prev.treatmentPlan ?? "").replace(/\s+$/, "");
			return {
				...prev,
				treatmentPlan: base ? `${base}\n${freshLines.join("\n")}` : freshLines.join("\n"),
			};
		});
	}

	const existingKeys = new Set(
		store.completedServices.map((item) =>
			buildServiceDedupKey(
				item.code804n ?? item.serviceCode ?? item.code,
				item.toothCode ?? item.toothNumber,
				item.title ?? item.name,
			),
		),
	);
	const freshServices = invoicePayload.services.filter((svc) => {
		const key = buildServiceDedupKey(svc.code804n || svc.code, svc.toothCode ?? svc.toothNumber, svc.title);
		if (existingKeys.has(key)) return false;
		existingKeys.add(key);
		return true;
	});

	for (const svc of freshServices) {
		const requiresManual = svc.requiresManualPricing === true;
		store.addCompletedService({
			serviceId: svc.id,
			code: svc.code,
			serviceCode: svc.code,
			code804n: svc.code804n,
			name: svc.title,
			title: svc.title,
			...(requiresManual
				? { requiresManualPricing: true }
				: {
						price: svc.priceRub,
						priceRub: svc.priceRub,
						priceKopecks: svc.priceKopecks,
						amountKopecks: svc.priceKopecks * svc.quantity,
					}),
			quantity: svc.quantity,
			...(svc.toothCode !== undefined ? { toothCode: svc.toothCode } : {}),
			...(svc.toothNumber !== undefined ? { toothNumber: svc.toothNumber } : {}),
		});
	}

	if (freshServices.length > 0) {
		emitClinicEvent("billing:add-services-to-invoice", {
			...invoicePayload,
			services: freshServices,
		});
	}

	return { addedServicesCount: freshServices.length, addedLinesCount };
}

export function exportDiagnosisBundleToCashier(
	exportData: Cashier54FzBundleExport,
	fallbackPatientId?: string | null,
): { readonly addedServicesCount: number } {
	const store = useVisitStore.getState();
	const resolvedPatientId = exportData.patientId ?? fallbackPatientId ?? undefined;

	const existingKeys = new Set(
		store.completedServices.map((item) =>
			buildServiceDedupKey(
				item.code804n ?? item.serviceCode ?? item.code,
				item.toothCode ?? item.toothNumber,
				item.title ?? item.name,
			),
		),
	);

	const freshItems = exportData.receiptItems.filter((item) => {
		const key = buildServiceDedupKey(item.code804n || item.serviceCode, item.toothCode ?? item.toothNumber, item.name);
		if (existingKeys.has(key)) return false;
		existingKeys.add(key);
		return true;
	});

	const billingServices = freshItems.map((item, idx) => {
		const priceRub = kopecksToRubles(item.priceKopecks);
		const code = item.code804n || item.serviceCode || "";
		const requiresManual = item.requiresManualPricing === true;
		return {
			id: `srv_${resolvedPatientId || "pat"}_${exportData.bundleId}_${code || idx}_${idx}`,
			code,
			code804n: code,
			title: item.name,
			...(requiresManual
				? { requiresManualPricing: true }
				: {
						price: priceRub,
						priceRub,
						unitPriceRub: priceRub,
						priceKopecks: item.priceKopecks,
					}),
			quantity: item.quantity,
			...(item.toothCode !== undefined ? { toothCode: item.toothCode } : {}),
			...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
		};
	});

	for (const svc of billingServices) {
		const requiresManual = svc.requiresManualPricing === true;
		store.addCompletedService({
			serviceId: svc.id,
			code: svc.code,
			serviceCode: svc.code,
			code804n: svc.code804n,
			name: svc.title,
			title: svc.title,
			...(requiresManual
				? { requiresManualPricing: true }
				: {
						price: svc.priceRub,
						priceRub: svc.priceRub,
						priceKopecks: svc.priceKopecks,
						amountKopecks: (svc.priceKopecks ?? 0) * svc.quantity,
					}),
			quantity: svc.quantity,
			...(svc.toothCode !== undefined ? { toothCode: svc.toothCode } : {}),
			...(svc.toothNumber !== undefined ? { toothNumber: svc.toothNumber } : {}),
		});
	}

	if (billingServices.length > 0) {
		emitClinicEvent("billing:add-services-to-invoice", {
			bundleId: exportData.bundleId,
			diagnosisIcd10: exportData.diagnosisIcd10,
			...(exportData.toothNumber !== undefined ? { toothNumber: exportData.toothNumber } : {}),
			...(exportData.toothCode !== undefined ? { toothCode: exportData.toothCode } : {}),
			...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
			...(exportData.visitId ? { visitId: exportData.visitId } : {}),
			source: "chairside_diagnosis_package",
			services: billingServices,
		});
	}

	navigateToStudio({
		kind: "cashbox",
		mode: "checkout",
		...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
		amountKopecks: exportData.totalKopecks,
	});

	return { addedServicesCount: billingServices.length };
}

export const StandaloneClinicalBundlesHost: React.FC<StandaloneClinicalBundlesHostProps> = ({ onClose }) => {
	const selectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const patientCoreDraft = usePatientStore((s) => s.patientCoreDraft);
	const appLogic = useOptionalAppLogicContext() as {
		dashboard?: {
			serviceCatalog?: readonly DiagnosisPackageCatalogItem[] | undefined;
			activeVisit?: { id?: string | null | undefined } | null | undefined;
		} | null | undefined;
		activeVisitId?: string | null | undefined;
	} | null;

	const patientId = selectedPatientId || null;
	const visitId = appLogic?.activeVisitId ?? appLogic?.dashboard?.activeVisit?.id ?? null;
	const patientName = patientCoreDraft?.fullName?.trim() || "Пациент не выбран";
	const [activeTooth, setActiveTooth] = useState<string | null>(null);
	const [isToothGridOpen, setIsToothGridOpen] = useState(false);

	const bundlesCatalogQuery = useCatalogQuery("clinical-bundles", {
		enabled: typeof window !== "undefined",
	});
	const loadedCatalogBundlesCount = useMemo(
		() => extractCatalogItems(bundlesCatalogQuery.data).length,
		[bundlesCatalogQuery.data],
	);
	const serviceCatalog = useMemo<readonly DiagnosisPackageCatalogItem[]>(
		() =>
			Array.isArray(appLogic?.dashboard?.serviceCatalog)
				? appLogic.dashboard.serviceCatalog
				: [],
		[appLogic?.dashboard?.serviceCatalog],
	);

	return (
		<div className="flex flex-col min-h-full bg-[var(--paper)] text-[var(--ink)]">
			<div className="h-14 px-6 border-b border-[var(--line)] flex items-center justify-between shrink-0 bg-[var(--paper)]">
				<h2 className="text-base font-semibold m-0">
					Готовые пакеты клинических услуг
				</h2>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onClose}
					aria-label="Закрыть пакеты клинических услуг"
					leftIcon={<X className="w-4 h-4 shrink-0" />}
				>
					<span>Закрыть</span>
				</DenteButton>
			</div>

			<div className="w-full max-w-5xl mx-auto p-3 sm:p-6 space-y-4" data-testid="clinical-bundles-workspace">
				<div className="p-3 sm:p-4 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-3 shadow-2xs">
					<div className="flex items-center gap-3">
						<div className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
							<Package size={20} />
						</div>
						<div>
							<div className="flex items-center gap-2 flex-wrap">
								<span className="font-bold text-sm sm:text-base text-[var(--ink)]">
									{patientName}
								</span>
								<span className="text-xs px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] font-bold">
									{activeTooth ? `Зуб #${activeTooth}` : "Зуб не выбран"}
								</span>
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								Клинический пакет по диагнозу МКБ-10
								{loadedCatalogBundlesCount > 0 ? ` · ${loadedCatalogBundlesCount} наборов` : ""}
							</div>
						</div>
					</div>
				</div>

				{bundlesCatalogQuery.isError && (
					<div
						className="p-3 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-xs text-[var(--ink)] flex flex-wrap items-center justify-between gap-2"
						role="alert"
						data-testid="clinical-bundles-catalog-error"
					>
						<div className="flex items-center gap-2 min-w-0">
							<AlertTriangle className="w-4 h-4 text-[var(--danger)] shrink-0" />
							<span>Не удалось обновить каталог пакетов с сервера — показаны базовые наборы.</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void bundlesCatalogQuery.refetch()}
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Повторить</span>
						</DenteButton>
					</div>
				)}

				<ChairsideToothSelector
					selectedTooth={activeTooth}
					onSelectTooth={setActiveTooth}
					isToothGridOpen={isToothGridOpen}
					onToggleToothGrid={() => setIsToothGridOpen((prev) => !prev)}
				/>

				<ChairsideDiagnosisPackageCard
					selectedTooth={activeTooth}
					patientId={patientId}
					visitId={visitId}
					catalog={serviceCatalog}
					onApplyPackageToPlan={(lines, invoicePayload) => {
						applyDiagnosisBundleToVisit(lines, invoicePayload);
					}}
					onExportDirectToCashier={(payload) => {
						exportDiagnosisBundleToCashier(payload, patientId);
					}}
				/>
			</div>
		</div>
	);
};
