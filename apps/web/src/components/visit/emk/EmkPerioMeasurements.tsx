import React, { useCallback, useMemo } from "react";
import { Stethoscope } from "lucide-react";
import { isValidFdiToothNumber, parseStrictInteger, type PerioToothRecord } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { useVisitStore } from "../../../store/visitStore";
import { appendClinicalText, type EmkSectionProps } from "./EmkTypes";
import {
	buildPeriodontalTreatmentPlanJustification,
	deductPeriodontalConsumablesSoftOverdraft,
} from "../../perio/perioCatalogData";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { DenteButton } from "../../ui";

export interface EmkPerioMeasurementsProps extends EmkSectionProps {
	readonly activeTooth?: number | null | undefined;
	readonly selectedTeeth: number[];
	readonly setSelectedTeeth: React.Dispatch<React.SetStateAction<number[]>>;
	readonly pocketDepthMm: number;
	readonly setPocketDepthMm: (depth: number) => void;
	readonly hasBop: boolean;
	readonly setHasBop: React.Dispatch<React.SetStateAction<boolean>>;
	readonly mobilityLevel: 0 | 1 | 2 | 3;
	readonly setMobilityLevel: React.Dispatch<React.SetStateAction<0 | 1 | 2 | 3>>;
	readonly setPerioStatus: (status: "healthy" | "gingivitis" | "periodontitis_mild" | "periodontitis_moderate" | "periodontitis_severe" | "custom") => void;
}

/**
 * EmkPerioMeasurements — Экспресс-скрининг пародонтальной патологии
 * (глубина карманов, кровоточивость BOP, подвижность) и авто-план лечения
 * с закрытым кюретажем патологических карманов (A16.07.011) и профгигиеной.
 * Строго <= 300 строк.
 */
