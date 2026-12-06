/**
 * ToothDrawerPerioAccordion.tsx — Сквозная связь одонтограммы с пародонтологией (Мандаты 8e, 8am).
 * Отображение глубины карманов (мм), степени подвижности (0..III) и кровоточивости BOP для выбранного зуба.
 * Автономные 1-клик нормы и перенос в дневник приёма.
 */

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Activity, ChevronDown, ChevronUp, ExternalLink, FileText, Check } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { useVisitStore } from "../../../store/visitStore";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isPlainRecord, readApiErrorMessage } from "../../../lib/apiResponseHandler";
import type { WarmAccordionSection } from "./toothDrawerTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";

export interface ToothDrawerPerioAccordionProps {
	readonly toothNumber: number;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly activeSection: WarmAccordionSection;
	readonly toggleSection: (section: WarmAccordionSection) => void;
	readonly onInsertToProtocol?: ((text: string) => void) | undefined;
	readonly onOpenPerio?: ((toothNumber: number) => void) | undefined;
}

const DEPTH_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

interface PerioCachedSite {
	toothNumber?: number | undefined;
	siteCode?: string | undefined;
	probingDepthMm?: number | undefined;
	gingivalMarginMm?: number | undefined;
	bleedingOnProbing?: boolean | undefined;
	calculus?: boolean | undefined;
	plaque?: boolean | undefined;
	suppuration?: boolean | undefined;
}

interface PerioCachedTooth {
	toothNumber?: number | undefined;
	mobility?: 0 | 1 | 2 | 3 | undefined;
	furcation?: number | undefined;
	furcationBuccal?: string | undefined;
	furcationLingual?: string | undefined;
	isImplant?: boolean | undefined;
	isMissing?: boolean | undefined;
	distoBuccal?: PerioCachedSite | undefined;
	midBuccal?: PerioCachedSite | undefined;
	mesioBuccal?: PerioCachedSite | undefined;
	distoLingual?: PerioCachedSite | undefined;
	midLingual?: PerioCachedSite | undefined;
	mesioLingual?: PerioCachedSite | undefined;
	sites?: PerioCachedSite[] | undefined;
}

function isMobilityLevel(value: unknown): value is 0 | 1 | 2 | 3 {
	return value === 0 || value === 1 || value === 2 || value === 3;
}

function parsePerioSite(raw: unknown): PerioCachedSite | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		toothNumber: typeof raw.toothNumber === "number" ? raw.toothNumber : undefined,
		siteCode: typeof raw.siteCode === "string" ? raw.siteCode : undefined,
		probingDepthMm: typeof raw.probingDepthMm === "number" ? raw.probingDepthMm : undefined,
		gingivalMarginMm: typeof raw.gingivalMarginMm === "number" ? raw.gingivalMarginMm : undefined,
		bleedingOnProbing: typeof raw.bleedingOnProbing === "boolean" ? raw.bleedingOnProbing : undefined,
		calculus: typeof raw.calculus === "boolean" ? raw.calculus : undefined,
		plaque: typeof raw.plaque === "boolean" ? raw.plaque : undefined,
		suppuration: typeof raw.suppuration === "boolean" ? raw.suppuration : undefined,
	};
}

function parsePerioSitesArray(raw: unknown): PerioCachedSite[] {
	if (!Array.isArray(raw)) return [];
	const result: PerioCachedSite[] = [];
	for (const item of raw) {
		const site = parsePerioSite(item);
		if (site) result.push(site);
	}
	return result;
}

function parsePerioTooth(raw: unknown): PerioCachedTooth | null {
	if (!isPlainRecord(raw)) return null;
	return {
		toothNumber: typeof raw.toothNumber === "number" ? raw.toothNumber : undefined,
		mobility: isMobilityLevel(raw.mobility) ? raw.mobility : undefined,
		furcation: typeof raw.furcation === "number" ? raw.furcation : undefined,
		furcationBuccal: typeof raw.furcationBuccal === "string" ? raw.furcationBuccal : undefined,
		furcationLingual: typeof raw.furcationLingual === "string" ? raw.furcationLingual : undefined,
		isImplant: typeof raw.isImplant === "boolean" ? raw.isImplant : undefined,
		isMissing: typeof raw.isMissing === "boolean" ? raw.isMissing : undefined,
		distoBuccal: parsePerioSite(raw.distoBuccal),
		midBuccal: parsePerioSite(raw.midBuccal),
		mesioBuccal: parsePerioSite(raw.mesioBuccal),
		distoLingual: parsePerioSite(raw.distoLingual),
		midLingual: parsePerioSite(raw.midLingual),
		mesioLingual: parsePerioSite(raw.mesioLingual),
		sites: Array.isArray(raw.sites) ? parsePerioSitesArray(raw.sites) : undefined,
	};
}

