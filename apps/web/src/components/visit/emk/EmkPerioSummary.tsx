import React, { useCallback } from "react";
import { ShieldCheck, Sparkles } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { useVisitStore } from "../../../store/visitStore";
import { appendClinicalText, type EmkSectionProps } from "./EmkTypes";
import { deductPeriodontalConsumablesSoftOverdraft } from "../../perio/perioCatalogData";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { DenteButton } from "../../ui";

export interface EmkPerioSummaryProps extends EmkSectionProps {
	readonly perioStatus: "healthy" | "gingivitis" | "periodontitis_mild" | "periodontitis_moderate" | "periodontitis_severe" | "custom";
	readonly setPerioStatus: (status: "healthy" | "gingivitis" | "periodontitis_mild" | "periodontitis_moderate" | "periodontitis_severe" | "custom") => void;
	readonly hygieneLevel: "good" | "fair" | "poor" | null;
	readonly setHygieneLevel: (level: "good" | "fair" | "poor") => void;
	readonly setHasBop: (bop: boolean) => void;
	readonly setMobilityLevel: (level: 0 | 1 | 2 | 3) => void;
}

/**
 * EmkPerioSummary — Физиологическая норма пародонта (Мандат 8e),
 * быстрая профессиональная гигиена и экспресс-индекс OHI-S в 3 клика.
 * Строго <= 300 строк.
 */