export function EmkPerioMeasurements({
	visitNoteForm,
	updateVisitNoteField,
	activeTooth = null,
	selectedTeeth,
	setSelectedTeeth,
	pocketDepthMm,
	setPocketDepthMm,
	hasBop,
	setHasBop,
	mobilityLevel,
	setMobilityLevel,
	setPerioStatus,
}: EmkPerioMeasurementsProps) {
	const defaultActiveTooth = useMemo<number | null>(() => {
		const parsed = parseStrictInteger(activeTooth);
		return parsed !== null && isValidFdiToothNumber(parsed) ? parsed : null;
	}, [activeTooth]);

	// Quick sextant reference teeth (Ramfjord / Green-Vermillion)
	const quickToothCandidates = useMemo(() => {
		const base = [16, 11, 26, 36, 31, 46];
		if (defaultActiveTooth !== null && !base.includes(defaultActiveTooth)) {
			return [defaultActiveTooth, ...base];
		}
		return base;
	}, [defaultActiveTooth]);

	const toggleToothSelection = useCallback((toothNum: number) => {
		setSelectedTeeth((prev) => {
			if (prev.includes(toothNum)) {
				return prev.filter((t) => t !== toothNum);
			}
			return [...prev, toothNum];
		});
	}, [setSelectedTeeth]);

	// Экспресс-скрининг патологии и авто-план лечения (закрытый кюретаж)
	const handleApplyPathologyJustification = useCallback(() => {
		if (selectedTeeth.length === 0) {
			showToast("Выберите зубы на формуле или в списке выше", "warning", 3000);
			return;
		}
		const makeSite = (pd: number, bop: boolean) => ({
			probingDepthMm: pd, gingivalMarginMm: 0, bleedingOnProbing: bop, suppuration: false, plaque: false, calculus: false, calMm: pd,
		});

		const affectedRecords: PerioToothRecord[] = selectedTeeth.map((num) => {
			const midDepth = pocketDepthMm - 1 > 2 ? pocketDepthMm - 1 : 2;
			return {
				toothNumber: num,
				isMissing: false,
				isImplant: false,
				mobility: mobilityLevel,
				furcation: 0,
				distoBuccal: makeSite(pocketDepthMm, hasBop),
				midBuccal: makeSite(midDepth, hasBop),
				mesioBuccal: makeSite(pocketDepthMm, hasBop),
				distoLingual: makeSite(pocketDepthMm, hasBop),
				midLingual: makeSite(midDepth, hasBop),
				mesioLingual: makeSite(pocketDepthMm, hasBop),
			};
		});

		const { planText, prophyService, curettageServices } =
			buildPeriodontalTreatmentPlanJustification(affectedRecords);

		// 1. Обновляем план лечения в форме
		const currentTreatmentPlan = typeof visitNoteForm?.treatmentPlan === "string" ? visitNoteForm.treatmentPlan : "";
		updateVisitNoteField?.(
			"treatmentPlan",
			appendClinicalText(currentTreatmentPlan, planText, "\n\n"),
		);

		// 2. Обновляем объективный статус данными о карманах
		const teethListStr = selectedTeeth.map((t) => `#${t}`).join(", ");
		const severityLabel = pocketDepthMm >= 6 ? "тяжелой степени" : "средней степени";
		const diagCode = "K05.3";
		const pathologyStatus =
			`Пародонт: в области зубов ${teethListStr} выявлены пародонтальные карманы глубиной ${pocketDepthMm} мм ` +
			`с кровоточивостью при зондировании (BOP+), поддесневым зубным камнем${mobilityLevel > 0 ? `, патологическая подвижность ${mobilityLevel} ст.` : ""}. ` +
			`Клинический диагноз: Хронический генерализованный пародонтит ${severityLabel} (${diagCode}).`;

		const currentObjectiveStatus = typeof visitNoteForm?.objectiveStatus === "string" ? visitNoteForm.objectiveStatus : "";
		updateVisitNoteField?.(
			"objectiveStatus",
			appendClinicalText(currentObjectiveStatus, pathologyStatus, "\n\n"),
		);

		const currentDiag = String(visitNoteForm?.diagnosis || "").trim();
		if (!currentDiag || currentDiag.includes("Z01.2") || currentDiag.includes("Здоров")) {
			updateVisitNoteField?.("diagnosis", `${diagCode} Хронический пародонтит (${teethListStr})`);
		}

		// 3. Добавляем услуги кюретажа и гигиены в смету визита строго в копейках (Мандат 8bm)
		const prophyKop = prophyService.priceKopecks;
		const store = useVisitStore.getState();
		store.addCompletedService({ serviceId: prophyService.serviceCode, serviceCode: prophyService.serviceCode, code: prophyService.serviceCode, name: prophyService.name, title: prophyService.name, priceKopecks: prophyKop, amountKopecks: prophyKop, quantity: 1 });
		for (const cur of curettageServices) {
			const curKop = cur.priceKopecks;
			store.addCompletedService({ serviceId: cur.serviceCode, serviceCode: cur.serviceCode, code: cur.serviceCode, name: cur.name, title: cur.name, priceKopecks: curKop, amountKopecks: curKop, quantity: 1, toothCode: String(cur.toothNumber), toothNumber: cur.toothNumber });
		}

		// 4. Диспатчим событие сметы для кассы и мягкого списания расходников
		if (typeof window !== "undefined") {
			const allServices = [
				{ serviceId: prophyService.serviceCode, serviceCode: prophyService.serviceCode, code: prophyService.serviceCode, name: prophyService.name, title: prophyService.name, unitPriceKopecks: prophyKop, priceKopecks: prophyKop, amountKopecks: prophyKop, quantity: 1, category: "hygiene", stageKind: "hygiene" },
				...curettageServices.map((cur) => ({
					serviceId: cur.serviceCode, serviceCode: cur.serviceCode, code: cur.serviceCode, name: cur.name, title: cur.name,
					unitPriceKopecks: cur.priceKopecks, priceKopecks: cur.priceKopecks, amountKopecks: cur.priceKopecks, quantity: 1,
					category: "hygiene", stageKind: "hygiene", toothCode: String(cur.toothNumber), toothNumber: cur.toothNumber,
				})),
			];

			emitClinicEvent("billing:add-services-to-invoice", { services: allServices });
			emitClinicEvent("perio:measurements-applied", { affectedRecords, pocketDepthMm, hasBop, mobilityLevel });
			void deductPeriodontalConsumablesSoftOverdraft("curettage");
		}

		setPerioStatus(pocketDepthMm >= 6 ? "periodontitis_severe" : "periodontitis_moderate");

		showToast(
			`План пародонтологического лечения и закрытый кюретаж зубов (${teethListStr}) добавлены в дневник и смету`,
			"success",
			3500,
		);
	}, [
		selectedTeeth,
		pocketDepthMm,
		hasBop,
		mobilityLevel,
		visitNoteForm?.treatmentPlan,
		visitNoteForm?.objectiveStatus,
		visitNoteForm?.diagnosis,
		updateVisitNoteField,
		setPerioStatus,
	]);

	return (
		<div className="space-y-2 pt-2 border-t border-[var(--line)]/60">
			<div className="flex items-center justify-between">
				<span className="text-xs font-bold text-[var(--ink)]">
					Экспресс-скрининг патологии (только пораженные зубы):
				</span>
				<span className="text-[11px] text-[var(--muted)]">
					Карманы ≥ 4 мм • Кровоточивость • Подвижность
				</span>
			</div>

			{/* Выбор зубов */}
			<div className="flex flex-wrap items-center gap-1.5">
				<span className="text-[11px] text-[var(--muted)] font-medium mr-1">Зубы:</span>
				{quickToothCandidates.map((toothNum) => {
					const isSel = selectedTeeth.includes(toothNum);
					return (
						<DenteButton
							key={toothNum}
							type="button"
							variant={isSel ? "primary" : "secondary"}
							size="sm"
							onClick={() => toggleToothSelection(toothNum)}
							className={`min-h-[36px] min-w-[36px] px-2 font-bold ${
								isSel
									? "shadow-2xs"
									: "bg-[var(--paper-soft)] hover:border-[var(--primary)]"
							}`}
						>
							#{toothNum}
						</DenteButton>
					);
				})}
			</div>

			{/* Параметры кармана и патологии */}
			<div className="flex flex-wrap items-center gap-2 pt-1">
				{/* Средний карман 4-5 мм */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setPocketDepthMm(4)}
					className={`secondary-button min-h-[38px] px-3 font-bold ${
						pocketDepthMm === 4
							? "border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)]"
							: "hover:bg-[var(--paper-soft)]"
					}`}
					data-testid="emk-perio-pocket-moderate-btn"
				>
					Карман 4–5 мм (Средний)
				</DenteButton>

				{/* Тяжелый карман >= 6 мм */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setPocketDepthMm(6)}
					className={`secondary-button min-h-[38px] px-3 font-bold ${
						pocketDepthMm >= 6
							? "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]"
							: "hover:bg-[var(--paper-soft)]"
					}`}
					data-testid="emk-perio-pocket-severe-btn"
				>
					Карман ≥ 6 мм (Тяжелый)
				</DenteButton>

				{/* Переключатель кровоточивости BOP */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setHasBop((prev) => !prev)}
					className={`secondary-button min-h-[38px] px-3 font-bold ${
						hasBop
							? "border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]"
							: "text-[var(--ink-muted)] hover:bg-[var(--paper-soft)]"
					}`}
					data-testid="emk-perio-bop-btn"
				>
					<span className={`inline-block align-middle w-2 h-2 rounded-full shrink-0 ${hasBop ? "bg-[var(--danger)]" : "bg-[var(--line)]"}`} />
					<span>Кровоточивость (BOP+)</span>
				</DenteButton>

				{/* Переключатель степени подвижности */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setMobilityLevel((prev) => ((prev + 1) % 4) as 0 | 1 | 2 | 3)}
					className={`secondary-button min-h-[38px] px-3 font-bold ${
						mobilityLevel > 0
							? "border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)]"
							: "text-[var(--ink-muted)] hover:bg-[var(--paper-soft)]"
					}`}
					data-testid="emk-perio-mobility-btn"
				>
					Подвижность: {mobilityLevel === 0 ? "0 ст. (нет)" : `${mobilityLevel} ст.`}
				</DenteButton>

				{/* Действие: Назначить кюретаж и план лечения */}
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={handleApplyPathologyJustification}
					className="min-h-[38px] px-4 font-bold shadow-xs ml-auto"
					data-testid="emk-perio-apply-treatment-plan-btn"
					title="Автоматически сформировать план лечения, назначить закрытый кюретаж и внести в смету"
					leftIcon={<Stethoscope className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Назначить кюретаж и план лечения</span>
				</DenteButton>
			</div>
		</div>
	);
}
