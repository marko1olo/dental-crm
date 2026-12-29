/**
 * DENTE Dental CRM — Chairside Endodontic QuickBar SSOT
 * apps/web/src/components/endo/ChairsideEndoQuickBar.tsx
 *
 * Монолитная компактная экспресс-полоса эндодонтии у кресла врача (Мандаты 8e, 8n, 8am).
 * Ровно 1 Primary CTA кнопка #0d9488, анатомические нормы по умолчанию, списание материалов в бэке.
 */

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { ChevronDown, ExternalLink, Plus, SlidersHorizontal, Check } from "lucide-react";
import { ALL_FDI_TEETH, generateUuidV7, isValidFdiToothNumber, kopecksToRubles, rublesToKopecks, type EndoCanalData } from "@dental/shared";
import { getToothAnatomicalNameRu } from "../../lib/clinicalProtocols";
import { showToast } from "../GlobalToast";
import { useVisitStore } from "../../store/visitStore";
import { deductEndoInventoryMaterialsApi, saveToothEndoProtocolApi } from "../../services/endoApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { calculateEndoBillingAndMaterialsEstimate, getChairsideDefaultCanals, getAnatomicalWorkingLength, type EndoStageStamp, type QuickCanalState } from "./endodonticsCatalogData";
import { generateSoapEndoProtocol } from "./chairsideEndoSoapBuilder";
import { ChairsideCanalRow } from "./ChairsideCanalRow";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { DenteButton } from "../ui/DenteButton";
import { DenteSelect } from "../ui/DenteSelect";
export { getChairsideDefaultCanals, generateSoapEndoProtocol, type QuickCanalState, type EndoStageStamp };

const CHAIRSIDE_FDI_TOOTH_OPTIONS = ALL_FDI_TEETH.map((num) => ({
	value: String(num),
	label: `Зуб ${num}`,
}));

function resolveValidChairsideTooth(tooth: number | null | undefined): number | null {
	return isValidFdiToothNumber(tooth) ? tooth : null;
}

export interface ChairsideEndoQuickBarProps {
	readonly activeTooth?: number | null | undefined; readonly toothState?: string | undefined; readonly patientId?: string | undefined; readonly visitId?: string | undefined;
	readonly isLocked?: boolean | undefined; readonly onInsertToDiary?: ((soapText: string, canals: EndoCanalData[]) => void) | undefined;
	readonly onOpenFullModal?: (() => void) | undefined; readonly className?: string | undefined;
}

export const QUICK_LENGTH_CHIPS = [19, 20, 21, 21.5, 22] as const;
export const QUICK_MAF_OPTIONS = [
	{ label: "25/.04", maf: "#25", taper: ".04", system: "Машинная NiTi система" }, { label: "30/.04", maf: "#30", taper: ".04", system: "Машинная NiTi система" }, { label: "25/.06", maf: "#25", taper: ".06", system: "Машинная NiTi система" }, { label: "20/.04", maf: "#20", taper: ".04", system: "Машинная NiTi система" },
] as const;

