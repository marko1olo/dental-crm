/**
 * CopilotVisitClinicalDigest.tsx — Клинический дайджест визита и реактивная гидратация состояния для Копайлота DENTE.
 * Мандаты:
 * - Мандат 8e: Автономия врача, отсутствие блокировок, быстрые сценарии.
 * - Мандат 8am: Строго 1 Primary CTA на видимый контекст.
 * - Мандат 8wy: Честный продакшн, чтение реального состояния одонтограммы из useVisitStore и одонтограммы пациента.
 * - Apple HIG: Сенсорные таргеты >= 44px на мобильных, плотные 36px на десктопе, аккуратная типографика без капслока.
 */

import { formatKopecksToRub, kopecksToRubles } from "@dental/shared";
import React, { useMemo, useState, useEffect } from "react";
import { Sparkles, CheckCircle2, Activity, Receipt, FileText, Zap } from "lucide-react";
import { useVisitStore } from "../../store/visitStore";
import { showToast } from "../GlobalToast";
import { loadStoredTeethData } from "../odontogram/odontogramStorage";
import type { ToothState } from "../../store/visit/types";
import {
	type FindingItem,
	normalizeToothStateKey,
	TOOTH_STATE_NAMES,
} from "./clinicalDigestConstants";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { DenteButton } from "../ui/index.js";

export { normalizeToothStateKey, TOOTH_STATE_NAMES };
export type { FindingItem };

interface CopilotVisitClinicalDigestProps {
	activeTooth?: number | null | undefined;
	patientId?: string | null | undefined;
	onSendMessage: (prompt: string) => void;
	showEmptyStateIfNoFindings?: boolean;
}

function formatTeethCountRu(count: number): string {
	const mod100 = Math.abs(count) % 100;
	const mod10 = Math.abs(count) % 10;
	if (mod100 >= 11 && mod100 <= 14) return `${count} зубов`;
	if (mod10 === 1) return `${count} зуб`;
	if (mod10 >= 2 && mod10 <= 4) return `${count} зуба`;
	return `${count} зубов`;
}