function readPerioCachePayload(patientId: string): { root: Record<string, unknown>; teeth: unknown[]; globalSites: PerioCachedSite[] } | null {
	try {
		const raw = localStorage.getItem(`dente_perio_cache_${patientId.trim()}`);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (!isPlainRecord(parsed)) return null;
		return {
			root: parsed,
			teeth: Array.isArray(parsed.teeth) ? [...parsed.teeth] : [],
			globalSites: parsePerioSitesArray(parsed.sites),
		};
	} catch (err: unknown) {
		clientLogger.warn("[ToothDrawerPerioAccordion] Failed to parse local perio cache", err, {
			module: "ToothDrawerPerioAccordion",
		});
		return null;
	}
}
const MOBILITY_OPTIONS = [
	{ level: 0 as const, label: "0 (Норма)", desc: "Физиологическая" },
	{ level: 1 as const, label: "I ст.", desc: "Вестибуло-оральная < 1 мм" },
	{ level: 2 as const, label: "II ст.", desc: "Вестибуло-оральная + медио-дистальная > 1 мм" },
	{ level: 3 as const, label: "III ст.", desc: "Подвижность во всех плоскостях" },
] as const;

export const ToothDrawerPerioAccordion: React.FC<ToothDrawerPerioAccordionProps> = ({
	toothNumber,
	patientId,
	patientName,
	activeSection,
	toggleSection,
	onInsertToProtocol,
	onOpenPerio,
}) => {
	const isExpanded = activeSection === "perio";

	const [probingDepth, setProbingDepth] = useState<number>(2);
	const [mobility, setMobility] = useState<0 | 1 | 2 | 3>(0);
	const [hasBop, setHasBop] = useState<boolean>(false);
	const [hasCalculus, setHasCalculus] = useState<boolean>(false);

	// Чтение кэшированного статуса пародонта для активного зуба
	useEffect(() => {
		if (!patientId?.trim()) {
			setProbingDepth(2);
			setMobility(0);
			setHasBop(false);
			setHasCalculus(false);
			return;
		}

		const cachePayload = readPerioCachePayload(patientId);
		if (!cachePayload) return;

		const rawMatch = cachePayload.teeth.find(
			(t) => isPlainRecord(t) && t.toothNumber === toothNumber,
		);
		const match = parsePerioTooth(rawMatch);
		if (!match) return;

		if (match.mobility !== undefined) {
			setMobility(match.mobility);
		}
		// Гидратация кэша SEPA: если match.distoBuccal равен undefined, маппим из массива сайтов SEPA (siteCode: "DV", etc.)
		const sepaSites: PerioCachedSite[] = match.sites
			? match.sites
			: cachePayload.globalSites.filter((s) => s.toothNumber === toothNumber);
		const perioSites = [
			match.distoBuccal,
			match.midBuccal,
			match.mesioBuccal,
			match.distoLingual,
			match.midLingual,
			match.mesioLingual,
		];
		const sites = perioSites.some((s) => s !== undefined) ? perioSites : sepaSites;

		const depths = sites.map((s) => s?.probingDepthMm).filter((d): d is number => typeof d === "number");
		if (depths.length > 0) {
			setProbingDepth(Math.max(...depths));
		}
		const anyBop = sites.some((s) => Boolean(s?.bleedingOnProbing));
		setHasBop(anyBop);
		const anyCalc = sites.some((s) => Boolean(s?.calculus));
		setHasCalculus(anyCalc);
	}, [toothNumber, patientId]);

	// Сохранение обновлений пародонта в локальный кэш и бэкенд
	const persistPerioChange = useCallback(
		(newDepth: number, newMobility: 0 | 1 | 2 | 3, newBop: boolean, newCalc: boolean) => {
			if (!patientId?.trim()) return;
			const cacheKey = `dente_perio_cache_${patientId.trim()}`;
			const prevPayload = readPerioCachePayload(patientId);
			const existingRoot = prevPayload?.root ?? {};
			const teethList = prevPayload?.teeth ?? [];
			const idx = teethList.findIndex((t) => isPlainRecord(t) && t.toothNumber === toothNumber);
			const existingTooth = idx >= 0 ? parsePerioTooth(teethList[idx]) : null;
			const preservedFurcation = typeof existingTooth?.furcation === "number" ? existingTooth.furcation : 0;
			const isImplant = Boolean(existingTooth?.isImplant);
			const isMissing = Boolean(existingTooth?.isMissing);

			const findSepaSite = (code: string): PerioCachedSite | undefined =>
				existingTooth?.sites?.find((s) => s.siteCode === code);

			const updateSite = (existingSite: PerioCachedSite | undefined, sepaCode?: string) => {
				const sepaMatch = sepaCode ? findSepaSite(sepaCode) : undefined;
				const gm = existingSite?.gingivalMarginMm ?? sepaMatch?.gingivalMarginMm;
				const prevGm = typeof gm === "number" ? gm : 0;
				const plaque = existingSite?.plaque ?? sepaMatch?.plaque ?? newBop;
				const supp = existingSite?.suppuration ?? sepaMatch?.suppuration ?? false;
				return {
					probingDepthMm: newDepth,
					gingivalMarginMm: prevGm,
					bleedingOnProbing: newBop,
					calculus: newCalc,
					plaque,
					suppuration: supp,
					calMm: newDepth + prevGm,
				};
			};

			const updatedTooth = {
				toothNumber,
				isMissing,
				isImplant,
				mobility: newMobility,
				furcation: preservedFurcation,
				distoBuccal: updateSite(existingTooth?.distoBuccal, "DV"),
				midBuccal: updateSite(existingTooth?.midBuccal, "V"),
				mesioBuccal: updateSite(existingTooth?.mesioBuccal, "MV"),
				distoLingual: updateSite(existingTooth?.distoLingual, "DL"),
				midLingual: updateSite(existingTooth?.midLingual, "L"),
				mesioLingual: updateSite(existingTooth?.mesioLingual, "ML"),
				sites: [
					{ toothNumber, siteCode: "DV", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
					{ toothNumber, siteCode: "V", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
					{ toothNumber, siteCode: "MV", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
					{ toothNumber, siteCode: "DL", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
					{ toothNumber, siteCode: "L", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
					{ toothNumber, siteCode: "ML", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
				],
			};

			if (idx >= 0) {
				teethList[idx] = updatedTooth;
			} else {
				teethList.push(updatedTooth);
			}

			try {
				localStorage.setItem(cacheKey, JSON.stringify({ ...existingRoot, teeth: teethList, savedAt: new Date().toISOString() }));
			} catch (storageErr: unknown) {
				clientLogger.warn("[ToothDrawerPerioAccordion] Failed to write local perio cache", storageErr, {
					module: "ToothDrawerPerioAccordion",
				});
			}

			// Тихое сохранение в бэкенд (Мандат 8aa)
			const furcGrade = preservedFurcation;
			const furcStr = furcGrade > 0 ? (furcGrade === 1 ? "I" : furcGrade === 2 ? "II" : "III") : "0";
			const furcationB = existingTooth?.furcationBuccal ?? furcStr;
			const furcationL = existingTooth?.furcationLingual ?? furcStr;

			void fetch(`/api/periodontogram/${encodeURIComponent(patientId.trim())}`, {
				method: "POST",
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": crypto.randomUUID(),
				}),
				body: JSON.stringify({
					teeth: [{ toothNumber, isPresent: true, isImplant, mobility: newMobility, furcationBuccal: furcationB, furcationLingual: furcationL }],
					sites: [
						{ toothNumber, siteCode: "DV", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
						{ toothNumber, siteCode: "V", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
						{ toothNumber, siteCode: "MV", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
						{ toothNumber, siteCode: "DL", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
						{ toothNumber, siteCode: "L", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
						{ toothNumber, siteCode: "ML", probingDepthMm: newDepth, bleedingOnProbing: newBop, calculus: newCalc },
					],
				}),
			})
				.then(async (res) => {
					if (!res.ok) {
						const msg = await readApiErrorMessage(res, "Ошибка сохранения статуса пародонта");
						showToast(msg, "error");
					}
				})
				.catch((err: unknown) => {
					clientLogger.warn("[ToothDrawerPerioAccordion] Network error saving perio status", err, {
						module: "ToothDrawerPerioAccordion",
					});
					showToast(err instanceof Error ? err.message : "Ошибка сети при сохранении пародонта", "error");
				});
		},
		[toothNumber, patientId],
	);

	const handleDepthSelect = useCallback(
		(depth: number) => {
			setProbingDepth(depth);
			persistPerioChange(depth, mobility, hasBop, hasCalculus);
		},
		[mobility, hasBop, hasCalculus, persistPerioChange],
	);

	const handleMobilitySelect = useCallback(
		(lvl: 0 | 1 | 2 | 3) => {
			setMobility(lvl);
			persistPerioChange(probingDepth, lvl, hasBop, hasCalculus);
		},
		[probingDepth, hasBop, hasCalculus, persistPerioChange],
	);

	const handleToggleBop = useCallback(() => {
		const next = !hasBop;
		setHasBop(next);
		persistPerioChange(probingDepth, mobility, next, hasCalculus);
	}, [hasBop, probingDepth, mobility, hasCalculus, persistPerioChange]);

	const handleSetNorm = useCallback(() => {
		setProbingDepth(2);
		setMobility(0);
		setHasBop(false);
		setHasCalculus(false);
		persistPerioChange(2, 0, false, false);
		showToast(`✓ Зуб #${toothNumber}: пародонт в физиологической норме (2 мм, 0 ст.)`, "success");
	}, [toothNumber, persistPerioChange]);

	const clinicalNoteText = useMemo(() => {
		const bopStr = hasBop ? "BOP+ (кровоточивость при зондировании)" : "BOP- (кровоточивости нет)";
		const mobStr = mobility > 0 ? `подвижность ${mobility} степени` : "подвижность отсутствует (физиологическая)";
		const calcStr = hasCalculus ? ", поддесневой зубной камень" : "";
		return `Пародонтальный статус зуба #${toothNumber}: зубодесневой карман ${probingDepth} мм, ${mobStr}, ${bopStr}${calcStr}.`;
	}, [toothNumber, probingDepth, mobility, hasBop, hasCalculus]);

	const handleInsertToDiary = useCallback(() => {
		if (onInsertToProtocol) onInsertToProtocol(clinicalNoteText);
		try {
			useVisitStore.getState().setVisitNoteForm((prev) => {
				const existing = prev.objectiveStatus?.trim() || "";
				return {
					...prev,
					objectiveStatus: existing ? `${existing}\n\n${clinicalNoteText}` : clinicalNoteText,
				};
			});
		} catch (visitStoreErr: unknown) {
			clientLogger.warn("[ToothDrawerPerioAccordion] Failed to update visitStore objectiveStatus", visitStoreErr, {
				module: "ToothDrawerPerioAccordion",
			});
		}
		if (typeof window !== "undefined") {
			emitClinicEvent("soap:apply-protocol", { statusLocalis: clinicalNoteText, objectiveStatus: clinicalNoteText, mode: "smart_append" });
		}
		showToast(`✓ Пародонтальный статус зуба #${toothNumber} перенесён в дневник`, "success");
	}, [clinicalNoteText, onInsertToProtocol, toothNumber]);

	const handleOpenStudio = useCallback(() => {
		if (onOpenPerio) {
			onOpenPerio(toothNumber);
		} else if (typeof window !== "undefined") {
			useModalOrchestratorStore.getState().openStudio({ kind: "perio" });
		}
	}, [onOpenPerio, toothNumber, patientId, patientName]);

	const depthCategory = probingDepth <= 3 ? "norm" : probingDepth <= 5 ? "moderate" : "severe";

	return (
		<section className="dente-accordion-item" data-testid="tooth-perio-accordion">
			<button
				type="button"
				onClick={() => toggleSection("perio")}
				className={`dente-accordion-trigger ${isExpanded ? "expanded" : ""}`}
				data-testid="tooth-perio-accordion-trigger"
			>
				<div className="trigger-left min-w-0 flex-1">
					<div className="flex items-center gap-2 min-w-0">
						<Activity size={16} className="shrink-0 text-[var(--primary)]" />
						<span className="trigger-title truncate font-semibold text-xs text-[var(--ink)]">4. Пародонтология</span>
					</div>
					<span className="trigger-summary text-[11px] font-semibold pl-6 block sm:inline sm:pl-2">
						Карман: <strong className={depthCategory === "norm" ? "text-emerald-600 dark:text-emerald-400" : depthCategory === "moderate" ? "text-amber-600 dark:text-amber-400" : "text-rose-600 dark:text-rose-400"}>{probingDepth} мм</strong>
						{" • "}
						Подв: <strong className={mobility === 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>{mobility === 0 ? "0" : `${mobility} ст.`}</strong>
						{hasBop && <span className="ml-1 text-rose-500 font-bold">• BOP+</span>}
					</span>
				</div>
				<div className="trigger-right shrink-0">
					{isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
				</div>
			</button>

			{isExpanded && (
				<div className="dente-accordion-content animate-in p-3 space-y-3 bg-[var(--paper)] text-[var(--ink)]">
					{/* Индикатор глубины зубодесневого кармана */}
					<div className="space-y-1.5" data-testid="perio-probing-depth-section">
						<div className="flex items-center justify-between text-xs">
							<span className="font-bold text-[var(--ink)]">Глубина зондирования (зубодесневой карман):</span>
							<span className={`font-mono font-bold px-2 py-0.5 rounded text-xs ${probingDepth <= 3 ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20" : probingDepth <= 5 ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20" : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"}`}>
								{probingDepth} мм ({probingDepth <= 3 ? "Норма" : probingDepth <= 5 ? "Средний карман" : "Глубокий карман"})
							</span>
						</div>
						<div className="grid grid-cols-9 gap-1">
							{DEPTH_OPTIONS.map((d) => (
								<button
									key={d}
									type="button"
									onClick={() => handleDepthSelect(d)}
									className={`min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-bold font-mono transition-all border cursor-pointer ${probingDepth === d ? "bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs" : "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--primary)]"}`}
									data-testid={`perio-depth-btn-${d}`}
								>
									{d}
								</button>
							))}
						</div>
					</div>

					{/* Степень патологической подвижности зуба */}
					<div className="space-y-1.5" data-testid="perio-mobility-section">
						<div className="flex items-center justify-between text-xs">
							<span className="font-bold text-[var(--ink)]">Подвижность зуба (шкала Энтина):</span>
							<span className="text-[11px] text-[var(--muted)]">{MOBILITY_OPTIONS.find((m) => m.level === mobility)?.desc}</span>
						</div>
						<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
							{MOBILITY_OPTIONS.map((m) => (
								<button
									key={m.level}
									type="button"
									onClick={() => handleMobilitySelect(m.level)}
									className={`min-h-[44px] sm:min-h-[36px] px-2 rounded-lg text-xs font-semibold transition-all border cursor-pointer ${mobility === m.level ? "bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs" : "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--primary)]"}`}
									data-testid={`perio-mobility-btn-${m.level}`}
									title={m.desc}
								>
									{m.label}
								</button>
							))}
						</div>
					</div>

					{/* Кровоточивость BOP и зубной камень */}
					<div className="flex items-center gap-2 flex-wrap pt-1">
						<button
							type="button"
							onClick={handleToggleBop}
							className={`min-h-[44px] sm:min-h-[36px] h-9 px-3 rounded-lg text-xs font-semibold border transition-all cursor-pointer inline-flex items-center gap-1.5 ${hasBop ? "bg-rose-500 text-white border-rose-500 shadow-xs" : "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--line-strong)]"}`}
							data-testid="perio-bop-toggle-btn"
						>
							<span className="w-2 h-2 rounded-full bg-current" />
							{hasBop ? "Кровоточивость BOP: Да (+)" : "Кровоточивость BOP: Нет (-)"}
						</button>

						<button
							type="button"
							onClick={() => {
								const next = !hasCalculus;
								setHasCalculus(next);
								persistPerioChange(probingDepth, mobility, hasBop, next);
							}}
							className={`min-h-[44px] sm:min-h-[36px] h-9 px-3 rounded-lg text-xs font-semibold border transition-all cursor-pointer inline-flex items-center gap-1.5 ${hasCalculus ? "bg-amber-500 text-white border-amber-500 shadow-xs" : "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--line-strong)]"}`}
							data-testid="perio-calculus-toggle-btn"
						>
							{hasCalculus ? "Зубной камень (+)" : "Зубной камень (-)"}
						</button>

						<button
							type="button"
							onClick={handleSetNorm}
							className="min-h-[44px] sm:min-h-[36px] h-9 px-3 rounded-lg text-xs font-semibold bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] transition-colors cursor-pointer ml-auto"
							data-testid="perio-set-norm-btn"
							title="Установить норму (2 мм, 0 ст., без кровоточивости)"
						>
							<Check size={14} className="inline mr-1 text-emerald-600" />
							Норма
						</button>
					</div>

					{/* Действия: Вставить в дневник и Студия пародонтологии */}
					<div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--line)] flex-wrap">
						<button
							type="button"
							onClick={handleOpenStudio}
							className="min-h-[44px] sm:min-h-[36px] h-9 px-3 rounded-lg text-xs font-semibold bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
							data-testid="perio-open-studio-btn"
						>
							<ExternalLink size={14} />
							<span>Студия пародонтологии (карта)</span>
						</button>

						<button
							type="button"
							onClick={handleInsertToDiary}
							className="min-h-[44px] sm:min-h-[36px] h-9 px-3.5 rounded-lg text-xs font-bold bg-[var(--primary)] text-white hover:opacity-95 active:scale-98 inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition-all"
							data-testid="perio-insert-diary-btn"
						>
							<FileText size={14} />
							<span>Вставить в дневник</span>
						</button>
					</div>
				</div>
			)}
		</section>
	);
};