/** Сохранение параметров каналов в Fastify API и списание расходников (Мандаты 8e, 8n) */
export function executeChairsideTransferToDiary({
	activeTooth, toothAnatomicalName, toothState, canals, patientId, visitId, onInsertToDiary,
}: {
	activeTooth: number; toothAnatomicalName: string; toothState?: string | undefined;
	canals: QuickCanalState[]; patientId?: string | undefined; visitId?: string | undefined;
	onInsertToDiary?: ((soapText: string, canals: EndoCanalData[]) => void) | undefined;
}): void {
	const isTemp = canals.every((c) => c.obturationType === "temp_caoh2"), isBio = canals.some((c) => c.obturationType === "bioceramic");
	const stageStamp: EndoStageStamp = isTemp ? "TEMP_CAOH2" : "COMPLETED";
	const soapProtocol = generateSoapEndoProtocol({ activeTooth, toothAnatomicalName, currentCanals: canals, toothState });
	let hasLocalSyncError = false;

	try {
		// Протокол направляется в treatment (SOAP-дневник) и treatmentPlan без засорения objectiveStatus
		useVisitStore.getState().setVisitNoteForm((prev) => {
			const tr = prev.treatment?.trim() || "", pl = prev.treatmentPlan?.trim() || "";
			return { ...prev, treatment: tr ? `${tr}\n\n${soapProtocol}` : soapProtocol, treatmentPlan: pl ? `${pl}\n\n${soapProtocol}` : soapProtocol };
		});
	} catch (err) {
		hasLocalSyncError = true;
		clientLogger.error("Ошибка обновления формы визита", err, { module: "ChairsideEndoQuickBar" });
	}

	const isDeciduous = activeTooth >= 51 && activeTooth <= 85;
	const sharedCanals: EndoCanalData[] = canals.map((c) => ({
		id: c.id, canalName: c.name, referencePoint: "Бугор",
		workingLengthMm: c.isObliterated ? 0 : (c.workingLengthMm || getAnatomicalWorkingLength(activeTooth, c.name)),
		masterApicalFile: c.masterApicalFile || (isDeciduous ? "ISO 25 (#25 красный)" : "#25"),
		taper: c.taper || (isDeciduous ? ".02" : ".04"),
		isObliterated: Boolean(c.isObliterated),
		apexLocatorReading: c.apexLocatorReading || "0.0 (Apex)",
		masterFile: c.masterFile || c.masterApicalFile || "#25",
		masterCone: isDeciduous ? "Резорбируемая паста" : (c.masterCone || "Гуттаперча 0.04"),
		obturationTechnique: isDeciduous
			? "Резорбируемая паста (гидроксид кальция / цинкоксидэвгенол)"
			: (c.obturationType === "temp_caoh2" ? "Временная обтурация пастой Ca(OH)2" : c.obturationType === "bioceramic" ? "Биокерамика (гуттаперча + биокерамический силер)" : "Латеральная компакция холодной гуттаперчи"),
		sealer: isDeciduous
			? "Резорбируемый герметик"
			: (c.sealer || (c.obturationType === "temp_caoh2" ? "Лечебная паста гидроксида кальция Ca(OH)2" : c.obturationType === "bioceramic" ? "Биокерамический силер" : "Эпоксидный полимерный силер")),
	}));

	const dynamicApexLocator = canals.every((c) => !c.apexLocatorReading || c.apexLocatorReading.includes("0.0"))
		? "0.0 Apex" : canals.map((c) => `${c.name}: ${c.apexLocatorReading || "0.0 Apex"}`).join("; ");

	try {
		const billing = calculateEndoBillingAndMaterialsEstimate({
			toothNumber: activeTooth, canals: sharedCanals, stageStamp,
			obturationTechnique: isDeciduous ? "Резорбируемая паста (гидроксид кальция / цинкоксидэвгенол)" : isTemp ? "Временная обтурация пастой Ca(OH)2" : isBio ? "Биокерамика (гуттаперча + биокерамический силер)" : "Гуттаперча + эпоксидный полимерный силер",
			sealer: isDeciduous ? "Резорбируемый герметик" : (canals[0]?.sealer || "Эпоксидный полимерный силер"),
		});

		if (billing.services804n.length > 0) {
			try {
				const store = useVisitStore.getState();
				for (const s of billing.services804n) {
					store.addCompletedService({ code: s.code804n, title: s.title, price: s.priceRub, toothNumber: activeTooth, toothCode: String(activeTooth) });
				}
				store.applyServicesToToothState({ toothNumber: activeTooth, services: billing.services804n.map((s) => ({ code: s.code804n || "A16.07.030", name: s.title, price: s.priceRub, toothNumber: activeTooth })) });
			} catch (err) {
				hasLocalSyncError = true;
				clientLogger.error("Ошибка обновления стора визита услугами", err, { module: "ChairsideEndoQuickBar" });
			}

			emitClinicEvent("billing:add-services-to-invoice", {
					toothNumber: activeTooth, teethNumbers: [activeTooth],
					services: billing.services804n.map((s) => ({
						code: s.code804n,
						code804n: s.code804n,
						name: s.title,
						nameRu: s.title,
						price: s.priceRub,
						priceRub: s.priceRub,
						amountKopecks: Number(s.totalPriceKopecks ?? s.priceKopecks ?? rublesToKopecks(s.priceRub)),
						quantity: s.quantity || 1,
						toothNumber: activeTooth,
						category: "Эндодонтия",
					})),
				});

			if (billing.materials.length > 0) {
				emitClinicEvent("inventory:writeoff-batch", { toothNumber: activeTooth, stageStamp, materials: billing.materials, allowSoftOverdraft: true, reason: `Эндодонтический протокол #${activeTooth} (${stageStamp === "COMPLETED" ? "постоянная обтурация" : "временная паста"})` });

				const baseUrl = typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null" ? window.location.origin : "";
				if (baseUrl) {
					const idempotencyKey = generateUuidV7();
					void deductEndoInventoryMaterialsApi(
						{
							materials: billing.materials.map((m) => ({ inventoryItemId: m.itemId, id: m.itemId, itemId: m.itemId, name: m.itemName, itemName: m.itemName, quantity: m.quantity, unitCostRub: m.costPriceKopecks ? kopecksToRubles(m.costPriceKopecks) : 0 })),
							allowOverdraft: true,
							reason: `Автоматическое списание эндодонтических материалов для зуба #${activeTooth} (Soft Negative Stock)`,
							notes: `Эндодонтический протокол #${activeTooth} (${stageStamp === "COMPLETED" ? "постоянная обтурация" : "временная паста"})`,
						},
						{ baseUrl, idempotencyKey },
					).catch((err: unknown) => {
						clientLogger.error("Ошибка списания материалов", err, { module: "ChairsideEndoQuickBar" });
						showToast("Склад: не удалось списать материалы в фоне — приём можно продолжать, проверьте остатки позже", "warning", 3000);
					});
				}
			}
		}
	} catch (err) {
		hasLocalSyncError = true;
		clientLogger.error("Ошибка расчёта сметы эндодонтии", err, { module: "ChairsideEndoQuickBar" });
	}
	if (patientId) {
		const baseUrl = typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null" ? window.location.origin : "";
		if (baseUrl) {
			const idempotencyKey = generateUuidV7();
			void saveToothEndoProtocolApi(
				patientId,
				activeTooth,
				{
					toothNumber: activeTooth,
					canals: sharedCanals,
					irrigation: "3% NaOCl + 17% EDTA с УЗ-активацией",
					rotarySystem: "Машинная NiTi ротационная система",
					radiologyControl: "Контрольная радиовизиография: каналы гомогенно обтурированы до апекса.",
					apexLocator: dynamicApexLocator,
					stageStamp,
					...(visitId ? { visitId } : {}),
				},
				{ baseUrl, idempotencyKey },
			).catch((err: unknown) => {
				clientLogger.error("Ошибка сохранения параметров каналов", err, { module: "ChairsideEndoQuickBar" });
				showToast("Ошибка соединения при сохранении протокола каналов", "warning", 3500);
			});
		}
	}

	if (onInsertToDiary) onInsertToDiary(soapProtocol, sharedCanals);
	showToast(hasLocalSyncError ? `Протокол зуба #${activeTooth} перенесён частично — проверьте начисление услуг` : `Протокол эндодонтии зуба #${activeTooth} перенесён в дневник!`, hasLocalSyncError ? "warning" : "success", 3000);
}