export const CopilotVisitClinicalDigest: React.FC<CopilotVisitClinicalDigestProps> = ({
	activeTooth,
	patientId,
	onSendMessage,
	showEmptyStateIfNoFindings = true,
}) => {
	const storeToothStates = useVisitStore((s) => s.visitToothStateByCode);
	const storeToothRecords = useVisitStore((s) => s.visitToothRecordsByCode);
	const storeActiveTooth = useVisitStore((s) => s.activeToothNumber);

	// Поддержка реактивного хука и прямого снимка getState() (включая SSR и тесты)
	const visitToothStateByCode =
		storeToothStates && Object.keys(storeToothStates).length > 0
			? storeToothStates
			: useVisitStore.getState().visitToothStateByCode;
	const visitToothRecordsByCode =
		storeToothRecords && Object.keys(storeToothRecords).length > 0
			? storeToothRecords
			: useVisitStore.getState().visitToothRecordsByCode;
	const effectiveTooth =
		activeTooth ??
		storeActiveTooth ??
		useVisitStore.getState().activeToothNumber ??
		null;

	const [digestVersion, setDigestVersion] = useState(0);

	// Реактивная подписка на обновления одонтограммы из любых источников
	useEffect(() => {
		if (typeof window === "undefined") return;
		const onUpdate = () => setDigestVersion((v) => v + 1);
		const unsubClinicEv_0 = onClinicEvent("odontogram:update", () => { onUpdate(); });
		const unsubClinicEv_1 = onClinicEvent("odontogram:update-tooth", () => { onUpdate(); });
		return () => {
			unsubClinicEv_0();
			unsubClinicEv_1();
		};
	}, []);

	// Извлекаем все активные находки осмотра из одонтограммы пациента и useVisitStore
	const findings: FindingItem[] = useMemo(() => {
		const map = new Map<number, FindingItem>();

		// 1. Читаем постоянное состояние одонтограммы пациента (если задан patientId)
		if (patientId) {
			const stored = loadStoredTeethData(patientId);
			if (stored && Array.isArray(stored)) {
				for (const t of stored) {
					if (!t || !t.toothNumber) continue;
					const st = String(t.state || "");
					const normKey = normalizeToothStateKey(st);
					if (normKey === "healthy" || normKey === "idle" || normKey === "0" || normKey === "") continue;

					const meta = TOOTH_STATE_NAMES[normKey] || {
						title: `Статус: ${st}`,
						icd10: "",
						treatment: "",
						priceKopecks: 0,
					};

					map.set(t.toothNumber, {
						tooth: t.toothNumber,
						state: normKey as ToothState,
						stateTitle: meta.title,
						icd10: meta.icd10,
						diagnosisLabel: meta.icd10 ? `${meta.title} (${meta.icd10})` : meta.title,
						treatmentSummary: meta.treatment,
						priceKopecks: meta.priceKopecks,
					});
				}
			}
		}

		// 2. Накладываем оперативное состояние визита из useVisitStore
		for (const [codeStr, state] of Object.entries(visitToothStateByCode)) {
			if (!state) continue;
			const normKey = normalizeToothStateKey(state);
			const toothNum = parseInt(codeStr, 10);
			if (Number.isNaN(toothNum)) continue;

			if (normKey === "healthy" || normKey === "idle") {
				map.delete(toothNum);
				continue;
			}

			const meta = TOOTH_STATE_NAMES[normKey] || {
				title: `Статус: ${state}`,
				icd10: "",
				treatment: "",
				priceKopecks: 0,
			};
			const rec = visitToothRecordsByCode[codeStr];
			const resolvedDiagnosis = rec?.diagnosis || meta.title;
			const resolvedIcd10 = rec?.diagnosisIcd10 || meta.icd10;

			map.set(toothNum, {
				tooth: toothNum,
				state: normKey as ToothState,
				stateTitle: resolvedDiagnosis,
				icd10: resolvedIcd10,
				diagnosisLabel: resolvedIcd10 ? `${resolvedDiagnosis} (${resolvedIcd10})` : resolvedDiagnosis,
				treatmentSummary: rec?.treatmentPlan || meta.treatment,
				priceKopecks: meta.priceKopecks,
			});
		}

		return Array.from(map.values()).sort((a, b) => a.tooth - b.tooth);
	}, [visitToothStateByCode, visitToothRecordsByCode, patientId, digestVersion]);

	// Комплексное применение по всем найденным зубам (Пакетное оформление, Мандат 8e)
	const handleBatchApplyAllTeeth = () => {
		if (findings.length === 0) return;

		// 1. Отправляем события обновления дневника приёма для каждого зуба
		for (const f of findings) {
			emitClinicEvent("soap:apply-protocol", {
						tooth: f.tooth,
						toothNumber: f.tooth,
						state: f.state,
						diagnosis: f.diagnosisLabel,
						diagnosisIcd10: f.icd10,
						treatmentPlan: f.treatmentSummary,
						finding: {
							toothNumber: f.tooth,
							state: f.state,
							icd10Override: f.icd10,
						},
					});
		}

		// 2. Диспатчим добавление услуг в смету / кассу по всем зубам с ценой > 0
		const billableServices = findings
			.filter((f) => f.priceKopecks > 0)
			.map((f) => ({
				code: `srv-${f.tooth}-${f.state}`,
				name: `Лечение зуба ${f.tooth}: ${f.stateTitle}`,
				toothNumber: f.tooth,
				toothCode: String(f.tooth),
				priceKopecks: f.priceKopecks,
				price: kopecksToRubles(f.priceKopecks),
				unitPriceRub: kopecksToRubles(f.priceKopecks),
			}));

		if (billableServices.length > 0) {
			emitClinicEvent("billing:add-services-to-invoice", {
						patientId: patientId || undefined,
						toothNumber: findings[0]?.tooth,
						services: billableServices,
						items: billableServices,
					});
		}

		// 3. Отправляем в чат Копайлота структурированный отчет
		const summaryText = `Подготовлен черновик приёма (${formatTeethCountRu(findings.length)}: ${findings.map((f) => f.tooth).join(", ")}). Проверьте дневник и смету перед сохранением.`;
		onSendMessage(summaryText);
		showToast(`Черновик передан в форму приёма (${formatTeethCountRu(findings.length)})`, "info");
	};

	// Вставка протокола в дневник приёма
	const handleApplySoapOnly = () => {
		for (const f of findings) {
			emitClinicEvent("soap:apply-protocol", {
						tooth: f.tooth,
						toothNumber: f.tooth,
						state: f.state,
						diagnosis: f.diagnosisLabel,
						diagnosisIcd10: f.icd10,
						treatmentPlan: f.treatmentSummary,
					});
		}
		showToast(`Черновик дневника передан (${formatTeethCountRu(findings.length)})`, "info");
	};

	// Вставка позиций в смету
	const handleApplyInvoiceOnly = () => {
		const billableServices = findings
			.filter((f) => f.priceKopecks > 0)
			.map((f) => ({
				code: `srv-${f.tooth}-${f.state}`,
				name: `Лечение зуба ${f.tooth}: ${f.stateTitle}`,
				toothNumber: f.tooth,
				toothCode: String(f.tooth),
				priceKopecks: f.priceKopecks,
				price: kopecksToRubles(f.priceKopecks),
				unitPriceRub: kopecksToRubles(f.priceKopecks),
			}));

		if (billableServices.length > 0) {
			emitClinicEvent("billing:add-services-to-invoice", {
						patientId: patientId || undefined,
						toothNumber: findings[0]?.tooth,
						services: billableServices,
						items: billableServices,
					});
			showToast(`Услуги переданы в смету (${billableServices.length})`, "info");
		}
	};

	// СЦЕНАРИЙ А: Врач расставил зубы на одонтограмме (2 и более зубов)
	if (findings.length >= 2) {
		const totalEstimatedKopecks = findings.reduce((acc, f) => acc + f.priceKopecks, 0);

		return (
			<div className="copilot-visit-digest-batch p-4 rounded-2xl bg-[var(--paper-soft,#f4f7f6)] border border-[var(--primary)]/25 space-y-3.5" data-testid="copilot-batch-visit-digest">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<div className="w-7 h-7 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
							<Activity size={15} />
						</div>
						<div>
							<h4 className="text-xs font-bold text-[var(--ink)] m-0">Результаты осмотра визита</h4>
							<p className="text-xs text-[var(--muted)] m-0">{`На одонтограмме отмечено ${formatTeethCountRu(findings.length)}`}</p>
						</div>
					</div>
					{totalEstimatedKopecks > 0 && (
						<span className="px-2 py-0.5 rounded-md text-xs font-bold bg-[var(--paper)] text-[var(--primary-text)] border border-[var(--line)] dente-money">
							{`~${formatKopecksToRub(totalEstimatedKopecks)}`}
						</span>
					)}
				</div>

				{/* Список найденных патологий */}
				<div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
					{findings.map((f) => (
						<div key={f.tooth} className="p-2 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between text-xs gap-2">
							<div className="flex items-center gap-2 min-w-0">
								<span className="w-6 h-6 rounded-md bg-[var(--primary-soft)] text-[var(--primary-text)] font-bold text-xs flex items-center justify-center shrink-0">
									{f.tooth}
								</span>
								<div className="min-w-0">
									<div className="font-semibold text-[var(--ink)] truncate">{f.stateTitle}</div>
									<div className="text-xs text-[var(--muted)] truncate">{f.treatmentSummary}</div>
								</div>
							</div>
							<span className="text-xs font-mono font-medium text-[var(--muted)] shrink-0">
								{f.icd10}
							</span>
						</div>
					))}
				</div>

				{/* Ровно 1 Primary CTA кнопка и вторичные нейтральные действия */}
				<div className="space-y-2 pt-1">
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						fullWidth
						onClick={handleBatchApplyAllTeeth}
						className="copilot-primary-cta"
						data-testid="copilot-batch-apply-btn"
						leftIcon={<Zap size={15} />}
					>
						Добавить в дневник и смету
					</DenteButton>

					<div className="grid grid-cols-2 gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							fullWidth
							onClick={handleApplySoapOnly}
							leftIcon={<FileText size={13} className="text-[var(--primary-text)] shrink-0" />}
						>
							Только в дневник
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							fullWidth
							onClick={handleApplyInvoiceOnly}
							leftIcon={<Receipt size={13} className="text-[var(--primary-text)] shrink-0" />}
						>
							Только в смету
						</DenteButton>
					</div>
				</div>
			</div>
		);
	}

	// СЦЕНАРИЙ Б: Отмечен ровно 1 зуб (или выбран конкретный зуб с известной патологией)
	const singleFinding = findings.length === 1 ? findings[0] : (effectiveTooth ? findings.find((f) => f.tooth === effectiveTooth) : null);
	if (singleFinding) {
		const f = singleFinding;
		return (
			<div className="copilot-visit-digest-single p-4 rounded-2xl bg-[var(--paper-soft,#f4f7f6)] border border-[var(--primary)]/25 space-y-3" data-testid="copilot-single-tooth-digest">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<div className="w-8 h-8 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] font-bold text-sm flex items-center justify-center shrink-0">
							{f.tooth}
						</div>
						<div>
							<h4 className="text-xs font-bold text-[var(--ink)] m-0">{f.stateTitle}</h4>
							<p className="text-xs text-[var(--muted)] m-0">{f.icd10 ? `Диагноз МКБ-10: ${f.icd10}` : "Диагноз не указан"}</p>
						</div>
					</div>
					{f.priceKopecks > 0 && (
						<span className="px-2 py-0.5 rounded-md text-xs font-bold bg-[var(--paper)] text-[var(--primary-text)] border border-[var(--line)] dente-money">
							{`~${formatKopecksToRub(f.priceKopecks)}`}
						</span>
					)}
				</div>

				{f.treatmentSummary && (
					<div className="p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-xs space-y-1">
						<div className="text-xs text-[var(--muted)]">Предлагаемый план лечения:</div>
						<div className="font-medium text-[var(--ink)] leading-snug">{f.treatmentSummary}</div>
					</div>
				)}

				<div className="space-y-2 pt-1">
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						fullWidth
						onClick={() => {
							emitClinicEvent("soap:apply-protocol", {
										tooth: f.tooth,
										toothNumber: f.tooth,
										state: f.state,
										diagnosis: f.diagnosisLabel,
										diagnosisIcd10: f.icd10,
										treatmentPlan: f.treatmentSummary,
									});
							if (f.priceKopecks > 0) {
								emitClinicEvent("billing:add-services-to-invoice", {
											patientId: patientId || undefined,
											toothNumber: f.tooth,
											services: [{ code: `srv-${f.tooth}`, name: `Лечение зуба ${f.tooth}: ${f.stateTitle}`, toothNumber: f.tooth, priceKopecks: f.priceKopecks, price: kopecksToRubles(f.priceKopecks) }],
										});
							}
							onSendMessage(`Черновик для зуба ${f.tooth}: ${f.stateTitle}${f.icd10 ? ` (${f.icd10})` : ""} передан в форму приёма.`);
							showToast(`Зуб ${f.tooth}: черновик передан в форму приёма`, "info");
						}}
						className="copilot-primary-cta"
						leftIcon={<Zap size={15} />}
					>
						Добавить в дневник и смету
					</DenteButton>

					<div className="grid grid-cols-2 gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							fullWidth
							onClick={() => onSendMessage(`Сформируй протокол приёма для зуба ${f.tooth}: ${f.stateTitle}`)}
							leftIcon={<FileText size={13} className="text-[var(--primary-text)] shrink-0" />}
						>
							Дневник приёма
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							fullWidth
							onClick={() => onSendMessage(`Сформируй смету на лечение зуба ${f.tooth}`)}
							leftIcon={<Receipt size={13} className="text-[var(--primary-text)] shrink-0" />}
						>
							Смета лечения
						</DenteButton>
					</div>
				</div>
			</div>
		);
	}

	// Если находок нет и показ пустого состояния отключен (например, внутри идущего чата)
	if (!showEmptyStateIfNoFindings) {
		return null;
	}

	// СЦЕНАРИЙ В: Чистая одонтограмма (ничего еще не отмечено, пациент только сел)
	return (
		<div className="copilot-visit-digest-empty flex flex-col items-center justify-center text-center py-4 px-2 h-full" data-testid="copilot-dialog-empty-state">
			<div className="w-10 h-10 rounded-2xl bg-[var(--primary-soft)] border border-[var(--primary)]/25 flex items-center justify-center text-[var(--primary-text)] mb-2 shrink-0">
				<Sparkles size={20} />
			</div>
			<h3 className="text-sm font-bold text-[var(--ink)] m-0">Ассистент готов к задаче</h3>
			<p className="text-xs text-[var(--muted)] max-w-[340px] mt-1 mb-3 leading-relaxed text-balance">
				Задайте вопрос или начните диктовку — либо выберите готовый шаблон ниже.
			</p>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-[440px]" data-testid="copilot-empty-starters">
				{[
					{
						id: "st-norm",
						label: effectiveTooth ? `Норма: зуб ${effectiveTooth}` : "Полная норма: все зубы здоровы",
						prompt: effectiveTooth
							? `Зафиксируй зуб ${effectiveTooth}: норма, интактный, без патологии`
							: "Осмотр полости рта: зубы интактны, кариозных поражений нет, слизистая бледно-розовая, норма",
						icon: <CheckCircle2 size={13} className="text-[var(--success)] shrink-0" />,
					},
					{
						id: "st-caries",
						label: effectiveTooth ? `Протокол: кариес зуба ${effectiveTooth}` : "Протокол: кариес дентина",
						prompt: effectiveTooth
							? `Зафиксируй кариес дентина зуба ${effectiveTooth}, препарирование полости и светоотверждаемый нанокомпозит`
							: "Клинический протокол СтАР: лечение кариеса дентина светоотверждаемым композитом",
						icon: <Activity size={13} className="text-[var(--primary-text)] shrink-0" />,
					},
					{
						id: "st-consult",
						label: "Первичный осмотр и КПУ",
						prompt: "Первичный консультативный осмотр полости рта, определение индекса КПУ и составление плана лечения",
						icon: <FileText size={13} className="text-[var(--primary-text)] shrink-0" />,
					},
					{
						id: "st-hygiene",
						label: "Профгигиена: ультразвук и чистка",
						prompt: "Профессиональная гигиена полости рта: снятие зубных отложений ультразвуком, воздушно-абразивная чистка, полировка пастой",
						icon: <Sparkles size={13} className="text-[var(--primary-text)] shrink-0" />,
					},
				].map((s) => (
					<DenteButton
						key={s.id}
						type="button"
						variant="secondary"
						size="md"
						onClick={() => onSendMessage(s.prompt)}
						className="h-auto max-md:h-auto min-h-[44px] py-2.5 px-3 justify-start text-left bg-[var(--paper-soft)]"
						leftIcon={s.icon}
					>
						<span className="whitespace-normal leading-tight">{s.label}</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
};

export default CopilotVisitClinicalDigest;