export function EmkPerioSummary({
	visitNoteForm,
	updateVisitNoteField,
	perioStatus,
	setPerioStatus,
	hygieneLevel,
	setHygieneLevel,
	setHasBop,
	setMobilityLevel,
}: EmkPerioSummaryProps) {
	// 1. Физиологическая норма пародонта
	const handleApplyHealthyNorm = useCallback(() => {
		setPerioStatus("healthy");
		setHygieneLevel("good");
		setHasBop(false);
		setMobilityLevel(0);

		const normStatusRu =
			"Пародонт: десна бледно-розовая, плотная, зубодесневая борозда до 2 мм, кровоточивость отсутствует (BOP 0%), патологических карманов нет, подвижность зубов физиологическая (0 ст.). Скрининг PSR: 0 во всех секстантах.";

		const currentObjectiveStatus = typeof visitNoteForm?.objectiveStatus === "string" ? visitNoteForm.objectiveStatus : "";
		updateVisitNoteField?.(
			"objectiveStatus",
			appendClinicalText(currentObjectiveStatus, normStatusRu, "\n\n"),
		);

		const currentDiag = String(visitNoteForm?.diagnosis || "").trim();
		if (!currentDiag || currentDiag.includes("Здоров") || currentDiag.includes("Z01.2")) {
			updateVisitNoteField?.("diagnosis", "Z01.2 Стоматологическое обследование (Пародонт интактен / норма)");
		}

		if (typeof window !== "undefined") {
			emitClinicEvent("soap:apply-protocol", {
						objectiveStatus: normStatusRu,
						diagnosis: "Z01.2 Пародонт интактен",
						mode: "merge",
					});
		}

		showToast("✓ Пародонт в норме: физиологический статус внесён в дневник приёма", "success", 2500);
	}, [visitNoteForm?.objectiveStatus, visitNoteForm?.diagnosis, updateVisitNoteField, setPerioStatus, setHygieneLevel, setHasBop, setMobilityLevel]);

	// 2. Профессиональная гигиена полости рта (A16.07.051)
	const handleAddProphyService = useCallback(() => {
		const prophyPriceKopecks = 550000;
		const prophyService = {
			serviceId: "hygiene_prophy_catalog",
			serviceCode: "A16.07.051",
			code: "A16.07.051",
			name: "Профессиональная гигиена полости рта и зубов (ультразвуковое снятие отложений, воздушно-абразивная обработка, полировка, фторирование)",
			title: "Профессиональная гигиена полости рта и зубов (ультразвуковое снятие отложений, воздушно-абразивная обработка, полировка, фторирование)",
			priceKopecks: prophyPriceKopecks,
			amountKopecks: prophyPriceKopecks,
			quantity: 1,
			category: "hygiene",
		};

		useVisitStore.getState().addCompletedService(prophyService);

		if (typeof window !== "undefined") {
			emitClinicEvent("billing:add-services-to-invoice", {
						services: [
							{
								serviceId: prophyService.serviceId,
								serviceCode: prophyService.serviceCode,
								name: prophyService.name,
								title: prophyService.name,
								code: prophyService.serviceCode,
								unitPriceKopecks: prophyPriceKopecks,
								priceKopecks: prophyPriceKopecks,
								amountKopecks: prophyPriceKopecks,
								quantity: 1,
								category: "hygiene",
								stageKind: "hygiene",
							},
						],
					});
			void deductPeriodontalConsumablesSoftOverdraft("hygiene");
		}

		const planAddition =
			"• Профессиональная гигиена полости рта (A16.07.051): ультразвуковое удаление над- и поддесневых зубных отложений скейлером, воздушно-абразивная обработка, полировка эмали пастой, глубокое фторирование.";
		const currentTreatmentPlan = typeof visitNoteForm?.treatmentPlan === "string" ? visitNoteForm.treatmentPlan : "";
		updateVisitNoteField?.(
			"treatmentPlan",
			appendClinicalText(currentTreatmentPlan, planAddition, "\n\n"),
		);

		showToast("Пародонтологический протокол и гигиена добавлены в смету и дневник", "success", 3000);
	}, [visitNoteForm?.treatmentPlan, updateVisitNoteField]);

	// 3. Экспресс-индекс гигиены OHI-S
	const handleApplyHygieneLevel = useCallback(
		(level: "good" | "fair" | "poor") => {
			setHygieneLevel(level);

			let text = "";
			if (level === "good") {
				text = "Индекс гигиены OHI-S: 0.4 (хорошая гигиена полости рта). Мягкий зубной налёт в незначительном количестве, зубной камень отсутствует.";
			} else if (level === "fair") {
				text = "Индекс гигиены OHI-S: 1.2 (удовлетворительная гигиена полости рта). Умеренное количество наддесневого зубного налёта на пришеечных поверхностях моляров и резцов.";
			} else {
				text = "Индекс гигиены OHI-S: 2.2 (неудовлетворительная гигиена полости рта). Обильные над- и поддесневые зубные отложения, плотный пигментированный налёт курильщика/биоплёнка.";
			}

			const currentObjectiveStatus = typeof visitNoteForm?.objectiveStatus === "string" ? visitNoteForm.objectiveStatus : "";
			updateVisitNoteField?.(
				"objectiveStatus",
				appendClinicalText(currentObjectiveStatus, text, "\n\n"),
			);

			showToast(`Индекс гигиены OHI-S зафиксирован (${level === "good" ? "Хорошая" : level === "fair" ? "Удовлетворительная" : "Неудовлетворительная"})`, "info", 2000);
		},
		[visitNoteForm?.objectiveStatus, updateVisitNoteField, setHygieneLevel],
	);

	return (
		<div className="space-y-3.5">
			{/* РЯД 1: Физиологическая норма и профгигиена */}
			<div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--paper-soft)] p-2.5 rounded-xl border border-[var(--line)]/60">
				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant={perioStatus === "healthy" ? "primary" : "secondary"}
						size="md"
						onClick={handleApplyHealthyNorm}
						className={`min-h-[44px] rounded-xl font-bold shadow-xs ${
							perioStatus === "healthy"
								? ""
								: "border-[var(--teal-border)] text-[var(--primary-text)]"
						}`}
						data-testid="emk-perio-norm-btn"
						title="Отметить пародонт интактным и зафиксировать норму в дневнике"
						leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" />}
					>
						<span>✓ Пародонт в норме / Интактен</span>
					</DenteButton>

					<span className="text-[11px] text-[var(--ink-muted)] hidden md:inline">
						Бороздка ≤ 2 мм • Кровоточивость 0% • Подвижность 0 ст.
					</span>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={handleAddProphyService}
					className="secondary-button min-h-[44px] rounded-xl hover:border-[var(--primary)] font-bold"
					data-testid="emk-hygiene-prophy-btn"
					title="Назначить профессиональную гигиену полости рта и пародонтологический протокол"
					leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" />}
				>
					<span>Назначить пародонтологический протокол</span>
				</DenteButton>
			</div>

			{/* РЯД 2: Экспресс-индекс гигиены OHI-S в 3 клика */}
			<div className="space-y-1.5">
				<div className="flex items-center justify-between">
					<span className="text-xs font-bold text-[var(--ink)]">
						Экспресс-индекс гигиены полости рта (OHI-S):
					</span>
					<span className="text-[11px] text-[var(--ink-muted)]">
						6 индексных зубов (16, 11, 26, 36, 31, 46)
					</span>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						multiline
						onClick={() => handleApplyHygieneLevel("good")}
						className={`min-h-[44px] px-3 py-2 rounded-xl text-left flex-col items-stretch justify-center gap-0.5 ${
							hygieneLevel === "good"
								? "border-[var(--success-line)] bg-[var(--success-soft)] text-[var(--success-ink)] font-bold ring-1 ring-[var(--success-line)]"
								: ""
						}`}
						data-testid="emk-hygiene-good-btn"
					>
						<div className="flex items-center justify-between w-full">
							<span className="text-xs font-bold">1. Хорошая гигиена</span>
							<span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)]">
								0.0 – 0.6
							</span>
						</div>
						<span className="text-[11px] text-[var(--ink-muted)] leading-tight">
							Налёта нет или незначительный
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						multiline
						onClick={() => handleApplyHygieneLevel("fair")}
						className={`min-h-[44px] px-3 py-2 rounded-xl text-left flex-col items-stretch justify-center gap-0.5 ${
							hygieneLevel === "fair"
								? "border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)] font-bold ring-1 ring-[var(--warning-line)]"
								: ""
						}`}
						data-testid="emk-hygiene-fair-btn"
					>
						<div className="flex items-center justify-between w-full">
							<span className="text-xs font-bold">2. Удовлетворительная</span>
							<span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]">
								0.7 – 1.6
							</span>
						</div>
						<span className="text-[11px] text-[var(--ink-muted)] leading-tight">
							Умеренный налёт на пришеечной 1/3
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						multiline
						onClick={() => handleApplyHygieneLevel("poor")}
						className={`min-h-[44px] px-3 py-2 rounded-xl text-left flex-col items-stretch justify-center gap-0.5 ${
							hygieneLevel === "poor"
								? "border-[var(--danger-line)] bg-[var(--danger-soft)] text-[var(--danger-ink)] font-bold ring-1 ring-[var(--danger-line)]"
								: ""
						}`}
						data-testid="emk-hygiene-poor-btn"
					>
						<div className="flex items-center justify-between w-full">
							<span className="text-xs font-bold">3. Неудовлетворительная</span>
							<span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[var(--danger-line)]">
								≥ 1.7
							</span>
						</div>
						<span className="text-[11px] text-[var(--ink-muted)] leading-tight">
							Обильные зубные отложения и камень
						</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
}
