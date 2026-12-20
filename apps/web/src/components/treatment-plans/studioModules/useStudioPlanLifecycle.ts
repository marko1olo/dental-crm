/**
 * useStudioPlanLifecycle.ts — Хук жизненного цикла студии планов лечения (SSOT).
 * Мандаты 8b, 8zi: декомпозиция стейта, автосейва, реактивной гидратации и утверждения.
 * Мандат 8e: 0 disabled блокировок, 100% свобода клинических решений врача.
 */

import { useState, useMemo, useCallback, useEffect } from "react";
import {
	rublesToKopecks,
	kopecksToRubles,
	toCanonicalToothState,
	type Synthesize3TierPlanResponse,
	type TreatmentPlanTierVariant,
} from "@dental/shared";
import type { ToothData as OdontogramToothData } from "../../odontogram/ToothChart";
import { fetchPatientToothStates } from "../../patients/formula/formulaSyncService";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	approveTreatmentPlanApi,
	fetchPatientTreatmentPlansListApi,
	generateInvoiceFromPlanStageApi,
	saveTreatmentPlanApi,
} from "../../../services/treatmentPlansApi";
import {
	mapSynthesized3TierResponseToStudioTiers,
	mapThreeTierVariantToStages,
} from "../threeTier";
import type {
	TreatmentPlanTier,
	TreatmentPlanTierId,
	TreatmentPlanStage,
	TreatmentPlanItem,
} from "../treatmentPlanTypes";
import type { ToothData } from "../types";
import {
	CANONICAL_CLINICAL_STAGES,
	buildAdaptiveCanonicalStages,
	buildCanonical3TierPlans,
	applyDoctorDiscountToTiers,
	generateTreatmentPlanFromDiagnosis,
	buildPresenterTiersFromTeeth,
} from "../treatmentPlanCatalogData";
import { type ClinicalBundleDefinition } from "../bundlesEngine";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { onClinicEvent } from "../../../lib/clinicEventBus";

export type StudioDepthMode = "express" | "expert";
export type StudioTab = "tiers" | "showcase" | "installment" | "warranty" | "photo" | "bundles" | "curator";

export interface UseStudioPlanLifecycleProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientName: string;
	readonly patientId?: string | null | undefined;
	readonly doctorFullName: string;
	readonly initialSelectedTierId?: TreatmentPlanTierId | undefined;
	readonly initialDepthMode?: StudioDepthMode | undefined;
	readonly initialActiveTab?: StudioTab | undefined;
	readonly initialStages?: readonly TreatmentPlanStage[] | undefined;
	readonly teeth?: readonly ToothData[] | undefined;
	readonly isDemo: boolean;
	readonly planId?: string | null | undefined;
	readonly onApprovePlan?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onConfirmSelection?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onApproveAndSign?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onSaveDraft?: ((stages: readonly TreatmentPlanStage[], selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly mainRef: React.RefObject<HTMLElement | null>;
}

export function useStudioPlanLifecycle({
	isOpen,
	onClose,
	patientName,
	patientId,
	doctorFullName,
	initialSelectedTierId = "optimum",
	initialDepthMode = "express",
	initialActiveTab = "tiers",
	initialStages,
	teeth,
	isDemo,
	planId: propPlanId,
	onApprovePlan,
	onConfirmSelection,
	onApproveAndSign,
	onSaveDraft,
	mainRef,
}: UseStudioPlanLifecycleProps) {
	const [depthMode, setDepthMode] = useState<StudioDepthMode>(initialDepthMode);
	const [activeTab, setActiveTab] = useState<StudioTab>(initialActiveTab);

	useEffect(() => {
		if (initialActiveTab) {
			setActiveTab(initialActiveTab);
		}
	}, [initialActiveTab]);

	const [selectedTierId, setSelectedTierId] = useState<TreatmentPlanTierId>(initialSelectedTierId);
	const [stages, setStages] = useState<readonly TreatmentPlanStage[]>(() => {
		if (initialStages && initialStages.length > 0) return initialStages;
		if (teeth && Array.isArray(teeth) && teeth.length > 0) {
			const tiersFromTeeth = buildPresenterTiersFromTeeth(teeth);
			const optTier = tiersFromTeeth.find((t) => t.tierId === "optimum") || tiersFromTeeth[0];
			if (optTier && optTier.stages.length > 0) return optTier.stages;
		}
		return [];
	});
	const [doctorDiscountPercent, setDoctorDiscountPercent] = useState<number>(0);
	const [isDiscountBarOpen, setIsDiscountBarOpen] = useState<boolean>(false);
	const [currentPlanId, setCurrentPlanId] = useState<string | null>(propPlanId || null);
	const [expandedStageId, setExpandedStageId] = useState<string | null>(() => {
		if (initialStages && initialStages.length > 0 && initialStages[0]?.id) {
			return initialStages[0].id;
		}
		if (teeth && Array.isArray(teeth) && teeth.length > 0) {
			const tiersFromTeeth = buildPresenterTiersFromTeeth(teeth);
			const optTier = tiersFromTeeth.find((t) => t.tierId === "optimum") || tiersFromTeeth[0];
			if (optTier && optTier.stages[0]?.id) return optTier.stages[0].id;
		}
		return "stage-1-hygiene";
	});
	const [approvedSuccessMessage, setApprovedSuccessMessage] = useState<string | null>(null);
	const [approvalErrorMessage, setApprovalErrorMessage] = useState<string | null>(null);
	const [synthesized3TierPlan, setSynthesized3TierPlan] = useState<Synthesize3TierPlanResponse | null>(null);
	const [highlightedTooth, setHighlightedTooth] = useState<number | null>(null);
	const [hydratedPatientTeeth, setHydratedPatientTeeth] = useState<readonly OdontogramToothData[]>([]);
	const [draftSavedNotice, setDraftSavedNotice] = useState<string | null>(null);
	const [exportSuccessNotice, setExportSuccessNotice] = useState<string | null>(null);

	useEffect(() => {
		if (!isOpen || !patientId || (teeth && teeth.length > 0)) {
			return;
		}
		if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId)) {
			return;
		}
		const ctrl = new AbortController();
		void fetchPatientToothStates(patientId, ctrl.signal).then((serverTeeth) => {
			if (!ctrl.signal.aborted && serverTeeth && serverTeeth.length > 0) {
				setHydratedPatientTeeth(serverTeeth);
			}
		});
		return () => ctrl.abort();
	}, [isOpen, patientId, teeth]);

	const studioTeethData = useMemo<readonly OdontogramToothData[]>(() => {
		if (teeth && teeth.length > 0) {
			return teeth.map((t) => ({
				toothNumber: t.toothNumber,
				state: toCanonicalToothState(t.state),
				...(t.mobility !== undefined ? { mobility: t.mobility as 0 | 1 | 2 | 3 } : {}),
				...(t.boneLossLevel !== undefined ? { boneLossLevel: t.boneLossLevel } : {}),
			}));
		}
		return hydratedPatientTeeth;
	}, [teeth, hydratedPatientTeeth]);

	// Мандат 8bn / 8zq: Zero-Leak Draft Reset при размонтировании/закрытии модалки и сбросе
	const resetDraft = useCallback(() => {
		setStages([]);
		setCurrentPlanId(null);
		setDoctorDiscountPercent(0);
		setIsDiscountBarOpen(false);
		setApprovedSuccessMessage(null);
		setApprovalErrorMessage(null);
		setDraftSavedNotice(null);
		setExportSuccessNotice(null);
		setSynthesized3TierPlan(null);
		setHighlightedTooth(null);
		if (typeof window !== "undefined") {
			try {
				if (patientId) {
					localStorage.removeItem(`dente_plan_draft_${patientId}`);
				}
				localStorage.removeItem("dente_plan_draft_current");
			} catch (storageErr) {
				clientLogger.warn("[useStudioPlanLifecycle] Storage cleanup non-blocking error", storageErr, { module: "TreatmentPlans" });
			}
		}
	}, [patientId]);

	useEffect(() => {
		if (!isOpen) {
			resetDraft();
		}
	}, [isOpen, resetDraft]);

	const handleCloseWithReset = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	// 0. Реактивная гидратация планов лечения пациента без F5 (Мандаты 8d, 8zq)
	useEffect(() => {
		if (!isOpen || !patientId) return;
		let isCancelled = false;

		const fetchPatientPlans = async () => {
			try {
				const plansSource = await fetchPatientTreatmentPlansListApi(patientId);
				if (isCancelled) return;

				if (plansSource && plansSource.length > 0) {
					interface RemotePlanItemLike {
						id?: string;
						phase?: number;
						toothNumber?: number;
						priceId?: string;
						serviceCode?: string;
						name?: string;
						category?: string;
						price?: number | string;
						priceRub?: number;
						unitPriceRub?: number;
						discount?: number | string;
						discountRub?: number;
						quantity?: number;
						isCompleted?: boolean;
					}
					interface RemotePlanLike {
						id?: string;
						status?: string | null;
						items?: RemotePlanItemLike[];
						stages?: Array<{ id: string; stageName: string; stageOrder: number }>;
					}
					const parseRemoteItem = (raw: unknown): RemotePlanItemLike | null => {
						if (!isPlainRecord(raw)) return null;
						return {
							...(typeof raw.id === "string" ? { id: raw.id } : {}),
							...(typeof raw.phase === "number" ? { phase: raw.phase } : {}),
							...(typeof raw.toothNumber === "number" ? { toothNumber: raw.toothNumber } : {}),
							...(typeof raw.priceId === "string" ? { priceId: raw.priceId } : {}),
							...(typeof raw.serviceCode === "string" ? { serviceCode: raw.serviceCode } : {}),
							...(typeof raw.name === "string" ? { name: raw.name } : {}),
							...(typeof raw.category === "string" ? { category: raw.category } : {}),
							...(typeof raw.price === "number" || typeof raw.price === "string" ? { price: raw.price } : {}),
							...(typeof raw.priceRub === "number" ? { priceRub: raw.priceRub } : {}),
							...(typeof raw.unitPriceRub === "number" ? { unitPriceRub: raw.unitPriceRub } : {}),
							...(typeof raw.discount === "number" || typeof raw.discount === "string" ? { discount: raw.discount } : {}),
							...(typeof raw.discountRub === "number" ? { discountRub: raw.discountRub } : {}),
							...(typeof raw.quantity === "number" ? { quantity: raw.quantity } : {}),
							...(typeof raw.isCompleted === "boolean" ? { isCompleted: raw.isCompleted } : {}),
						};
					};
					const plansList: RemotePlanLike[] = [];
					for (const entry of plansSource) {
						if (!isPlainRecord(entry)) continue;
						const parsedItems = Array.isArray(entry.items)
							? entry.items.map(parseRemoteItem).filter((x): x is RemotePlanItemLike => x !== null)
							: undefined;
						const parsedStages = Array.isArray(entry.stages)
							? entry.stages
									.filter((s): s is Record<string, unknown> => isPlainRecord(s))
									.filter(
										(s): s is { id: string; stageName: string; stageOrder: number } =>
											typeof s.id === "string" && typeof s.stageName === "string" && typeof s.stageOrder === "number",
									)
							: undefined;
						plansList.push({
							...(typeof entry.id === "string" ? { id: entry.id } : {}),
							...(typeof entry.status === "string" || entry.status === null ? { status: entry.status } : {}),
							...(parsedItems ? { items: parsedItems } : {}),
							...(parsedStages ? { stages: parsedStages } : {}),
						});
					}
					const activePlan = plansList.find((p) => p.status === "Approved" || p.status === "InProgress") || plansList[0];
					if (activePlan && Array.isArray(activePlan.items) && activePlan.items.length > 0) {
						const stageDefs = Array.isArray(activePlan.stages) ? activePlan.stages : [];
						const stageDefMap = new Map<number, { id: string; stageName: string; stageOrder: number }>();
						for (const sd of stageDefs) {
							if (typeof sd.stageOrder === "number") {
								stageDefMap.set(sd.stageOrder, sd);
							}
						}

						const phaseMap = new Map<number, TreatmentPlanItem[]>();
						for (const it of activePlan.items) {
							const phase = it.phase || 1;
							const phaseList = phaseMap.get(phase) ?? [];
							phaseList.push({
								id: it.id || `plan-item-${phase}-${Date.now()}`,
								toothNumber: it.toothNumber,
								priceId: it.priceId || undefined,
								code804n: it.priceId || it.serviceCode || "",
								serviceCode: it.serviceCode || it.priceId || "",
								name: it.name || "Услуга",
								category: it.category || "Общие",
								priceRub: Number(it.priceRub || it.price || 0),
								unitPriceRub: Number(it.unitPriceRub || it.price || 0),
								discountRub: Number(it.discountRub || it.discount || 0),
								quantity: it.quantity || 1,
								stageKind: phase === 1 ? "stage_1_therapy" : phase === 2 ? "stage_2_surgery" : "stage_3_orthopedics",
								isCompleted: Boolean(it.isCompleted),
							});
							phaseMap.set(phase, phaseList);
						}

						const hydrated: TreatmentPlanStage[] = [];
						const allOrders = new Set([...phaseMap.keys(), ...stageDefMap.keys()]);
						const sortedPhases = Array.from(allOrders).sort((a, b) => a - b);
						for (const ph of sortedPhases) {
							const groupItems = phaseMap.get(ph) || [];
							const sRub = groupItems.reduce((acc, it) => acc + it.priceRub * (it.quantity || 1), 0);
							const stageDef = stageDefMap.get(ph);
							const defaultTitle = ph === 1
								? "Этап 1: Неотложная помощь и терапия"
								: ph === 2
								? "Этап 2: Хирургия и имплантация"
								: ph === 3
								? "Этап 3: Ортопедия и протезирование"
								: `Этап ${ph}: Клинический этап`;

							const title = stageDef?.stageName || defaultTitle;

							hydrated.push({
								id: stageDef?.id || `stage-${ph}-${activePlan.id || "hydrated"}`,
								stageNumber: ph,
								stageKind: ph === 1 ? "stage_1_therapy" : ph === 2 ? "stage_2_surgery" : "stage_3_orthopedics",
								title,
								subtitle:
									ph === 1
										? "Терапия"
										: ph === 2
											? "Хирургия"
											: ph === 3
												? "Ортопедия"
												: `Этап ${ph}`,
								clinicalGoal: "Комплексная санация полости рта",
								totalRub: sRub,
								totalKopecks: rublesToKopecks(sRub),
								estimatedVisits: groupItems.length || 1,
								estimatedWeeks: ph * 2,
								status: activePlan.status === "Approved" ? "agreed" : "draft",
								items: groupItems,
							});
						}

						if (hydrated.length > 0) {
							if (activePlan?.id) setCurrentPlanId(activePlan.id);
							setStages(hydrated);
							if (hydrated[0]?.id) setExpandedStageId(hydrated[0].id);
							return;
						}
					}
				}

				if (typeof window !== "undefined") {
					const draftStorageKey = `dente_plan_draft_${patientId}`;
					const localDraft = localStorage.getItem(draftStorageKey);
					if (localDraft) {
						try {
							const parsed = JSON.parse(localDraft);
							if (Array.isArray(parsed.stages) && parsed.stages.length > 0) {
								setStages(parsed.stages);
								if (parsed.selectedTierId) setSelectedTierId(parsed.selectedTierId);
								if (typeof parsed.doctorDiscountPercent === "number") setDoctorDiscountPercent(parsed.doctorDiscountPercent);
								return;
							}
						} catch (draftParseErr) {
							clientLogger.warn("[TreatmentPlanStudioModal] Ошибка парсинга локального черновика плана лечения", draftParseErr, { module: "TreatmentPlans" });
						}
					}
				}

				if (!isDemo) {
					setStages([]);
				}
			} catch (err) {
				clientLogger.warn("[TreatmentPlanStudioModal] Ошибка реактивной гидратации планов лечения", err, { module: "TreatmentPlans" });
			}
		};

		void fetchPatientPlans();

		const handlePlanChanged = () => {
			void fetchPatientPlans();
		};

		const unsubClinicEv_0 = onClinicEvent("treatment-plan:status-changed", () => { handlePlanChanged(); });
		const unsubClinicEv_1 = onClinicEvent("treatment-plan:updated", () => { handlePlanChanged(); });

		return () => {
			isCancelled = true;
			unsubClinicEv_0();
			unsubClinicEv_1();
		};
	}, [isOpen, patientId, isDemo]);

	// 1. Расчет 3 канонических тарифов с учетом текущих этапов и скидки врача
	const computedTiers = useMemo(() => {
		const baseTiers = synthesized3TierPlan
			? mapSynthesized3TierResponseToStudioTiers(synthesized3TierPlan)
			: buildCanonical3TierPlans(stages);
		return applyDoctorDiscountToTiers(baseTiers, doctorDiscountPercent);
	}, [stages, doctorDiscountPercent, synthesized3TierPlan]);

	const handleApplySynthesizedPlan = useCallback(
		(result: Synthesize3TierPlanResponse) => {
			setSynthesized3TierPlan(result);
			const preferredVariant =
				result.tiers.find((t) => t.tierId === "optimum") ?? result.tiers[0];
			setSelectedTierId(preferredVariant.tierId);
			const mappedStages = mapThreeTierVariantToStages(preferredVariant);
			setStages(mappedStages);
			if (mappedStages[0]?.id) {
				setExpandedStageId(mappedStages[0].id);
			}
		},
		[],
	);

	const handleSelectSynthesizedVariant = useCallback(
		(variant: TreatmentPlanTierVariant) => {
			setSelectedTierId(variant.tierId);
			const mappedStages = mapThreeTierVariantToStages(variant);
			setStages(mappedStages);
			if (mappedStages[0]?.id) {
				setExpandedStageId(mappedStages[0].id);
			}
		},
		[],
	);

	// 2. Активный выбранный вариант
	const activeTier = useMemo(() => {
		return (
			computedTiers.find((t) => t.tierId === selectedTierId) ||
			computedTiers.find((t) => t.tierId === "optimum") ||
			computedTiers[0] || {
				tierId: "optimum" as const,
				title: "Оптимум",
				totalRub: 0,
				totalKopecks: 0,
				stages: [],
			}
		);
	}, [computedTiers, selectedTierId]);

	const sanitizedActiveTitle = activeTier.title.replace(/^[^a-zA-Zа-яА-Я0-9]+/, "");

	const resetScrollTop = useCallback(() => {
		if (typeof window !== "undefined") {
			window.requestAnimationFrame(() => {
				if (mainRef.current) mainRef.current.scrollTop = 0;
			});
		}
	}, [mainRef]);

	// 3. Быстрый выбор типового плана по коду диагноза МКБ-10 (Мандат 8n)
	const handleSelectDiagnosisPreset = useCallback((diagCode: string) => {
		const newStages = generateTreatmentPlanFromDiagnosis(diagCode);
		setStages(newStages);
		if (newStages.length > 0 && newStages[0]?.id) setExpandedStageId(newStages[0].id);
		resetScrollTop();
	}, [resetScrollTop]);

	// 3.1. Генерация плана из реальной зубной формулы пациента
	const handleGenerateFromTeeth = useCallback(() => {
		if (!teeth || teeth.length === 0) return;
		const tiersFromTeeth = buildPresenterTiersFromTeeth(teeth);
		const optTier = tiersFromTeeth.find((t) => t.tierId === "optimum") || tiersFromTeeth[0];
		if (optTier && optTier.stages.length > 0) {
			setStages(optTier.stages);
			if (optTier.stages[0]?.id) setExpandedStageId(optTier.stages[0].id);
		} else {
			const adaptive = buildAdaptiveCanonicalStages({
				pathologies: teeth.map((t) => ({
					toothNumber: t.toothNumber,
					state: t.state,
					mobility: t.mobility,
					boneLossLevel: t.boneLossLevel,
				})),
			});
			setStages(adaptive);
			if (adaptive[0]?.id) setExpandedStageId(adaptive[0].id);
		}
		resetScrollTop();
	}, [teeth, resetScrollTop]);

	// 3.2. Добавление кастомного клинического этапа
	const handleAddCustomStage = useCallback(() => {
		const newStageNumber = stages.length + 1;
		const newStageId = `stage-custom-${Date.now()}`;
		const defaultItem: TreatmentPlanItem = {
			id: `item-custom-${Date.now()}-1`,
			name: "Первичный клинический осмотр и диагностика",
			category: "Диагностика",
			serviceCode: "SRV-DIAG-EXAM-01",
			priceRub: 2500,
			unitPriceRub: 2500,
			discountRub: 0,
			quantity: 1,
			stageKind: "stage_custom",
			isCompleted: false,
		};
		const newStage: TreatmentPlanStage = {
			id: newStageId,
			stageNumber: newStageNumber,
			stageKind: "stage_custom",
			title: `Этап ${newStageNumber}: Клинический этап`,
			subtitle: "Диагностика и план реабилитации",
			clinicalGoal: "Санация полости рта",
			items: [defaultItem],
			totalRub: 2500,
			totalKopecks: 250000,
			estimatedVisits: 1,
			estimatedWeeks: 1,
			status: "draft",
		};
		setStages((prev) => [...prev, newStage]);
		setExpandedStageId(newStageId);
	}, [stages.length]);

	// 4. Добавление клинического пакета в этапы плана
	const handleAddBundleToStages = useCallback((bundle: ClinicalBundleDefinition, toothNumber?: number) => {
		setStages((prevStages) => {
			const newItems: TreatmentPlanItem[] = bundle.items.map((it, idx) => ({
				id: `bundle-item-${Date.now()}-${idx}`,
				priceId: it.serviceCode || it.code804n || (it.id && !it.id.startsWith("bundle-") ? it.id : undefined),
				name: it.name,
				category: it.category || "Общие",
				code804n: it.code804n || "",
				serviceCode: it.serviceCode || it.code804n || "",
				priceRub: it.priceRub ?? it.defaultPriceRub ?? 0,
				unitPriceRub: it.unitPriceRub ?? it.defaultPriceRub ?? 0,
				discountRub: 0,
				quantity: 1,
				stageKind: "stage_custom",
				toothNumber: toothNumber || it.toothNumber,
				isCompleted: false,
			}));

			const stageTitle = `${bundle.title}${toothNumber ? ` (зуб ${toothNumber})` : ""}`;
			const newStage: TreatmentPlanStage = {
				id: `stage-bundle-${Date.now()}`,
				stageNumber: prevStages.length + 1,
				stageKind: "stage_custom",
				title: stageTitle,
				subtitle: bundle.description,
				clinicalGoal: bundle.description,
				items: newItems,
				totalRub: newItems.reduce((acc, it) => acc + it.priceRub, 0),
				totalKopecks: rublesToKopecks(newItems.reduce((acc, it) => acc + it.priceRub, 0)),
				estimatedVisits: bundle.estimatedVisits ?? 1,
				estimatedWeeks: 1,
				status: "draft",
			};

			return [...prevStages, newStage];
		});
		setActiveTab("tiers");
		setApprovedSuccessMessage(`Пакет «${bundle.title}» добавлен в план лечения!`);
		setTimeout(() => setApprovedSuccessMessage(null), 3000);
	}, []);

	// 4.1 Добавление и удаление процедур из этапов (связь с прейскурантом)
	const handleAddItemToStage = useCallback((stageId: string, item: TreatmentPlanItem) => {
		setStages((prevStages) =>
			prevStages.map((stg) => {
				if (stg.id !== stageId) return stg;
				const updatedItems = [...stg.items, item];
				const stageTotalRub = updatedItems.reduce((acc, it) => acc + it.priceRub * (it.quantity || 1), 0);
				return {
					...stg,
					items: updatedItems,
					totalRub: stageTotalRub,
					totalKopecks: rublesToKopecks(stageTotalRub),
				};
			})
		);
	}, []);

	const handleRemoveItemFromStage = useCallback((stageId: string, itemId: string) => {
		setStages((prevStages) =>
			prevStages.map((stg) => {
				if (stg.id !== stageId) return stg;
				const updatedItems = stg.items.filter((it) => it.id !== itemId);
				const stageTotalRub = updatedItems.reduce((acc, it) => acc + it.priceRub * (it.quantity || 1), 0);
				return {
					...stg,
					items: updatedItems,
					totalRub: stageTotalRub,
					totalKopecks: rublesToKopecks(stageTotalRub),
				};
			})
		);
	}, []);

	// 4.3 Выставить счёт на этап плана в кассу в 1 клик (DEF-04)
	const handleGenerateStageInvoice = useCallback(async (stage: TreatmentPlanStage): Promise<boolean> => {
		const isWalkInOrInvalid =
			!patientId ||
			patientId === "pat-walkin" ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId);

		if (isWalkInOrInvalid) {
			setApprovalErrorMessage(
				"Для выставления счёта в кассу выберите или зарегистрируйте реального пациента в картотеке.",
			);
			setTimeout(() => setApprovalErrorMessage(null), 4000);
			return false;
		}

		if (typeof window === "undefined") {
			return false;
		}

		try {
			const invoiceItemsPayload = (stage.items || []).map((it) => ({
				itemId: it.id,
				toothNumber: it.toothNumber ?? null,
				nameRu: it.name || "Стоматологическая процедура",
				quantity: it.quantity || 1,
				unitPriceRub: it.unitPriceRub ?? it.priceRub,
				planUnitPriceRub: it.unitPriceRub ?? it.priceRub,
				effectiveUnitPriceRub: it.unitPriceRub ?? it.priceRub,
				discountRub: it.discountRub || 0,
				code804n: it.code804n || undefined,
				serviceId: (it.priceId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(it.priceId)) ? it.priceId : undefined,
			}));

			if (invoiceItemsPayload.length === 0) {
				invoiceItemsPayload.push({
					itemId: stage.id || `stage-${stage.stageNumber}`,
					toothNumber: null,
					nameRu: stage.title || `Этап ${stage.stageNumber}`,
					quantity: 1,
					unitPriceRub: stage.totalRub,
					planUnitPriceRub: stage.totalRub,
					effectiveUnitPriceRub: stage.totalRub,
					discountRub: 0,
					code804n: undefined,
					serviceId: undefined,
				});
			}

			const resJson = await generateInvoiceFromPlanStageApi({
				patientId,
				planId: currentPlanId || undefined,
				planTitle: stage.title,
				documentType: "invoice",
				items: invoiceItemsPayload,
			});
			emitClinicEvent("invoice:created", { invoice: resJson, patientId });
			emitClinicEvent("cashbox:updated", { patientId });

			setApprovedSuccessMessage(`Счёт на «${stage.title}» (${stage.totalRub} ₽) успешно выставлен в кассу!`);
			setTimeout(() => setApprovedSuccessMessage(null), 4000);
			return true;
		} catch (err) {
			clientLogger.warn("[TreatmentPlanStudioModal] Ошибка выставления счета на этап", err, { module: "TreatmentPlans" });
			const msg =
				err instanceof Error && err.message
					? err.message
					: "Сетевой сбой при выставлении счёта на этап в кассу.";
			setApprovalErrorMessage(msg);
			setTimeout(() => setApprovalErrorMessage(null), 4000);
			return false;
		}
	}, [patientId, currentPlanId]);

	// 4.2 Сохранение актуального состава плана на бэкенд (Мандаты 8b, 8e: ноль амнезии и потери этапов)
	const savePlanToApi = useCallback(async (targetStatus: "Draft" | "Approved" = "Draft"): Promise<string | null> => {
		const isValidUuid = typeof patientId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId);
		if (typeof window === "undefined" || typeof window.fetch !== "function" || !isValidUuid) {
			return currentPlanId;
		}

		try {
			const allItems: Array<Record<string, unknown>> = [];
			const effectiveStages = activeTier.stages.length > 0 ? activeTier.stages : stages;
			const stagePayloads = effectiveStages.map((stg, stgIdx) => {
				const phaseNum = stg.stageNumber || stgIdx + 1;
				for (const it of stg.items) {
					const isSynthetic =
						!it.id ||
						it.id.startsWith("bundle-item-") ||
						it.id.startsWith("item-custom-") ||
						it.id.startsWith("plan-item-") ||
						it.id.startsWith("item-");
					const resolvedPriceId =
						(it.priceId && !it.priceId.startsWith("bundle-item-") && !it.priceId.startsWith("item-") ? it.priceId : null) ||
						(it.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(it.id) ? it.id : null) ||
						(it.serviceCode?.trim() || null) ||
						(it.code804n?.trim() || null) ||
						(!isSynthetic ? it.id : null) ||
						null;

					const quantity = it.quantity > 0 ? it.quantity : 1;
					const totalItemKopecks =
						typeof it.amountKopecks === "bigint"
							? Number(it.amountKopecks)
							: typeof it.amountKopecks === "number" && it.amountKopecks > 0
								? Math.round(it.amountKopecks)
								: rublesToKopecks(it.priceRub ?? 0);
					const unitPriceKopecks =
						typeof it.unitPriceRub === "number" && it.unitPriceRub > 0
							? rublesToKopecks(it.unitPriceRub)
							: Math.round(totalItemKopecks / quantity);
					const discountRub = it.discountRub || 0;
					const discountKopecks = rublesToKopecks(discountRub);
					const totalPriceKopecks = Math.max(0, unitPriceKopecks * quantity - discountKopecks);

					allItems.push({
						priceId: resolvedPriceId,
						isCustom: !resolvedPriceId,
						name: it.name || "Индивидуальная услуга",
						price: kopecksToRubles(unitPriceKopecks),
						discount: kopecksToRubles(discountKopecks),
						unitPriceKopecks,
						totalPriceKopecks,
						quantity,
						phase: phaseNum,
						toothNumber: it.toothNumber ?? null,
					});
				}

				return {
					id: stg.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stg.id) ? stg.id : undefined,
					stageOrder: phaseNum,
					stageName: stg.title || `Этап ${phaseNum}`,
					completionPercentage: 0,
				};
			});

			const bodyPayload = {
				id: currentPlanId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(currentPlanId) ? currentPlanId : undefined,
				name: `Комплексный план: ${activeTier.title}`,
				status: targetStatus,
				alternativeTier: activeTier.tierId,
				planDiscountPercent: doctorDiscountPercent,
				stages: stagePayloads,
				items: allItems,
			};

			const saved = await saveTreatmentPlanApi(patientId, bodyPayload);
			const savedId = saved.planId || currentPlanId;
			if (savedId) {
				setCurrentPlanId(savedId);
				return savedId;
			}
			return currentPlanId;
		} catch (saveErr) {
			clientLogger.warn("[useStudioPlanLifecycle] Ошибка сохранения плана", saveErr, {
				module: "TreatmentPlans",
			});
			throw saveErr;
		}
	}, [patientId, currentPlanId, activeTier, stages, doctorDiscountPercent]);

	// 5. Утверждение плана (Мандат 8e: 0 disabled блокировок, честная контрактная обработка)
	const handleApprove = useCallback(async () => {
		setApprovalErrorMessage(null);

		const isWalkInOrInvalid =
			!patientId ||
			patientId === "pat-walkin" ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId);

		if (isWalkInOrInvalid) {
			setApprovalErrorMessage(
				"Для утверждения плана выберите или зарегистрируйте реального пациента в картотеке (план для незарегистрированного пациента не может быть активирован).",
			);
			return;
		}

		if (typeof window !== "undefined" && typeof window.fetch === "function") {
			try {
				// SEV-1.2: Сначала сохраняем обновленный состав плана и этапов в БД
				const savedPlanId = await savePlanToApi("Draft");
				const planIdToApprove = savedPlanId || currentPlanId;

				if (planIdToApprove) {
					const approved = await approveTreatmentPlanApi(planIdToApprove, activeTier.tierId);
					if (approved.invoice) {
						emitClinicEvent("invoice:created", { invoice: approved.invoice, patientId });
						emitClinicEvent("cashbox:updated", { patientId });
					}
				}
			} catch (networkErr) {
				clientLogger.warn("[useStudioPlanLifecycle] Сетевой сбой при утверждении плана лечения", networkErr, {
					module: "TreatmentPlans",
				});
				const errMsg =
					networkErr instanceof Error && networkErr.message
						? networkErr.message
						: "Сетевая ошибка при обращении к серверу. Пожалуйста, повторите попытку.";
				setApprovalErrorMessage(errMsg);
				return;
			}
		}

		if (onApprovePlan && activeTier) onApprovePlan(activeTier);
		if (onConfirmSelection && activeTier) onConfirmSelection(activeTier);
		if (onApproveAndSign && activeTier) onApproveAndSign(activeTier);
		setApprovedSuccessMessage(`План «${activeTier?.title}» успешно утвержден и активирован в карте пациента!`);

		if (typeof window !== "undefined") {
			const detailPayload = {
				planId: currentPlanId || "plan-approved-active",
				status: "Approved",
				selectedTier: activeTier.tierId,
				totalRub: activeTier.totalRub,
				totalKopecks: rublesToKopecks(activeTier.totalRub),
				patientId,
				patientName,
				doctorFullName,
			};

			emitClinicEvent("treatment-plan:status-changed", detailPayload);
			emitClinicEvent("treatment-plan:approved", detailPayload);

			try {
				if (patientId) {
					localStorage.removeItem(`dente_plan_draft_${patientId}`);
				}
				localStorage.removeItem("dente_plan_draft_current");
			} catch (storageErr) {
				clientLogger.warn("[useStudioPlanLifecycle] Storage cleanup non-blocking error", storageErr, { module: "TreatmentPlans" });
			}
		}

		onClose();
	}, [activeTier, currentPlanId, savePlanToApi, onApprovePlan, onConfirmSelection, onApproveAndSign, onClose, patientId, patientName, doctorFullName]);

	// 6. Сохранение черновика (Мандат 8e: реальный сетевой вызов POST /api/patients/:id/treatment-plans)
	const handleSaveDraft = useCallback(async () => {
		if (onSaveDraft) onSaveDraft(stages, activeTier);

		// SEV-1.3: Реальный сетевой вызов к API вместо исключительно локального хранилища
		let savedId = currentPlanId;
		let serverSaveError: string | null = null;
		try {
			savedId = await savePlanToApi("Draft");
		} catch (err: unknown) {
			clientLogger.warn("[useStudioPlanLifecycle] Failed to save treatment plan draft to server", err, {
				module: "TreatmentPlans",
			});
			serverSaveError = err instanceof Error ? err.message : "Ошибка сохранения плана на сервере";
		}

		if (typeof window !== "undefined") {
			try {
				const draftStorageKey = patientId ? `dente_plan_draft_${patientId}` : "dente_plan_draft_current";
				localStorage.setItem(
					draftStorageKey,
					JSON.stringify({ stages, selectedTierId, doctorDiscountPercent, planId: savedId, updatedAt: new Date().toISOString() })
				);
			} catch (storageErr) {
				clientLogger.warn("[useStudioPlanLifecycle] Ошибка записи локального черновика плана лечения", storageErr, {
					module: "TreatmentPlans",
				});
			}
			if (!serverSaveError) {
				emitClinicEvent("treatment-plan:status-changed", { planId: savedId || currentPlanId || "draft-saved", status: "Draft", selectedTier: selectedTierId, patientId });
				emitClinicEvent("treatment-plan:updated", { planId: savedId || currentPlanId, patientId });
			}
		}
		if (serverSaveError) {
			setDraftSavedNotice(null);
			setApprovalErrorMessage(`Черновик сохранён локально, но сервер вернул ошибку: ${serverSaveError}`);
			return;
		}
		setDraftSavedNotice("Черновик плана лечения успешно сохранён на сервере и в карте!");
		setTimeout(() => setDraftSavedNotice(null), 3000);
	}, [onSaveDraft, stages, activeTier, patientId, selectedTierId, doctorDiscountPercent, savePlanToApi, currentPlanId]);

	const handlePrint = useCallback(() => {
		if (typeof window !== "undefined") window.print();
	}, []);

	const handleExportPdf = useCallback(() => {
		setExportSuccessNotice(`Смета и договор по тарифу «${sanitizedActiveTitle}» подготовлены к печати`);
		if (typeof window !== "undefined") {
			setTimeout(() => window.print(), 150);
			setTimeout(() => setExportSuccessNotice(null), 4000);
		}
	}, [sanitizedActiveTitle]);

	return {
		depthMode,
		setDepthMode,
		activeTab,
		setActiveTab,
		selectedTierId,
		setSelectedTierId,
		stages,
		setStages,
		doctorDiscountPercent,
		setDoctorDiscountPercent,
		isDiscountBarOpen,
		setIsDiscountBarOpen,
		currentPlanId,
		expandedStageId,
		setExpandedStageId,
		approvedSuccessMessage,
		approvalErrorMessage,
		draftSavedNotice,
		exportSuccessNotice,
		computedTiers,
		activeTier,
		sanitizedActiveTitle,
		resetScrollTop,
		handleSelectDiagnosisPreset,
		handleGenerateFromTeeth,
		handleAddCustomStage,
		handleAddBundleToStages,
		handleAddItemToStage,
		handleRemoveItemFromStage,
		handleGenerateStageInvoice,
		handleApprove,
		handleSaveDraft,
		savePlanToApi,
		handlePrint,
		handleExportPdf,
		resetDraft,
		handleCloseWithReset,
		synthesized3TierPlan,
		highlightedTooth,
		setHighlightedTooth,
		studioTeethData,
		handleApplySynthesizedPlan,
		handleSelectSynthesizedVariant,
	};
}
