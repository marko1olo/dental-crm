/**
 * @dental/web/components/orthodontics/AlignerCaseTracker.tsx
 *
 * DENTE Dental CRM — Канонический трекер кейсов элайнеров, 3D-сетапов и рассрочки (Мандаты 8b, 8e, 8am, 8be, 8bm).
 * Включает:
 * 1. Управление жизненным циклом кейса (Ожидает сетап -> Сетап утвержден -> В производстве -> Доставлен -> Ношение -> Ретенция).
 * 2. Контроль шага X из Y, прогресс-бар курса, дни смены, плановые даты.
 * 3. Контроль IPR (межзубной сепарации эмали) и аттачментов по зубам FDI.
 * 4. График финансовой рассрочки строго в копейках (amountKopecks: bigint) через formatKopecksToRub.
 * 5. Ровно 1 Primary CTA ("✓ Выдать следующий шаг" или "+ Утвердить план сетапа").
 * 6. Apple HIG тач-таргеты >= 44x44px, 0px горизонтального скролл-дрифта.
 */

import React, { useMemo, useState } from "react";
import { Smile, CheckCircle2, AlertCircle, Clock, CreditCard, Sparkles, Layers, ShieldCheck, Scissors, ChevronDown, ChevronUp } from "lucide-react";
import { formatKopecksToRub, parseStrictFiniteNumber } from "@dental/shared";
import { countLabel } from "../../lib/russianPlural";
import type { AlignerTrackingState, IprContactItem } from "./orthodonticsCatalogData";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteDateInput } from "../ui/DenteDateInput";
import { DenteSelect } from "../ui/DenteSelect";

export type AlignerCaseStage =
	| "setup_pending"
	| "setup_approved"
	| "manufacturing"
	| "delivered"
	| "active_wear"
	| "retention";

export interface AlignerInstallmentTranche {
	readonly id: string;
	readonly title: string;
	readonly stepRange: string;
	readonly amountKopecks: bigint;
	readonly status: "paid" | "due_today" | "pending";
	readonly dueDateText: string;
}

export interface AlignerCaseTrackerProps {
	readonly tracking: AlignerTrackingState;
	readonly onChange: (updater: (prev: AlignerTrackingState) => AlignerTrackingState) => void;
	readonly onAdvanceStep?: (() => void) | undefined;
	readonly onAddAligner?: (() => void) | undefined;
	readonly onApproveSetup?: (() => void) | undefined;
	readonly caseStage?: AlignerCaseStage | undefined;
	readonly onCaseStageChange?: ((stage: AlignerCaseStage) => void) | undefined;
	readonly customTranches?: readonly AlignerInstallmentTranche[] | undefined;
	readonly totalSetupCostKopecks?: bigint | undefined;
	readonly alignerBrandName?: string | undefined;
	readonly className?: string | undefined;
}

const CASE_STAGES: readonly {
	readonly key: AlignerCaseStage;
	readonly labelRu: string;
	readonly descriptionRu: string;
}[] = [
	{ key: "setup_pending", labelRu: "Ожидает 3D-сетап", descriptionRu: "Сканирование отправлено в лабораторию" },
	{ key: "setup_approved", labelRu: "Сетап утверждён", descriptionRu: "План перемещения зубов согласован врачом" },
	{ key: "manufacturing", labelRu: "В производстве", descriptionRu: "Печать моделей и формовка капп" },
	{ key: "delivered", labelRu: "Доставлен в клинику", descriptionRu: "Комплект капп получен и готов к выдаче" },
	{ key: "active_wear", labelRu: "Активное ношение", descriptionRu: "Пациент проходит курс смены капп" },
	{ key: "retention", labelRu: "Ретенционный период", descriptionRu: "Стабилизация окклюзии ночными ретейнерами" },
];

