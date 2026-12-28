import { isValidFdiToothNumber, parseStrictInteger } from "@dental/shared";
import React, { useState, useMemo, useCallback, useEffect } from "react";
import { Activity, BarChart2, ChevronDown, ChevronUp, Loader2, Save } from "lucide-react";
import type { EmkSectionProps } from "./EmkTypes";
import { clientLogger } from "../../../services/logging/clientLogger";
import { EmkPerioSummary } from "./EmkPerioSummary";
import { EmkPerioMeasurements } from "./EmkPerioMeasurements";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import {
	fetchPatientPeriodontogramApi,
	fetchVisitPerioApi,
	saveVisitPerioApi,
} from "../../../services/visitApi";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EmkPerioSectionProps extends EmkSectionProps {
	readonly onOpenPerioModal?: (() => void) | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
}

/**
 * EmkPerioSection — Пародонтологический скрининг, экспресс-индексы гигиены (OHI-S)
 * и авто-формирование плана лечения (кюретаж A16.07.011 + профгигиена A16.07.051).
 *
 * Декомпозирован по Мандатам 8b и 8e на:
 * - EmkPerioSummary.tsx (1-клик норма, OHI-S в 3 клика, профгигиена) <= 300 строк
 * - EmkPerioMeasurements.tsx (скрининг патологии, карманы, BOP, кюретаж) <= 300 строк
 *
 * Мандаты:
 * - Мандат 8e (Автономия врача): физиологическая норма в 1 клик по умолчанию
 * - Чистый язык: никакой сырой «Формы 043/у» в UI, только «Пародонтологический скрининг»
 * - Эргономика: кнопки в стиле UI_STANDARDS, тач-таргеты >= 44px
 * - Мандат 8b: строго <= 300 строк
 * - Мандат 8d/8zq (Реактивная гидратация и SSOT): двухсторонняя синхронизация со студией пародонтограммы
 */
function extractPerioTeethStats(teeth?: unknown[]): { maxDepth: number; anyBop: boolean } {
	let maxDepth = 2;
	let anyBop = false;
	if (!Array.isArray(teeth)) return { maxDepth, anyBop };

	const siteKeys = [
		"distoBuccal", "midBuccal", "mesioBuccal", "distoLingual", "midLingual", "mesioLingual",
		"distobuccal", "midbuccal", "mesiobuccal", "distolingual", "midlingual", "mesiolingual",
	];

	for (const t of teeth) {
		if (!isPlainRecord(t)) continue;

		for (const key of siteKeys) {
			const s = t[key];
			if (isPlainRecord(s)) {
				const depth = Number(s.probingDepthMm ?? s.probing_depth_mm ?? 0);
				if (depth > maxDepth) maxDepth = depth;
				if (s.bleedingOnProbing ?? s.bleeding_on_probing) anyBop = true;
			}
		}

		if (Array.isArray(t.sites)) {
			for (const site of t.sites) {
				if (!isPlainRecord(site)) continue;
				const depth = Number(site.probingDepthMm ?? site.probing_depth_mm ?? 0);
				if (depth > maxDepth) maxDepth = depth;
				if (site.bleedingOnProbing ?? site.bleeding_on_probing) anyBop = true;
			}
		}
	}
	return { maxDepth, anyBop };
}