export function ChairsideEndoQuickBar(props: ChairsideEndoQuickBarProps) {
	const [activeTooth, setActiveTooth] = useState<number | null>(() => resolveValidChairsideTooth(props.activeTooth));
	const isDeciduous = activeTooth !== null && activeTooth >= 51 && activeTooth <= 85;
	const toothAnatomicalName = useMemo(
		() => (activeTooth !== null ? getToothAnatomicalNameRu(activeTooth) : ""),
		[activeTooth],
	);
	const [canals, setCanals] = useState<QuickCanalState[]>(() =>
		activeTooth !== null ? getChairsideDefaultCanals(activeTooth) : [],
	);
	const [explicitProtocolType, setExplicitProtocolType] = useState<"pulpitis" | "periodontitis_ahplus" | "periodontitis_bio" | "temp_caoh2" | null>(null);

	const isEndoIndicated = useMemo(() => {
		if (!props.toothState) return false;
		return /пульпит|pulpitis|периодонтит|periodontitis|k04|канал|депульп/i.test(props.toothState);
	}, [props.toothState]);

	const [isDetailsOpen, setIsDetailsOpen] = useState<boolean>(isEndoIndicated);

	useEffect(() => {
		if (isEndoIndicated) setIsDetailsOpen(true);
	}, [isEndoIndicated]);

	useEffect(() => {
		setActiveTooth(resolveValidChairsideTooth(props.activeTooth));
	}, [props.activeTooth]);

	useEffect(() => {
		setCanals(activeTooth !== null ? getChairsideDefaultCanals(activeTooth) : []);
		setExplicitProtocolType(null);
	}, [activeTooth]);

	const handleSelectTooth = useCallback((rawVal: string) => {
		const parsed = Number.parseInt(rawVal, 10);
		if (isValidFdiToothNumber(parsed)) {
			setActiveTooth(parsed);
		}
	}, []);

	const updateCanal = useCallback((id: string, patch: Partial<QuickCanalState>) => {
		setCanals((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
	}, []);
	const adjustLength = useCallback((id: string, delta: number) => {
		if (activeTooth === null) return;
		setCanals((prev) => prev.map((c) => {
			if (c.id !== id) return c;
			const curLen = c.workingLengthMm || getAnatomicalWorkingLength(activeTooth, c.name);
			const minWl = (activeTooth >= 51 && activeTooth <= 85) ? 5 : 10;
			return { ...c, workingLengthMm: Math.max(minWl, Math.min(35, Math.round((curLen + delta) * 2) / 2)), isObliterated: false };
		}));
	}, [activeTooth]);

	const applyPulpitis1Visit = useCallback(() => {
		if (activeTooth === null) {
			showToast("Укажите номер зуба для протокола", "warning", 2500);
			return;
		}
		setExplicitProtocolType("pulpitis");
		setCanals((prev) => prev.map((c) => ({
			...c,
			obturationType: isDeciduous ? "temp_caoh2" : "gutta_sealer",
			sealer: isDeciduous ? "Резорбируемый герметик" : "Эпоксидный полимерный силер",
			masterApicalFile: isDeciduous ? "ISO 25 (#25 красный)" : "#25",
			taper: isDeciduous ? ".02" : ".04",
			isObliterated: false,
		})));
		showToast(isDeciduous ? "Применён протокол: Пульпит молочного зуба (резорбируемая паста)" : "Применён протокол: Пульпит в 1 визит", "info", 2000);
	}, [activeTooth, isDeciduous]);

	const applyPeriodontitisAhPlus = useCallback(() => {
		if (activeTooth === null) {
			showToast("Укажите номер зуба для протокола", "warning", 2500);
			return;
		}
		setExplicitProtocolType("periodontitis_ahplus");
		setCanals((prev) => prev.map((c) => ({
			...c,
			obturationType: isDeciduous ? "temp_caoh2" : "gutta_sealer",
			sealer: isDeciduous ? "Резорбируемый герметик" : "Эпоксидный полимерный силер",
			masterApicalFile: isDeciduous ? "ISO 25 (#25 красный)" : "#25",
			taper: isDeciduous ? ".02" : ".04",
			isObliterated: false,
		})));
		showToast(isDeciduous ? "Применён протокол: Периодонтит молочного зуба (резорбируемая паста)" : "Применён протокол: Периодонтит (эпоксидный силер)", "info", 2000);
	}, [activeTooth, isDeciduous]);

	const applyPeriodontitisBio = useCallback(() => {
		if (activeTooth === null) {
			showToast("Укажите номер зуба для протокола", "warning", 2500);
			return;
		}
		setExplicitProtocolType("periodontitis_bio");
		setCanals((prev) => prev.map((c) => ({
			...c,
			obturationType: isDeciduous ? "temp_caoh2" : "bioceramic",
			sealer: isDeciduous ? "Резорбируемый герметик" : "Биокерамический силер",
			masterApicalFile: isDeciduous ? "ISO 25 (#25 красный)" : "#30",
			taper: isDeciduous ? ".02" : ".04",
			isObliterated: false,
		})));
		showToast("Применён протокол: Периодонтит (биокерамика)", "info", 2000);
	}, [activeTooth, isDeciduous]);

	const applyCaOh2 = useCallback(() => {
		if (activeTooth === null) {
			showToast("Укажите номер зуба для протокола", "warning", 2500);
			return;
		}
		setExplicitProtocolType("temp_caoh2");
		setCanals((prev) => prev.map((c) => ({
			...c,
			obturationType: "temp_caoh2",
			sealer: "Лечебная паста гидроксида кальция Ca(OH)2",
			masterApicalFile: isDeciduous ? "ISO 25 (#25 красный)" : "#25",
			taper: isDeciduous ? ".02" : ".04",
			isObliterated: false,
		})));
		showToast("Применён протокол: Временное вложение Ca(OH)2", "info", 2000);
	}, [activeTooth, isDeciduous]);

	const applyNorm = useCallback(() => {
		if (activeTooth === null) {
			showToast("Укажите номер зуба для протокола", "warning", 2500);
			return;
		}
		setExplicitProtocolType(null); setCanals(getChairsideDefaultCanals(activeTooth));
		showToast("Восстановлена анатомическая норма каналов", "info", 2000);
	}, [activeTooth]);

	const addCanal = useCallback(() => {
		if (activeTooth === null) {
			showToast("Укажите номер зуба для протокола", "warning", 2500);
			return;
		}
		const nextIdx = canals.length + 1, isUpper = (activeTooth >= 11 && activeTooth <= 28) || (activeTooth >= 51 && activeTooth <= 65);
		const existingNames = new Set(canals.map((c) => c.name));
		const suggestedName = isUpper
			? (!existingNames.has("MB2") ? "MB2" : !existingNames.has("DB2") ? "DB2" : `К${nextIdx}`)
			: (!existingNames.has("DL") ? "DL" : !existingNames.has("DB") ? "DB" : !existingNames.has("MM") ? "MM" : !existingNames.has("Radix") ? "Radix" : `К${nextIdx}`);
		setCanals((prev) => [...prev, {
			id: `canal-${activeTooth}-${suggestedName.toLowerCase()}`, name: suggestedName,
			workingLengthMm: getAnatomicalWorkingLength(activeTooth, suggestedName),
			masterApicalFile: isDeciduous ? "ISO 25 (#25 красный)" : "#25",
			taper: isDeciduous ? ".02" : ".04",
			obturationType: isDeciduous ? "temp_caoh2" : "gutta_sealer",
			sealer: isDeciduous ? "Резорбируемый герметик" : "Эпоксидный полимерный силер",
		}]);
	}, [activeTooth, canals, isDeciduous]);

	const removeCanal = useCallback((id: string) => {
		if (canals.length > 1) setCanals((prev) => prev.filter((c) => c.id !== id));
	}, [canals.length]);

	return (
		<div className={`border border-[var(--line)] rounded-2xl bg-[var(--paper)] shadow-xs overflow-hidden ${props.className || ""}`} data-testid="chairside-endo-quickbar">
			<div className="flex flex-wrap items-center justify-between gap-2.5 p-3 sm:p-3.5 bg-[var(--paper-soft)] border-b border-[var(--line)]">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-8 h-8 rounded-xl bg-[var(--primary)]/15 text-[var(--primary)] font-bold text-xs flex items-center justify-center shrink-0">
						{activeTooth !== null ? `#${activeTooth}` : "—"}
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-1.5 flex-wrap">
							{activeTooth !== null ? (
								<span className="text-xs sm:text-sm font-bold text-[var(--ink)] truncate">Зуб #{activeTooth}: {toothAnatomicalName}</span>
							) : (
								<div className="flex items-center gap-2 flex-wrap">
									<span className="text-xs sm:text-sm font-bold text-[var(--ink)]" data-testid="chairside-endo-no-tooth">
										Зуб не выбран
									</span>
									<DenteSelect
										ariaLabel="Выберите зуб для протокола эндодонтии"
										placeholder="Выберите зуб"
										testId="chairside-endo-tooth-select"
										value=""
										onChange={handleSelectTooth}
										className="w-36"
										options={CHAIRSIDE_FDI_TOOTH_OPTIONS}
									/>
								</div>
							)}
							{props.toothState && <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger)]/20 truncate">{props.toothState}</span>}
						</div>
						<p className="text-[11px] text-[var(--muted)] hidden sm:block truncate">Протокол эндодонтии у кресла (автономия врача, физиологическая норма)</p>
					</div>
				</div>
				<div className="flex items-center gap-1.5 flex-wrap">
					<DenteButton variant="secondary" size="sm" onClick={applyPulpitis1Visit} className="btn-quick-pulpitis-1visit max-md:min-h-[44px]">Пульпит (1 визит)</DenteButton>
					<DenteButton variant="secondary" size="sm" onClick={applyPeriodontitisAhPlus} className="btn-quick-periodontitis-ahplus max-md:min-h-[44px]" data-testid="btn-quick-periodontitis-ahplus">Периодонтит (эпоксидный)</DenteButton>
					<DenteButton variant="secondary" size="sm" onClick={applyPeriodontitisBio} className="btn-quick-periodontitis-bio max-md:min-h-[44px]">Периодонтит (биокерамика)</DenteButton>
					<DenteButton variant="secondary" size="sm" onClick={applyCaOh2} className="btn-quick-caoh2 max-md:min-h-[44px]">Ca(OH)2</DenteButton>
					<DenteButton variant="secondary" size="sm" onClick={applyNorm} className="btn-quick-norm max-md:min-h-[44px]" title="Восстановить анатомическую норму">Норма</DenteButton>
					{props.onOpenFullModal && (
						<DenteButton variant="ghost" size="sm" onClick={props.onOpenFullModal} className="max-md:min-h-[44px]" title="Развернуть полный журнал каналов" leftIcon={<ExternalLink className="w-3.5 h-3.5" />}>
							<span className="hidden md:inline">Журнал</span>
						</DenteButton>
					)}
				</div>
			</div>

			<details className="group border-t border-[var(--line)]" open={isDetailsOpen} onToggle={(e) => setIsDetailsOpen(e.currentTarget.open)} data-testid="endo-canals-accordion">
				<summary className="flex items-center justify-between p-2.5 sm:p-3 cursor-pointer select-none bg-[var(--paper-soft)] hover:bg-[var(--paper)] transition-colors list-none">
					<div className="flex items-center gap-2 min-w-0">
						<SlidersHorizontal size={14} className="text-[var(--primary)] shrink-0" />
						<span className="text-xs font-bold text-[var(--ink)] truncate">Детализация каналов (для эндодонтиста)</span>
						{canals.length > 0 && (
							<span className="text-[11px] font-medium text-[var(--muted)] hidden sm:inline">({canals.length} {canals.map((c) => c.name).join(", ")})</span>
						)}
					</div>
					<ChevronDown size={14} className="text-[var(--muted)] transition-transform duration-200 group-open:rotate-180 shrink-0" />
				</summary>

				<div className="p-2.5 sm:p-3 border-t border-[var(--line)] divide-y divide-[var(--line)] space-y-2.5">
					{activeTooth === null ? (
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Выберите зуб вверху панели, чтобы заполнить каналы и рабочие длины.
						</p>
					) : (
						canals.map((c) => (
							<ChairsideCanalRow key={c.id} canal={c} activeTooth={activeTooth} canalsCount={canals.length}
								quickLengthChips={QUICK_LENGTH_CHIPS} quickMafOptions={QUICK_MAF_OPTIONS}
								onUpdate={updateCanal} onAdjustLength={adjustLength} onRemove={removeCanal} />
						))
					)}
				</div>
			</details>

			<div className="flex flex-wrap items-center justify-between gap-2 p-2.5 sm:p-3 border-t border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={addCanal}
					className="max-md:min-h-[44px]"
					leftIcon={<Plus className="w-4 h-4 text-[var(--primary)]" />}
				>
					Добавить канал
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					onClick={() => {
						if (activeTooth === null) {
							showToast("Укажите номер зуба для протокола", "warning", 3000);
							return;
						}
						const effToothState = props.toothState || (explicitProtocolType === "periodontitis_ahplus" || explicitProtocolType === "periodontitis_bio" ? "Хронический апикальный периодонтит (K04.5)" : undefined);
						executeChairsideTransferToDiary({ activeTooth, toothAnatomicalName, toothState: effToothState, canals, patientId: props.patientId, visitId: props.visitId, onInsertToDiary: props.onInsertToDiary });
					}}
					className="btn-endo-transfer-to-diary max-sm:w-full max-md:min-h-[44px]"
					title="Перенести протокол эндодонтии в карту приёма и начислить услуги"
					leftIcon={<Check className="w-4 h-4" />}
				>
					Перенести в дневник
				</DenteButton>
			</div>
		</div>
	);
}

export default ChairsideEndoQuickBar;