export const DEFAULT_IPR_CONTACTS: readonly IprContactItem[] = [
	{ contact: "13-12", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
	{ contact: "12-11", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
	{ contact: "11-21", thicknessMm: 0.3, completed: false, code804n: "A16.07.025.001" },
	{ contact: "21-22", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
	{ contact: "22-23", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
	{ contact: "43-42", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
	{ contact: "42-41", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
	{ contact: "41-31", thicknessMm: 0.3, completed: false, code804n: "A16.07.025.001" },
	{ contact: "31-32", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
	{ contact: "32-33", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
];

function readPositiveStep(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.trunc(value)
		: null;
}

export const AlignerCaseTracker: React.FC<AlignerCaseTrackerProps> = ({
	tracking,
	onChange,
	onAdvanceStep,
	onAddAligner,
	onApproveSetup,
	caseStage = "active_wear",
	onCaseStageChange,
	customTranches,
	totalSetupCostKopecks,
	alignerBrandName = "Ортодонтические элайнеры (3D-сетап)",
	className,
}) => {
	const [isIprTableOpen, setIsIprTableOpen] = useState<boolean>(false);
	const currentStep = readPositiveStep(tracking.currentStep);
	const totalSteps = readPositiveStep(tracking.totalSteps);
	const wearDaysPerStep = readPositiveStep(tracking.wearDaysPerStep);
	const issuedSetsCount = readPositiveStep(tracking.issuedSetsCount);
	const progressPercent =
		currentStep !== null && totalSteps !== null
			? Math.min(100, Math.max(0, Math.round((currentStep / totalSteps) * 100)))
			: null;
	const wearDaysSuffix =
		wearDaysPerStep !== null
			? ` · смена раз в ${countLabel(wearDaysPerStep, "день", "дня", "дней")}`
			: "";
	const headerSummaryText =
		currentStep !== null && totalSteps !== null
			? `Шаг ${currentStep} из ${totalSteps}${wearDaysSuffix}`
			: totalSteps !== null
				? `План: ${countLabel(totalSteps, "каппа", "каппы", "капп")} · шаги ещё не выданы${wearDaysSuffix}`
				: currentStep !== null
					? `Шаг ${currentStep} · общее число капп не задано${wearDaysSuffix}`
					: `План капп ещё не задан${wearDaysSuffix}`;

	// График рассрочки оплаты элайнеров (копейка в копейку без float-дрифта)
	const tranches: readonly AlignerInstallmentTranche[] = useMemo(() => {
		if (customTranches && customTranches.length > 0) return customTranches;

		if (totalSetupCostKopecks && totalSetupCostKopecks > 0n && totalSteps !== null) {
			const trancheCount = 4;
			const perTrancheKopecks = totalSetupCostKopecks / BigInt(trancheCount);
			const stepChunk = Math.max(1, Math.ceil(totalSteps / trancheCount));

			return Array.from({ length: trancheCount }, (_, idx) => {
				const startStep = idx * stepChunk + 1;
				const endStep = Math.min(totalSteps, (idx + 1) * stepChunk);
				const isPaid = currentStep !== null && currentStep > endStep;
				const isDue = currentStep !== null && currentStep >= startStep && currentStep <= endStep;

				return {
					id: `tranche_${idx + 1}`,
					title: `Транш ${idx + 1}: Шаги ${startStep}–${endStep}`,
					stepRange: `Шаги ${startStep}–${endStep}`,
					amountKopecks:
						idx === trancheCount - 1
							? totalSetupCostKopecks - perTrancheKopecks * BigInt(trancheCount - 1)
							: perTrancheKopecks,
					status: isPaid ? "paid" : isDue ? "due_today" : "pending",
					dueDateText:
						idx === 0
							? "При утверждении сетапа"
							: idx === 1
							? "При выдаче партии 1"
							: idx === 2
							? "Контрольный осмотр"
							: "Завершение курса",
				};
			});
		}

		return [];
	}, [customTranches, totalSetupCostKopecks, currentStep, totalSteps]);

	const totalKopecks = useMemo(() => {
		return tranches.reduce((acc, t) => acc + t.amountKopecks, 0n);
	}, [tranches]);

	const paidKopecks = useMemo(() => {
		return tranches
			.filter((t) => t.status === "paid")
			.reduce((acc, t) => acc + t.amountKopecks, 0n);
	}, [tranches]);

	return (
		<div
			className={`ortho-card flex flex-col gap-3.5 ${className || ""}`}
			data-testid="aligner-case-tracker"
		>
			{/* 1. Шапка трекера: бренд и статус сетапа */}
			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-8 h-8 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Smile className="w-4 h-4" />
					</div>
					<div>
						<div className="flex items-center gap-2">
							<h4 className="text-sm font-bold text-[var(--ink)]">Студия элайнеров и трекер сетапа</h4>
							<span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]">
								{alignerBrandName}
							</span>
						</div>
						<p className="text-xs text-[var(--ink-muted)]" data-testid="aligner-step-summary">
							{headerSummaryText}
						</p>
					</div>
				</div>

				{/* Primary / Secondary действия по каппам */}
				<div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end">
					{caseStage === "setup_pending" && onApproveSetup && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							data-testid="approve-setup-btn"
							onClick={onApproveSetup}
							leftIcon={<Sparkles className="w-3.5 h-3.5" />}
							className="ortho-touch-button selected"
						>
							Утвердить план сетапа
						</DenteButton>
					)}

					{onAddAligner && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							data-testid="add-aligner-btn"
							onClick={onAddAligner}
							className="ortho-touch-button"
						>
							+ Добавить каппу
						</DenteButton>
					)}

					{onAdvanceStep && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							data-testid="advance-aligner-step-btn"
							onClick={onAdvanceStep}
							className="ortho-touch-button selected"
						>
							✓ Выдать следующий шаг
						</DenteButton>
					)}
				</div>
			</div>

			{/* 2. Сегментный контроль жизненного цикла сетапа */}
			{onCaseStageChange && (
				<div className="flex flex-col gap-1 pt-1">
					<span className="text-xs font-medium text-[var(--ink-muted)]">
						Этап сетапа и производства:
					</span>
					<div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
						{CASE_STAGES.map((st) => {
							const isCurrent = caseStage === st.key;
							return (
								<DenteButton
									key={st.key}
									type="button"
									variant="ghost"
									size="md"
									data-testid={`stage-${st.key}`}
									onClick={() => onCaseStageChange(st.key)}
									className={`min-h-[44px] h-auto p-2 rounded-lg border text-left flex flex-col items-stretch justify-between whitespace-normal ${
										isCurrent
											? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold shadow-xs"
											: "border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)] hover:bg-[var(--paper)]"
									}`}
								>
									<span className="text-xs font-bold leading-tight">{st.labelRu}</span>
									<span className="text-[9px] text-[var(--ink-muted)] leading-none line-clamp-1 font-normal">
										{st.descriptionRu}
									</span>
								</DenteButton>
							);
						})}
					</div>
				</div>
			)}

			{/* 3. Прогресс-бар курса */}
			<div className="flex flex-col gap-1 pt-1">
				<div className="flex items-center justify-between text-xs">
					<span className="text-[11px] font-medium text-[var(--ink-muted)]">Прогресс активного курса:</span>
					<span
						className={`text-[11px] font-bold ${progressPercent !== null ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
						data-testid="aligner-progress-percent"
					>
						{progressPercent !== null ? `${progressPercent}%` : "—"}
					</span>
				</div>
				<div className="ortho-aligner-progress-bar">
					<div className="ortho-aligner-progress-fill" style={{ width: `${progressPercent ?? 0}%` }} />
				</div>
			</div>

			{/* 4. Параметры плана, выдачи, плановая дата, IPR и аттачменты */}
			<div className="grid grid-cols-2 gap-2 pt-1 text-xs">
				<div className="p-2.5 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between min-h-[56px]">
					<label htmlFor="tracker-total-steps-input" className="text-[10px] text-[var(--ink-muted)] font-medium">Всего капп в плане</label>
					<div className="flex items-center gap-1.5 mt-0.5">
						<DenteInput
							id="tracker-total-steps-input"
							data-testid="aligner-total-steps-input"
							type="number"
							min={1}
							max={100}
							placeholder="—"
							value={totalSteps !== null ? totalSteps : ""}
							onChange={(e) => {
								if (e.target.value.trim() === "") {
									onChange((prev) => ({ ...prev, totalSteps: 0 }));
									return;
								}
								const parsed = parseStrictFiniteNumber(e.target.value);
								if (parsed === null || parsed < 1 || parsed > 100) return;
								const val = Math.trunc(parsed);
								onChange((prev) => ({ ...prev, totalSteps: val }));
							}}
							containerClassName="!w-16 shrink-0"
							className="!h-7 !px-1.5 !py-0.5 text-xs font-bold text-center"
						/>
						<span className="text-xs text-[var(--ink-muted)] font-medium">капп</span>
					</div>
				</div>

				<div className="p-2.5 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between min-h-[56px]">
					<label htmlFor="tracker-wear-days-input" className="text-[10px] text-[var(--ink-muted)] font-medium">Дней на каппу</label>
					<div className="flex items-center gap-1.5 mt-0.5">
						<DenteInput
							id="tracker-wear-days-input"
							data-testid="aligner-wear-days-input"
							type="number"
							min={3}
							max={30}
							placeholder="—"
							value={wearDaysPerStep !== null ? wearDaysPerStep : ""}
							onChange={(e) => {
								if (e.target.value.trim() === "") {
									onChange((prev) => ({ ...prev, wearDaysPerStep: 0 }));
									return;
								}
								const parsed = parseStrictFiniteNumber(e.target.value);
								if (parsed === null || parsed < 1 || parsed > 30) return;
								const val = Math.trunc(parsed);
								onChange((prev) => ({ ...prev, wearDaysPerStep: val }));
							}}
							containerClassName="!w-16 shrink-0"
							className="!h-7 !px-1.5 !py-0.5 text-xs font-bold text-center"
						/>
						<span className="text-xs text-[var(--ink-muted)] font-medium">дн. (3–30)</span>
					</div>
				</div>
			</div>

			<div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
				<div className="p-2.5 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between min-h-[56px]">
					<label htmlFor="tracker-issued-sets-input" className="text-[10px] text-[var(--ink-muted)] font-medium">Выдано на руки</label>
					<div className="flex items-center gap-1.5 mt-0.5">
						<DenteInput
							id="tracker-issued-sets-input"
							data-testid="aligner-issued-sets-input"
							type="number"
							min={1}
							max={totalSteps ?? undefined}
							placeholder="—"
							value={issuedSetsCount !== null ? issuedSetsCount : ""}
							onChange={(e) => {
								if (e.target.value.trim() === "") {
									onChange((prev) => ({ ...prev, issuedSetsCount: 0 }));
									return;
								}
								const parsed = parseStrictFiniteNumber(e.target.value);
								if (parsed === null || parsed < 1) return;
								const truncated = Math.trunc(parsed);
								const val = totalSteps !== null ? Math.min(totalSteps, truncated) : truncated;
								onChange((prev) => ({ ...prev, issuedSetsCount: val }));
							}}
							containerClassName="!w-16 shrink-0"
							className="ortho-issued-sets-input !h-7 !px-1.5 !py-0.5 text-xs font-bold text-center"
						/>
						<span className="text-xs text-[var(--ink-muted)] font-medium">компл.</span>
					</div>
				</div>

				<div className="p-2.5 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between min-h-[56px]">
					<label htmlFor="tracker-next-date-input" className="text-[10px] text-[var(--ink-muted)] font-medium">Следующий визит</label>
					<DenteDateInput
						id="tracker-next-date-input"
						data-testid="next-aligner-date-input"
						value={tracking.nextPlannedDate ?? ""}
						onChange={(val) => {
							onChange((prev) => ({ ...prev, nextPlannedDate: val }));
						}}
						className="!h-7 !px-1.5 text-xs font-bold bg-transparent mt-0.5"
					/>
				</div>

				<div className="flex flex-col gap-1">
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						data-testid="toggle-ipr-btn"
						onClick={() => {
							onChange((prev) => {
								const nextVal = !prev.iprCompleted;
								const curContacts = prev.iprContacts || DEFAULT_IPR_CONTACTS;
								const nextContacts = curContacts.map((c) => ({ ...c, completed: nextVal }));
								return {
									...prev,
									iprCompleted: nextVal,
									iprContacts: nextContacts,
								};
							});
						}}
						className={`p-2.5 h-auto rounded-xl border text-left flex flex-col items-stretch justify-between min-h-[56px] whitespace-normal ${
							tracking.iprCompleted
								? "bg-[var(--teal-surface)] border-[var(--primary)] text-[var(--primary-text)]"
								: "bg-[var(--paper-strong)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--paper)]"
						}`}
					>
						<span className="text-[10px] text-[var(--ink-muted)] font-medium">Сепарация (IPR)</span>
						<span className="text-xs font-bold flex items-center justify-between w-full">
							<span>{tracking.iprCompleted ? "Выполнена ✓" : "Не требуется"}</span>
							<span className="text-[10px] px-1 py-0.5 rounded bg-[var(--paper)] text-[var(--ink-muted)] font-normal border border-[var(--line)]">изменить</span>
						</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						data-testid="toggle-ipr-table-btn"
						onClick={() => setIsIprTableOpen((v) => !v)}
						leftIcon={<Scissors className="w-3 h-3" />}
						rightIcon={isIprTableOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
						className="h-auto min-h-0 px-1 py-0.5 text-[10px] text-[var(--primary-text)] hover:underline hover:bg-transparent border-0 gap-1"
					>
						{isIprTableOpen ? "Скрыть карту IPR" : "Карта контактов IPR"}
					</DenteButton>
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					data-testid="toggle-attachments-btn"
					onClick={() => onChange((prev) => ({ ...prev, attachmentsVerified: !prev.attachmentsVerified }))}
					className={`p-2.5 h-auto rounded-xl border text-left flex flex-col items-stretch justify-between min-h-[56px] whitespace-normal ${
						tracking.attachmentsVerified
							? "bg-[var(--teal-surface)] border-[var(--primary)] text-[var(--primary-text)]"
							: "bg-[var(--paper-strong)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--paper)]"
					}`}
				>
					<span className="text-[10px] text-[var(--ink-muted)] font-medium">Аттачменты</span>
					<span className="text-xs font-bold flex items-center justify-between w-full">
						<span>{tracking.attachmentsVerified ? "В норме ✓" : "Требуется осмотр"}</span>
						<span className="text-[10px] px-1 py-0.5 rounded bg-[var(--paper)] text-[var(--ink-muted)] font-normal border border-[var(--line)]">изменить</span>
					</span>
				</DenteButton>
			</div>

			{/* 4.1 Клиническая таблица межзубной сепарации эмали (IPR) */}
			{(isIprTableOpen || tracking.iprCompleted) && (
				<div data-testid="ipr-contacts-matrix" className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-2.5">
					<div className="flex items-center justify-between flex-wrap gap-2">
						<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
							<Scissors className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							<span>Клиническая карта межзубной сепарации (IPR)</span>
							<span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)]">до 0.5 мм</span>
						</div>
						<div className="flex items-center gap-1.5">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									const curContacts = tracking.iprContacts || DEFAULT_IPR_CONTACTS;
									const nextContacts = curContacts.map((c) => ({ ...c, completed: true }));
									onChange((prev) => ({ ...prev, iprCompleted: true, iprContacts: nextContacts }));
								}}
								className="h-auto min-h-0 px-2 py-1 text-[10px] font-semibold rounded bg-[var(--teal-soft)] text-[var(--primary-text)] hover:bg-[var(--primary)] hover:text-[var(--primary-fg)] border-0"
							>
								✓ Выполнить все
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									const curContacts = tracking.iprContacts || DEFAULT_IPR_CONTACTS;
									const nextContacts = curContacts.map((c) => ({ ...c, completed: false }));
									onChange((prev) => ({ ...prev, iprCompleted: false, iprContacts: nextContacts }));
								}}
								className="h-auto min-h-0 px-2 py-1 text-[10px] font-semibold rounded text-[var(--ink-muted)] hover:text-[var(--ink)]"
							>
								Сбросить
							</DenteButton>
						</div>
					</div>

					{/* Верхняя челюсть */}
					<div className="flex flex-col gap-1">
						<span className="text-[10px] font-semibold text-[var(--ink-muted)]">Верхняя челюсть (13–23):</span>
						<div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
							{(tracking.iprContacts || DEFAULT_IPR_CONTACTS).slice(0, 5).map((item) => {
								return (
									<div
										key={item.contact}
										className={`p-2 rounded-lg border text-xs flex flex-col justify-between gap-1 transition-all ${
											item.completed
												? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)]"
												: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
										}`}
									>
										<div className="flex items-center justify-between">
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => {
													const cur = tracking.iprContacts || DEFAULT_IPR_CONTACTS;
													const next = cur.map((c) => (c.contact === item.contact ? { ...c, completed: !c.completed } : c));
													const anyComp = next.some((c) => c.completed);
													onChange((prev) => ({ ...prev, iprContacts: next, iprCompleted: anyComp }));
												}}
												className="h-auto min-h-0 px-0 py-0 font-bold gap-1 hover:underline bg-transparent hover:bg-transparent border-0"
											>
												<span className={`w-3.5 h-3.5 rounded-sm border flex items-center justify-center text-[9px] ${item.completed ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)]" : "border-[var(--line)] bg-[var(--paper-soft)]"}`}>
													{item.completed && "✓"}
												</span>
												<span>{item.contact}</span>
											</DenteButton>
										</div>
										<div className="flex items-center gap-1 pt-0.5">
											<span className="text-[10px] text-[var(--ink-muted)] shrink-0">Толщина:</span>
											<DenteSelect
												ariaLabel={`Толщина сепарации ${item.contact}`}
												value={String(item.thicknessMm)}
												options={[0.1, 0.2, 0.3, 0.4, 0.5].map((v) => ({
													value: String(v),
													label: `${v} мм`,
												}))}
												onChange={(rawVal) => {
													const val = parseStrictFiniteNumber(rawVal);
													if (val === null || val <= 0 || val > 0.5) return;
													const cur = tracking.iprContacts || DEFAULT_IPR_CONTACTS;
													const next = cur.map((c) => (c.contact === item.contact ? { ...c, thicknessMm: val } : c));
													onChange((prev) => ({ ...prev, iprContacts: next }));
												}}
												className="!h-7 !px-1.5 text-[11px] font-bold flex-1 min-w-0"
											/>
										</div>
									</div>
								);
							})}
						</div>
					</div>

					{/* Нижняя челюсть */}
					<div className="flex flex-col gap-1 pt-1">
						<span className="text-[10px] font-semibold text-[var(--ink-muted)]">Нижняя челюсть (43–33):</span>
						<div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
							{(tracking.iprContacts || DEFAULT_IPR_CONTACTS).slice(5, 10).map((item) => {
								return (
									<div
										key={item.contact}
										className={`p-2 rounded-lg border text-xs flex flex-col justify-between gap-1 transition-all ${
											item.completed
												? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)]"
												: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
										}`}
									>
										<div className="flex items-center justify-between">
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => {
													const cur = tracking.iprContacts || DEFAULT_IPR_CONTACTS;
													const next = cur.map((c) => (c.contact === item.contact ? { ...c, completed: !c.completed } : c));
													const anyComp = next.some((c) => c.completed);
													onChange((prev) => ({ ...prev, iprContacts: next, iprCompleted: anyComp }));
												}}
												className="h-auto min-h-0 px-0 py-0 font-bold gap-1 hover:underline bg-transparent hover:bg-transparent border-0"
											>
												<span className={`w-3.5 h-3.5 rounded-sm border flex items-center justify-center text-[9px] ${item.completed ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)]" : "border-[var(--line)] bg-[var(--paper-soft)]"}`}>
													{item.completed && "✓"}
												</span>
												<span>{item.contact}</span>
											</DenteButton>
										</div>
										<div className="flex items-center gap-1 pt-0.5">
											<span className="text-[10px] text-[var(--ink-muted)] shrink-0">Толщина:</span>
											<DenteSelect
												ariaLabel={`Толщина сепарации ${item.contact}`}
												value={String(item.thicknessMm)}
												options={[0.1, 0.2, 0.3, 0.4, 0.5].map((v) => ({
													value: String(v),
													label: `${v} мм`,
												}))}
												onChange={(rawVal) => {
													const val = parseStrictFiniteNumber(rawVal);
													if (val === null || val <= 0 || val > 0.5) return;
													const cur = tracking.iprContacts || DEFAULT_IPR_CONTACTS;
													const next = cur.map((c) => (c.contact === item.contact ? { ...c, thicknessMm: val } : c));
													onChange((prev) => ({ ...prev, iprContacts: next }));
												}}
												className="!h-7 !px-1.5 text-[11px] font-bold flex-1 min-w-0"
											/>
										</div>
									</div>
								);
							})}
						</div>
					</div>
				</div>
			)}

			{/* 5. График рассрочки оплаты элайнеров (копейка в копейку) */}
			<div className="pt-2 border-t border-[var(--line)] flex flex-col gap-2">
				<div className="flex items-center justify-between">
					<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
						<CreditCard className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						<span>График рассрочки оплаты элайнеров</span>
					</div>
					{tranches.length > 0 && (
						<div className="text-[11px] text-[var(--ink-muted)]">
							Оплачено: <strong className="text-[var(--primary-text)]">{formatKopecksToRub(paidKopecks)}</strong> из {formatKopecksToRub(totalKopecks)}
						</div>
					)}
				</div>

				{tranches.length === 0 ? (
					<div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)] flex items-center gap-2.5">
						<Clock className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<span>График платежей формируется на основе утверждённого плана лечения и сметы сетапа</span>
					</div>
				) : (
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
						{tranches.map((t) => {
							const isPaid = t.status === "paid";
							const isDue = t.status === "due_today";

							return (
								<div
									key={t.id}
									className={`p-2.5 rounded-xl border flex flex-col justify-between gap-1.5 min-h-[72px] text-xs transition-colors ${
										isPaid
											? "bg-[var(--success-soft)] border-[var(--success-line)]"
											: isDue
											? "bg-[var(--warning-soft)] border-[var(--warning-line)]"
											: "bg-[var(--paper-strong)] border-[var(--line)] text-[var(--ink-muted)]"
									}`}
								>
									<div className="flex items-center justify-between gap-1">
										<span className="font-semibold text-[var(--ink)] truncate">{t.stepRange}</span>
										{isPaid ? (
											<span className="text-[10px] font-bold text-[var(--success-ink)] flex items-center gap-0.5">
												<CheckCircle2 className="w-3 h-3" /> Оплачено
											</span>
										) : isDue ? (
											<span className="text-[10px] font-bold text-[var(--warning-ink)] flex items-center gap-0.5">
												<AlertCircle className="w-3 h-3" /> К оплате
											</span>
										) : (
											<span className="text-[10px] text-[var(--ink-muted)] flex items-center gap-0.5">
												<Clock className="w-3 h-3" /> План
											</span>
										)}
									</div>

									<div className="flex flex-col gap-0.5 mt-1">
										<span className="dente-money text-sm font-sans tracking-tight tabular-nums font-extrabold text-[var(--ink)]">
											{formatKopecksToRub(t.amountKopecks)}
										</span>
										<span className="text-[10px] text-[var(--ink-muted)] leading-tight">{t.dueDateText}</span>
									</div>
								</div>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
};

export default AlignerCaseTracker;