export function EmkPerioSection({
	visitNoteForm, updateVisitNoteField, isLocked = false, activeTooth = null,
	onOpenPerioModal, patientId, patientName,
}: EmkPerioSectionProps) {
	const [isExpanded, setIsExpanded] = useState<boolean>(true);
	const [perioStatus, setPerioStatus] = useState<
		"healthy" | "gingivitis" | "periodontitis_mild" | "periodontitis_moderate" | "periodontitis_severe" | "custom"
	>("healthy");
	const [hygieneLevel, setHygieneLevel] = useState<"good" | "fair" | "poor" | null>(null);

	const defaultActiveTooth = useMemo<number | null>(() => {
		const parsed = parseStrictInteger(activeTooth);
		return parsed !== null && isValidFdiToothNumber(parsed) ? parsed : null;
	}, [activeTooth]);

	const [selectedTeeth, setSelectedTeeth] = useState<number[]>(() =>
		defaultActiveTooth !== null ? [defaultActiveTooth] : [],
	);
	const [pocketDepthMm, setPocketDepthMm] = useState<number>(4);
	const [hasBop, setHasBop] = useState<boolean>(true);
	const [mobilityLevel, setMobilityLevel] = useState<0 | 1 | 2 | 3>(0);
	const [isSavingPerio, setIsSavingPerio] = useState<boolean>(false);

	const effectivePatientId = patientId?.trim() || (typeof visitNoteForm?.patientId === "string" ? visitNoteForm.patientId.trim() : "");
	const rawVisitPatientName = isPlainRecord(visitNoteForm) ? visitNoteForm.patientName : undefined;
	const effectivePatientName = patientName?.trim() || (typeof rawVisitPatientName === "string" ? rawVisitPatientName.trim() : "");
	const effectiveVisitId = typeof visitNoteForm?.visitId === "string" && visitNoteForm.visitId.trim() ? visitNoteForm.visitId.trim() : undefined;
	const hasValidVisitUuid = Boolean(effectiveVisitId && UUID_PATTERN.test(effectiveVisitId));

	const buildPerioPayload = useCallback(
		(overrideDepth?: number, overrideBop?: boolean) => {
			const depthVal = Math.max(0, Math.min(15, Math.round(overrideDepth ?? pocketDepthMm)));
			const bopVal = overrideBop ?? hasBop;
			const validTeeth = selectedTeeth.filter((n) => isValidFdiToothNumber(n));
			const targetTeeth =
				validTeeth.length > 0
					? validTeeth
					: defaultActiveTooth !== null
						? [defaultActiveTooth]
						: [];
			return {
				teeth: targetTeeth.map((toothNumber) => ({
					toothNumber,
					isPresent: true,
					mobility: mobilityLevel,
				})),
				sites: targetTeeth.map((toothNumber) => ({
					toothNumber,
					siteCode: "V",
					probingDepthMm: depthVal,
					bleedingOnProbing: bopVal,
				})),
				notes: `Статус: ${perioStatus}${hygieneLevel ? `, гигиена: ${hygieneLevel}` : ""}`,
				status: "draft" as const,
			};
		},
		[pocketDepthMm, hasBop, selectedTeeth, defaultActiveTooth, mobilityLevel, perioStatus, hygieneLevel],
	);

	const persistVisitPerio = useCallback(
		async (notifySuccess: boolean, overrideDepth?: number, overrideBop?: boolean) => {
			if (!effectiveVisitId || !UUID_PATTERN.test(effectiveVisitId)) return;
			setIsSavingPerio(true);
			try {
				await saveVisitPerioApi(
					effectiveVisitId,
					buildPerioPayload(overrideDepth, overrideBop),
				);
				if (notifySuccess) {
					showToast("Пародонтологический скрининг сохранён в приём", "success", 2500);
				}
			} catch (err) {
				clientLogger.warn("Не удалось сохранить пародонтограмму приёма", err, {
					module: "EmkPerioSection",
					visitId: effectiveVisitId,
				});
				showToast(
					err instanceof Error && err.message
						? err.message
						: "Не удалось сохранить пародонтограмму. Повторите попытку.",
					"error",
					3500,
				);
			} finally {
				setIsSavingPerio(false);
			}
		},
		[effectiveVisitId, buildPerioPayload],
	);

	// Загрузка последнего среза пародонта для приёма/пациента (SSOT)
	useEffect(() => {
		if (!effectivePatientId && !hasValidVisitUuid) return;
		let isMounted = true;
		const controller = new AbortController();

		const applySnapshotRecord = (data: Record<string, unknown>) => {
			const ind = isPlainRecord(data.indices) ? data.indices : {};
			const sum = isPlainRecord(data.summary) ? data.summary : {};
			const deepPockets = Number(ind.deep_pockets_count ?? ind.deepPocketsCount ?? sum.deepPocketsCount ?? 0);
			const bopVal = Number(ind.bop_pct ?? ind.bopPercent ?? sum.bleedingSitesCount ?? 0);
			const { maxDepth, anyBop } = extractPerioTeethStats(Array.isArray(data.teeth) ? data.teeth : undefined);
			setPocketDepthMm(maxDepth);
			setHasBop(anyBop);
			if (deepPockets > 0 || maxDepth >= 5) setPerioStatus("periodontitis_moderate");
			else if (maxDepth >= 4) setPerioStatus("periodontitis_mild");
			else if (bopVal > 0 || anyBop) setPerioStatus("gingivitis");
			else setPerioStatus("healthy");
		};

		const isAbortError = (err: unknown): boolean =>
			controller.signal.aborted ||
			(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError");

		async function loadLatestSnapshot() {
			try {
				let resolvedRecord: Record<string, unknown> | null = null;
				if (effectiveVisitId && UUID_PATTERN.test(effectiveVisitId)) {
					try {
						const visitPerio = await fetchVisitPerioApi(effectiveVisitId, {
							signal: controller.signal,
						});
						if (controller.signal.aborted || !isMounted) return;
						if (isPlainRecord(visitPerio.data)) {
							resolvedRecord = visitPerio.data;
						}
					} catch (visitErr: unknown) {
						if (isAbortError(visitErr)) return;
						clientLogger.warn("Не удалось загрузить пародонтограмму приёма, проверяем карту пациента", visitErr, {
							module: "EmkPerioSection",
							visitId: effectiveVisitId,
						});
					}
				}
				if (!resolvedRecord && effectivePatientId) {
					if (!isMounted || controller.signal.aborted) return;
					const data = await fetchPatientPeriodontogramApi(effectivePatientId, {
						signal: controller.signal,
					});
					if (isPlainRecord(data)) {
						resolvedRecord = data;
					}
				}
				if (isMounted && !controller.signal.aborted && resolvedRecord) {
					applySnapshotRecord(resolvedRecord);
				}
			} catch (fetchErr: unknown) {
				if (isAbortError(fetchErr)) return;
				clientLogger.warn("Failed to load periodontal snapshot, checking cache", fetchErr, { module: "EmkPerioSection" });
				try {
					const cached = effectivePatientId
						? localStorage.getItem(`dente_perio_cache_${effectivePatientId}`)
						: null;
					if (cached && isMounted && !controller.signal.aborted) {
						const parsed: unknown = JSON.parse(cached);
						const parsedTeeth = isPlainRecord(parsed) && Array.isArray(parsed.teeth) ? parsed.teeth : undefined;
						const { maxDepth, anyBop } = extractPerioTeethStats(parsedTeeth);
						setPocketDepthMm(maxDepth);
						setHasBop(anyBop);
						if (maxDepth >= 5) setPerioStatus("periodontitis_moderate");
						else if (maxDepth >= 4) setPerioStatus("periodontitis_mild");
						else if (anyBop) setPerioStatus("gingivitis");
						else setPerioStatus("healthy");
					}
				} catch (cacheErr) {
					clientLogger.warn("Failed to read periodontal snapshot cache fallback", cacheErr, { module: "EmkPerioSection" });
				}
			}
		}
		void loadLatestSnapshot();
		return () => {
			isMounted = false;
			controller.abort();
		};
	}, [effectivePatientId, effectiveVisitId, hasValidVisitUuid]);

	// Слушатель сохранения в подробной модалке (PerioStudioModal)
	useEffect(() => {
		return onClinicEvent("perio:snapshot-saved", (rawDetail) => {
			if (!isPlainRecord(rawDetail)) return;
			const savedPatientId = typeof rawDetail.patientId === "string" ? rawDetail.patientId : undefined;
			if (savedPatientId && effectivePatientId && savedPatientId !== effectivePatientId) return;
			const teeth = Array.isArray(rawDetail.teeth) ? rawDetail.teeth : undefined;
			const { maxDepth, anyBop } = extractPerioTeethStats(teeth);
			const summaryObj = isPlainRecord(rawDetail.summary) ? rawDetail.summary : undefined;
			const deepPockets = Number(summaryObj?.deepPocketsCount ?? 0);
			const bopVal = Number(summaryObj?.bleedingSitesCount ?? 0);
			if (deepPockets > 0 || maxDepth >= 5) setPerioStatus("periodontitis_moderate");
			else if (maxDepth >= 4) setPerioStatus("periodontitis_mild");
			else if (bopVal > 0 || anyBop) setPerioStatus("gingivitis");
			else setPerioStatus("healthy");
			if (teeth && teeth.length > 0) {
				setPocketDepthMm(maxDepth);
				setHasBop(anyBop);
			}
		});
	}, [effectivePatientId]);

	// Слушатель применения скрининга из EmkPerioMeasurements
	useEffect(() => {
		return onClinicEvent("perio:measurements-applied", (rawDetail) => {
			if (!isPlainRecord(rawDetail)) return;
			const affectedRecords = rawDetail.affectedRecords;
			const depth = typeof rawDetail.pocketDepthMm === "number" ? rawDetail.pocketDepthMm : undefined;
			const bop = typeof rawDetail.hasBop === "boolean" ? rawDetail.hasBop : undefined;
			if (depth !== undefined) setPocketDepthMm(depth);
			if (bop !== undefined) setHasBop(bop);
			if (effectivePatientId) {
				try {
					localStorage.setItem(`dente_perio_draft_v2_${effectivePatientId}`, JSON.stringify({
						patientId: effectivePatientId, visitId: effectiveVisitId, updatedAt: new Date().toISOString(),
						affectedRecords, pocketDepthMm: depth, hasBop: bop,
					}));
				} catch (storageErr) {
					clientLogger.warn("Failed to persist periodontal screening to localStorage", storageErr, { module: "EmkPerioSection" });
				}
			}
			if (hasValidVisitUuid) {
				void persistVisitPerio(false, depth, bop);
			}
		});
	}, [effectivePatientId, effectiveVisitId, hasValidVisitUuid, persistVisitPerio]);

	const handleOpenModal = useCallback(() => {
		if (onOpenPerioModal) {
			onOpenPerioModal();
		} else if (typeof window !== "undefined") {
			useModalOrchestratorStore.getState().openStudio({ kind: "perio" });
		}
	}, [onOpenPerioModal, effectivePatientId, effectivePatientName, effectiveVisitId, defaultActiveTooth]);

	return (
		<div
			className="w-full min-w-0 bg-[var(--paper)] border border-[var(--line)] rounded-xl p-3 sm:p-4 shadow-2xs my-2 transition-all"
			data-testid="emk-perio-section"
		>
			{/* Верхняя строка тулбара */}
			<div className="flex items-center justify-between pb-2 mb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-2 min-w-0">
					<div className="w-7 h-7 rounded-lg bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center shrink-0">
						<Activity size={16} />
					</div>
					<div>
						<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] m-0 leading-tight">
							Пародонтологический скрининг и гигиена полости рта
						</h4>
						<p className="text-[11px] text-[var(--ink-muted)] m-0 hidden sm:block">
							физиологическая норма, индексы OHI-S и скрининг пародонтита
						</p>
					</div>
				</div>

				<div className="flex items-center gap-1.5 shrink-0">
					{hasValidVisitUuid && !isLocked && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void persistVisitPerio(true)}
							disabled={isSavingPerio}
							className="secondary-button bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] font-semibold"
							title="Сохранить результаты пародонтологического скрининга в приём"
							data-testid="emk-perio-save-visit-btn"
							leftIcon={
								isSavingPerio ? (
									<Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
								) : (
									<Save className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
								)
							}
						>
							<span className="hidden sm:inline">Сохранить скрининг</span>
						</DenteButton>
					)}

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleOpenModal}
						className="secondary-button bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] font-semibold"
						title="Открыть подробную пародонтограмму (6 точек на зуб)"
						data-testid="emk-perio-open-chart-btn"
						leftIcon={<BarChart2 className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
					>
						<span className="hidden sm:inline">Подробная карта</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsExpanded((prev) => !prev)}
						className="w-8 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
						title={isExpanded ? "Свернуть блок" : "Развернуть блок"}
						aria-label="Свернуть/развернуть пародонтологический блок"
					>
						{isExpanded ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
					</DenteButton>
				</div>
			</div>

			{isExpanded && (
				<div className="space-y-3.5 animate-in fade-in duration-150">
					{/* РАЗДЕЛ 1: Сводка, норма в 1 клик, гигиена OHI-S */}
					<EmkPerioSummary
						visitNoteForm={visitNoteForm} updateVisitNoteField={updateVisitNoteField}
						isLocked={isLocked} activeTooth={activeTooth} perioStatus={perioStatus}
						setPerioStatus={setPerioStatus} hygieneLevel={hygieneLevel} setHygieneLevel={setHygieneLevel}
						setHasBop={setHasBop} setMobilityLevel={setMobilityLevel}
					/>

					{/* РАЗДЕЛ 2: Скрининг патологии и авто-план лечения */}
					<EmkPerioMeasurements
						visitNoteForm={visitNoteForm} updateVisitNoteField={updateVisitNoteField}
						isLocked={isLocked} activeTooth={activeTooth} selectedTeeth={selectedTeeth}
						setSelectedTeeth={setSelectedTeeth} pocketDepthMm={pocketDepthMm}
						setPocketDepthMm={setPocketDepthMm} hasBop={hasBop} setHasBop={setHasBop}
						mobilityLevel={mobilityLevel} setMobilityLevel={setMobilityLevel} setPerioStatus={setPerioStatus}
					/>
				</div>
			)}
		</div>
	);
}

export { EmkPerioSummary } from "./EmkPerioSummary";
export { EmkPerioMeasurements } from "./EmkPerioMeasurements";
export default EmkPerioSection;

