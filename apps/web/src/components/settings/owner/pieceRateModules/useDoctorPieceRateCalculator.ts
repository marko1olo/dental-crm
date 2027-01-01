/**
 * useDoctorPieceRateCalculator.ts
 *
 * Хук интерактивного калькулятора сдельной оплаты труда (piece-rate pay) и мотивации врачей.
 * Модуль декомпозирован согласно Мандату 8b (строго <= 120 строк).
 */

import { useMemo, useState } from "react";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui";
import {
	calculateDoctorPieceRatePayout,
	rublesToKopecks,
	type DoctorCategoryPerformanceInput,
	type DoctorPieceRatePayoutResult,
} from "@dental/shared";
import { formatMinorDisplayMoney } from "../../../../i18n/formatDisplayMoney";

/** Рубли из полей ввода → целые копейки канонично (неконечные → 0, отрицательные зажимаются в 0). */
function rublesToNonNegativeKopecks(rub: number): number {
	return Math.max(0, rublesToKopecks(Number.isFinite(rub) ? rub : 0));
}
import type { PieceRatePreset } from "./pieceRateTypes";

export function useDoctorPieceRateCalculator() {
	const [therapyRub, setTherapyRub] = useState<number>(450000);
	const [orthopedicsRub, setOrthopedicsRub] = useState<number>(350000);
	const [surgeryRub, setSurgeryRub] = useState<number>(150000);
	const [hygieneRub, setHygieneRub] = useState<number>(60000);

	const [therapyRatePct, setTherapyRatePct] = useState<number>(25);
	const [orthopedicsRatePct, setOrthopedicsRatePct] = useState<number>(20);
	const [surgeryRatePct, setSurgeryRatePct] = useState<number>(25);
	const [hygieneRatePct, setHygieneRatePct] = useState<number>(30);

	const [labCostRub, setLabCostRub] = useState<number>(95000);
	const [labDeductionPct, setLabDeductionPct] = useState<number>(100);
	const [materialCostRub, setMaterialCostRub] = useState<number>(45000);
	const [materialDeductionPct, setMaterialDeductionPct] = useState<number>(0);
	const [baseSalaryRub, setBaseSalaryRub] = useState<number>(0);
	const [activePresetId, setActivePresetId] = useState<string>("therapist_standard");

	const calculation: DoctorPieceRatePayoutResult = useMemo(() => {
		const input: DoctorCategoryPerformanceInput = {
			therapyRevenueKopecks: rublesToNonNegativeKopecks(therapyRub),
			therapyRatePct,
			orthopedicsRevenueKopecks: rublesToNonNegativeKopecks(orthopedicsRub),
			orthopedicsRatePct,
			surgeryRevenueKopecks: rublesToNonNegativeKopecks(surgeryRub),
			surgeryRatePct,
			hygieneRevenueKopecks: rublesToNonNegativeKopecks(hygieneRub),
			hygieneRatePct,
			labOrdersCostKopecks: rublesToNonNegativeKopecks(labCostRub),
			labDeductionPct,
			materialCostKopecks: rublesToNonNegativeKopecks(materialCostRub),
			materialDeductionPct,
			baseShiftSalaryKopecks: rublesToNonNegativeKopecks(baseSalaryRub),
		};
		return calculateDoctorPieceRatePayout(input);
	}, [
		therapyRub, therapyRatePct, orthopedicsRub, orthopedicsRatePct,
		surgeryRub, surgeryRatePct, hygieneRub, hygieneRatePct,
		labCostRub, labDeductionPct, materialCostRub, materialDeductionPct, baseSalaryRub,
	]);

	const handleApplyPreset = (preset: PieceRatePreset) => {
		setActivePresetId(preset.id);
		setTherapyRatePct(preset.therapyRatePct);
		setOrthopedicsRatePct(preset.orthopedicsRatePct);
		setSurgeryRatePct(preset.surgeryRatePct);
		setHygieneRatePct(preset.hygieneRatePct);
		setLabDeductionPct(preset.labDeductionPct);
		setMaterialDeductionPct(preset.materialDeductionPct);
		setBaseSalaryRub(preset.baseShiftSalaryRub);
		setTherapyRub(preset.sampleTherapyRub);
		setOrthopedicsRub(preset.sampleOrthopedicsRub);
		setSurgeryRub(preset.sampleSurgeryRub);
		setHygieneRub(preset.sampleHygieneRub);
		setLabCostRub(preset.sampleLabRub);
		setMaterialCostRub(preset.sampleMaterialRub);
		showToast(`Применён пресет: «${preset.title}»`, "success");
	};

	const handleCopyReport = () => {
		const fmt = (minor: number | bigint) => formatMinorDisplayMoney(minor);
		const reportText = [
			"=== РАСЧЁТ СДЕЛЬНОЙ ОПЛАТЫ ТРУДА ВРАЧА ===",
			`Общая выручка: ${fmt(calculation.totalRevenueKopecks)}`,
			`— Терапия (${therapyRatePct}% от ${fmt(rublesToNonNegativeKopecks(therapyRub))}): ${fmt(calculation.accruedTherapyKopecks)}`,
			`— Ортопедия (${orthopedicsRatePct}% от ${fmt(rublesToNonNegativeKopecks(orthopedicsRub))}): ${fmt(calculation.accruedOrthopedicsKopecks)}`,
			`— Хирургия (${surgeryRatePct}% от ${fmt(rublesToNonNegativeKopecks(surgeryRub))}): ${fmt(calculation.accruedSurgeryKopecks)}`,
			`— Гигиена (${hygieneRatePct}% от ${fmt(rublesToNonNegativeKopecks(hygieneRub))}): ${fmt(calculation.accruedHygieneKopecks)}`,
			`Всего начислено комиссионных: ${fmt(calculation.grossAccruedCommissionKopecks)}`,
			`Удержано ЗТЛ (${labDeductionPct}%): −${fmt(calculation.withheldLabKopecks)}`,
			`Удержано материалов (${materialDeductionPct}%): −${fmt(calculation.withheldMaterialKopecks)}`,
			`Гарантированный оклад / смены: +${fmt(calculation.baseShiftSalaryKopecks)}`,
			"--------------------------------------------------",
			`ИТОГО К ВЫПЛАТЕ ВРАЧУ: ${fmt(calculation.netPayoutKopecks)}`,
			`Маржинальный доход клиники: ${fmt(calculation.totalRevenueKopecks - calculation.netPayoutKopecks)} (${calculation.clinicMarginPct}%)`,
		].join("\n");
		void copyToClinicClipboard(reportText).then((copied) => {
			showToast(
				copied
					? "Ведомость сдельной оплаты скопирована в буфер"
					: "Не удалось скопировать ведомость в буфер",
				copied ? "success" : "warning",
			);
		});
	};

	return {
		therapyRub, setTherapyRub, therapyRatePct, setTherapyRatePct,
		orthopedicsRub, setOrthopedicsRub, orthopedicsRatePct, setOrthopedicsRatePct,
		surgeryRub, setSurgeryRub, surgeryRatePct, setSurgeryRatePct,
		hygieneRub, setHygieneRub, hygieneRatePct, setHygieneRatePct,
		labCostRub, setLabCostRub, labDeductionPct, setLabDeductionPct,
		materialCostRub, setMaterialCostRub, materialDeductionPct, setMaterialDeductionPct,
		baseSalaryRub, setBaseSalaryRub, activePresetId, calculation,
		handleApplyPreset, handleCopyReport,
	};
}
