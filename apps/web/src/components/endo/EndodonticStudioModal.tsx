/**
 * DENTE Dental CRM — Canonical Endodontic Studio SSOT Modal
 * apps/web/src/components/endo/EndodonticStudioModal.tsx
 *
 * Монолитная студия эндодонтии и обработки корневых каналов (Мандаты 8e, 8n, 8am, 8wy).
 * Ровно ОДНА Primary CTA кнопка #0d9488 («Зафиксировать протокол каналов»).
 * Автономия врача: кнопки сохранения и печати НИКОГДА не disabled.
 * Мобильная сенсорная эргономика Apple HIG (Bottom Sheet 36x5px, Natural Thumb Zone >= 44px).
 */

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Activity, Check, ChevronDown, Copy, FileText, Printer } from "lucide-react";
import { ALL_FDI_TEETH, isValidFdiToothNumber, kopecksToRubles, type EndoCanalData, type EndoToothClinicalData } from "@dental/shared";
import { getToothAnatomicalNameRu } from "../../lib/clinicalProtocols";
import { showToast } from "../GlobalToast";
import { useAppStore } from "../../store/appStore";
import { useVisitStore } from "../../store/visitStore";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import {
	deductEndoInventoryMaterialsApi,
	fetchToothEndoDataApi,
	saveToothEndoProtocolApi,
} from "../../services/endoApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { printHtmlViaIframe } from "../documents/printHtmlViaIframe";
import { DenteButton, DenteMoney, DenteSelect, DenteTextarea, ResponsiveModalSurface, copyToClinicClipboard } from "../ui";
import {
	CANONICAL_ENDO_PROTOCOLS, CANONICAL_IRRIGATION_SOLUTIONS, NITI_SYSTEM_OPTIONS,
	calculateEndoBillingAndMaterialsEstimate, calculateEndoTreatmentCostKopecks,
	formatEndoPatientMemo, formatEndoClinicalDiaryProtocol, getDefaultCanalsForTooth,
	getAnatomicalWorkingLength, sanitizeCanalsForSubmission,
	type EndoProtocolPresetId, type EndoStageStamp, type QuickCanalState,
} from "./endodonticsCatalogData";
import { EndoStudioToolbar, EndoCanalsTableSection, generateEndoCardPrintHtml } from "./studioModules";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export { generateEndoCardPrintHtml } from "./studioModules";

export interface EndodonticStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly toothNumber?: number | null | undefined;
	readonly toothState?: string | undefined;
	readonly visitId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly initialCanals?: readonly EndoCanalData[] | undefined;
	readonly initialIrrigation?: string | undefined;
	readonly initialRotarySystem?: string | undefined;
	readonly initialRadiologyControl?: string | undefined;
	readonly onInsertToProtocol?: ((protocolText: string, canals: EndoCanalData[]) => void) | undefined;
	readonly onSaveCanals?: ((canals: EndoCanalData[], clinicalData: EndoToothClinicalData) => Promise<void> | void) | undefined;
	readonly onSave?: ((savedCanals: EndoCanalData[], noteText?: string) => void) | undefined;
}

const ENDO_FDI_TOOTH_OPTIONS = ALL_FDI_TEETH.map((num) => ({
	value: String(num),
	label: `Зуб ${num} (${getToothAnatomicalNameRu(num)})`,
}));

export function resolveValidEndoTooth(toothNumber: number | null | undefined): number | null {
	return isValidFdiToothNumber(toothNumber) ? toothNumber : null;
}

export function requireEndoToothOrToast(
	activeTooth: number | null,
	warningMessage = "Укажите номер зуба для протокола",
): activeTooth is number {
	if (activeTooth === null) {
		showToast(warningMessage, "warning", 3000);
		return false;
	}
	return true;
}

export function EndodonticStudioModal(props: EndodonticStudioModalProps) {
	const [activeTooth, setActiveTooth] = useState<number | null>(() => resolveValidEndoTooth(props.toothNumber));
	const toothAnatomicalName = useMemo(
		() => (activeTooth !== null ? getToothAnatomicalNameRu(activeTooth) : ""),
		[activeTooth],
	);

	// Кэш черновиков каналов по номерам зубов (Мандаты 8zq, 8bn: исключение затирания замеров при смене зуба)
	const draftsByTooth = React.useRef<Map<number, EndoCanalData[]>>(new Map());
	const prevToothRef = React.useRef<number | null>(resolveValidEndoTooth(props.toothNumber));

	const [canals, setCanals] = useState<EndoCanalData[]>(() => {
		if (props.initialCanals && props.initialCanals.length > 0) return [...props.initialCanals];
		const initialTooth = resolveValidEndoTooth(props.toothNumber);
		return initialTooth !== null ? getDefaultCanalsForTooth(initialTooth) : [];
	});

	const [activeProtocolId, setActiveProtocolId] = useState<EndoProtocolPresetId>("pulpitis_1visit");
	const [stageStamp, setStageStamp] = useState<EndoStageStamp>("COMPLETED");
	const [rotarySystem, setRotarySystem] = useState<string>(props.initialRotarySystem || NITI_SYSTEM_OPTIONS[0]);
	const [irrigation, setIrrigation] = useState<string>(props.initialIrrigation || CANONICAL_IRRIGATION_SOLUTIONS[0]);
	const [radiologyControl, setRadiologyControl] = useState<string>(
		props.initialRadiologyControl || "Радиовизиография: каналы гомогенно обтурированы до физиологического апекса",
	);
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const [isLoadingFromDb, setIsLoadingFromDb] = useState<boolean>(false);
	const [copied, setCopied] = useState<boolean>(false);
	const [showMobileActions, setShowMobileActions] = useState<boolean>(false);

	const storeClinicProfile = useAppStore((s) => s.dashboard?.clinicSettings?.profile);
	const clinicProfileDraft = useAppStore((s) => s.clinicProfileDraft);
	const storeActiveDoctorName = useAppStore((s) => s.activeDoctorName);
	const resolvedClinicName =
		(props.clinicName ?? "").trim() ||
		(storeClinicProfile?.clinicName ?? "").trim() ||
		(clinicProfileDraft?.clinicName ?? "").trim();
	const resolvedClinicPhone =
		(props.clinicPhone ?? "").trim() ||
		(storeClinicProfile?.phone ?? "").trim() ||
		(clinicProfileDraft?.phone ?? "").trim();
	const resolvedClinicTimezone =
		(props.clinicTimezone ?? "").trim() ||
		(storeClinicProfile?.timezone ?? "").trim() ||
		undefined;
	const resolvedPatientName = (props.patientName ?? "").trim();
	const resolvedDoctorName = (props.doctorName ?? "").trim() || (storeActiveDoctorName ?? "").trim();

	const resetDraft = useCallback(() => {
		draftsByTooth.current.clear();
		const targetTooth = resolveValidEndoTooth(props.toothNumber);
		prevToothRef.current = targetTooth;
		setActiveTooth(targetTooth);
		setCanals(
			props.initialCanals?.length
				? [...props.initialCanals]
				: targetTooth !== null
					? getDefaultCanalsForTooth(targetTooth)
					: [],
		);
		setActiveProtocolId("pulpitis_1visit");
		setStageStamp("COMPLETED");
		setRotarySystem(props.initialRotarySystem || NITI_SYSTEM_OPTIONS[0]);
		setIrrigation(props.initialIrrigation || CANONICAL_IRRIGATION_SOLUTIONS[0]);
		setRadiologyControl(
			props.initialRadiologyControl || "Радиовизиография: каналы гомогенно обтурированы до физиологического апекса",
		);
		setCopied(false);
		setShowMobileActions(false);
	}, [props.toothNumber, props.initialCanals, props.initialRotarySystem, props.initialIrrigation, props.initialRadiologyControl]);

	const handleClose = useCallback(() => {
		resetDraft();
		props.onClose();
	}, [resetDraft, props.onClose]);

	const handleSelectTooth = useCallback((rawValue: string) => {
		const parsed = Number.parseInt(rawValue, 10);
		if (!isValidFdiToothNumber(parsed)) return;
		const prevTooth = prevToothRef.current;
		if (prevTooth !== null && prevTooth !== parsed && canals.length > 0) {
			draftsByTooth.current.set(prevTooth, canals);
		}
		prevToothRef.current = parsed;
		setActiveTooth(parsed);
		const cached = draftsByTooth.current.get(parsed);
		if (cached && cached.length > 0) {
			setCanals(cached);
		} else {
			setCanals(getDefaultCanalsForTooth(parsed));
		}
	}, [canals]);

	useEffect(() => {
		const targetTooth = resolveValidEndoTooth(props.toothNumber);
		const prevTooth = prevToothRef.current;

		if (prevTooth !== targetTooth) {
			// Сохраняем текущие каналы в кэш перед переключением зуба
			if (prevTooth !== null && canals.length > 0) {
				draftsByTooth.current.set(prevTooth, canals);
			}
			prevToothRef.current = targetTooth;
		}

		setActiveTooth(targetTooth);

		// Проверяем наличие сохраненного черновика для целевого зуба
		const cached = targetTooth !== null ? draftsByTooth.current.get(targetTooth) : undefined;
		if (cached && cached.length > 0) {
			setCanals(cached);
		} else if (props.initialCanals?.length && targetTooth === resolveValidEndoTooth(props.toothNumber)) {
			setCanals([...props.initialCanals]);
		} else if (targetTooth !== null) {
			setCanals(getDefaultCanalsForTooth(targetTooth));
		} else {
			setCanals([]);
		}

		setActiveProtocolId("pulpitis_1visit");
		setStageStamp("COMPLETED");
		setRotarySystem(props.initialRotarySystem || NITI_SYSTEM_OPTIONS[0]);
		setIrrigation(props.initialIrrigation || CANONICAL_IRRIGATION_SOLUTIONS[0]);
		setRadiologyControl(
			props.initialRadiologyControl || "Радиовизиография: каналы гомогенно обтурированы до физиологического апекса",
		);
		setCopied(false);
		setShowMobileActions(false);
	}, [props.toothNumber, props.initialCanals, props.initialRotarySystem, props.initialIrrigation, props.initialRadiologyControl]);

	useEffect(() => {
		if (!props.isOpen || !props.patientId || activeTooth === null || props.initialCanals?.length) return;
		let cancelled = false;
		setIsLoadingFromDb(true);
		void fetchToothEndoDataApi(props.patientId, activeTooth)
			.then((clinicalData) => {
				if (!cancelled && clinicalData?.canals?.length) {
					setCanals(clinicalData.canals);
					if (clinicalData.rotarySystem) setRotarySystem(clinicalData.rotarySystem);
					if (clinicalData.irrigation) setIrrigation(clinicalData.irrigation);
					if (clinicalData.radiologyControl) setRadiologyControl(clinicalData.radiologyControl);
					if (clinicalData.stageStamp === "COMPLETED" || clinicalData.stageStamp === "TEMP_CAOH2" || clinicalData.stageStamp === "DRAFT") {
						setStageStamp(clinicalData.stageStamp);
					}
				}
			})
			.catch((err: unknown) => {
				clientLogger.error("Ошибка загрузки эндодонтических данных", err, { module: "EndodonticStudioModal" });
			})
			.finally(() => { if (!cancelled) setIsLoadingFromDb(false); });
		return () => { cancelled = true; };
	}, [props.isOpen, props.patientId, activeTooth, props.initialCanals]);

	const updateCanal = useCallback(<K extends keyof EndoCanalData>(id: string, field: K, val: EndoCanalData[K]) => {
		setCanals((prev) => prev.map((c) => (c.id === id ? { ...c, [field]: val } : c)));
	}, []);

	const updateCanalLength = useCallback((id: string, rawVal: number | string) => {
		if (activeTooth === null) return;
		setCanals((prev) => prev.map((c) => {
			if (c.id !== id) return c;
			if (c.isObliterated) return { ...c, workingLengthMm: 0 };
			const num = typeof rawVal === "number" ? rawVal : Number.parseFloat(String(rawVal || ""));
			if (Number.isNaN(num) || !Number.isFinite(num)) {
				return { ...c, workingLengthMm: getAnatomicalWorkingLength(activeTooth, c.canalName) };
			}
			const isDeciduous = activeTooth >= 51 && activeTooth <= 85;
			const minWl = isDeciduous ? 5 : 10;
			const safeWl = Math.max(minWl, Math.min(35, Math.round(num * 2) / 2));
			return { ...c, workingLengthMm: safeWl };
		}));
	}, [activeTooth]);

	const adjustLength = useCallback((id: string, delta: number) => {
		if (activeTooth === null) return;
		setCanals((prev) => prev.map((c) => {
			if (c.id !== id) return c;
			const cur = typeof c.workingLengthMm === "number" && !Number.isNaN(c.workingLengthMm) && c.workingLengthMm > 0
				? c.workingLengthMm
				: getAnatomicalWorkingLength(activeTooth, c.canalName);
			const isDeciduous = activeTooth >= 51 && activeTooth <= 85;
			const minWl = isDeciduous ? 5 : 10;
			return { ...c, workingLengthMm: Math.max(minWl, Math.min(35, Math.round((cur + delta) * 2) / 2)), isObliterated: false };
		}));
	}, [activeTooth]);

	const toggleObliteration = useCallback((id: string) => {
		if (activeTooth === null) return;
		setCanals((prev) => prev.map((c) => {
			if (c.id !== id) return c;
			const isOb = !c.isObliterated;
			return { ...c, isObliterated: isOb, workingLengthMm: isOb ? 0 : getAnatomicalWorkingLength(activeTooth, c.canalName) };
		}));
	}, [activeTooth]);

	const addCanal = useCallback(() => {
		if (!requireEndoToothOrToast(activeTooth)) return;
		const nextNum = canals.length + 1;
		const canalName = `К${nextNum}`;
		const isDeciduous = activeTooth >= 51 && activeTooth <= 85;
		setCanals((prev) => [...prev, {
			id: `canal-${activeTooth}-k${nextNum}`,
			canalName,
			referencePoint: "Бугор зуба",
			workingLengthMm: getAnatomicalWorkingLength(activeTooth, canalName),
			masterApicalFile: isDeciduous ? "ISO 25 (#25 красный)" : "#25.04",
			taper: isDeciduous ? ".02 (Стандартная 2%)" : ".04 (Конусность 4%)",
			obturationTechnique: isDeciduous
				? "Резорбируемая паста (гидроксид кальция / цинкоксидэвгенол)"
				: "Гуттаперча + эпоксидный полимерный силер латерально",
			sealer: isDeciduous
				? "Резорбируемый герметик"
				: "Эпоксидный полимерный силер",
		}]);
	}, [activeTooth, canals.length]);

	const removeCanal = useCallback((id: string) => {
		if (canals.length > 1) setCanals((prev) => prev.filter((c) => c.id !== id));
	}, [canals.length]);

	const applyCanonicalProtocol = useCallback((protoId: EndoProtocolPresetId) => {
		if (!requireEndoToothOrToast(activeTooth)) return;
		const proto = CANONICAL_ENDO_PROTOCOLS[protoId];
		if (!proto) return;
		setActiveProtocolId(protoId);
		setStageStamp(proto.stageStamp);
		setIrrigation(proto.irrigation);
		setRotarySystem(proto.rotarySystem);
		const isDeciduous = activeTooth >= 51 && activeTooth <= 85;
		setCanals((prev) => prev.map((c) => {
			const numWl = typeof c.workingLengthMm === "number" ? c.workingLengthMm : Number.parseFloat(String(c.workingLengthMm || ""));
			const validWl = Number.isFinite(numWl) && numWl > 0 ? numWl : getAnatomicalWorkingLength(activeTooth, c.canalName);
			return {
				...c,
				isObliterated: false,
				workingLengthMm: validWl,
				obturationTechnique: isDeciduous
					? "Резорбируемая паста (гидроксид кальция / цинкоксидэвгенол)"
					: proto.obturationTechnique,
				sealer: isDeciduous
					? "Резорбируемый герметик"
					: proto.defaultSealer,
			};
		}));
		showToast(`Применён протокол: ${proto.title}`, "info", 1800);
	}, [activeTooth]);

	const applyAnatomicalNorm = useCallback(() => {
		if (!requireEndoToothOrToast(activeTooth)) return;
		setCanals(getDefaultCanalsForTooth(activeTooth));
		setStageStamp("COMPLETED");
		showToast(`Восстановлена анатомическая норма зуба #${activeTooth}`, "info", 1800);
	}, [activeTooth]);

	const applyOneClickObturationNorm = useCallback(() => {
		if (!requireEndoToothOrToast(activeTooth)) return;
		const defaultAnatomicalCanals = getDefaultCanalsForTooth(activeTooth);
		const isDeciduous = activeTooth >= 51 && activeTooth <= 85;
		const minWl = isDeciduous ? 5 : 10;
		const updated: EndoCanalData[] = defaultAnatomicalCanals.map((c) => ({
			...c,
			isObliterated: false,
			workingLengthMm: Math.max(minWl, Math.min(35, Math.round((Number(c.workingLengthMm) || getAnatomicalWorkingLength(activeTooth, c.canalName)) * 2) / 2)),
			masterApicalFile: isDeciduous ? "ISO 25 (#25 красный)" : "#25.04",
			taper: isDeciduous ? ".02 (Стандартная 2%)" : ".04 (Конусность 4%)",
			obturationTechnique: isDeciduous
				? "Резорбируемая паста (гидроксид кальция / цинкоксидэвгенол)"
				: "Гуттаперча + эпоксидный полимерный силер латерально",
			sealer: isDeciduous
				? "Резорбируемый герметик"
				: "Эпоксидный полимерный силер",
			apexLocatorReading: "0.0 (Apex)",
			referencePoint: c.referencePoint || "Бугор зуба",
		}));
		setCanals(updated);
		setStageStamp("COMPLETED");
		setIrrigation("NaOCl 3% + EDTA 17% (УЗ-активация)");
		setRotarySystem("Машинная NiTi ротационная система");
		setActiveProtocolId("pulpitis_1visit");
		showToast(
			isDeciduous
				? `Каналы молочного зуба #${activeTooth} обтурированы резорбируемой пастой (норма)!`
				: `Каналы зуба #${activeTooth} запломбированы (физиологическая норма)!`,
			"success",
			2000,
		);
	}, [activeTooth]);

	const applyAllCanalsApex00 = useCallback(() => {
		setCanals((prev) => prev.map((c) => ({ ...c, apexLocatorReading: "0.0 (Apex)" })));
		showToast("Все каналы откалиброваны: 0.0 (Apex)", "success", 1800);
	}, []);

	const quickCanalsState: QuickCanalState[] = useMemo(() => {
		if (activeTooth === null) return [];
		return canals.map((c) => ({
			id: c.id, name: c.canalName,
			workingLengthMm: typeof c.workingLengthMm === "number" && !Number.isNaN(c.workingLengthMm) && c.workingLengthMm > 0
				? c.workingLengthMm
				: getAnatomicalWorkingLength(activeTooth, c.canalName),
			masterApicalFile: c.masterApicalFile || "#25.04", taper: c.taper || ".04",
			obturationType: stageStamp === "TEMP_CAOH2" ? "temp_caoh2" : "gutta_sealer",
			sealer: c.sealer || (stageStamp === "TEMP_CAOH2" ? "Лечебная паста гидроксида кальция Ca(OH)2" : "Эпоксидный полимерный силер"), isObliterated: Boolean(c.isObliterated),
			apexLocatorReading: c.apexLocatorReading || "0.0 (Apex)",
		}));
	}, [canals, stageStamp, activeTooth]);

	const generatedProtocolText = useMemo(() => {
		if (activeTooth === null) return "";
		const protoDef = CANONICAL_ENDO_PROTOCOLS[activeProtocolId];
		if (protoDef) return protoDef.generateSoapNote({ activeTooth, toothAnatomicalName, canals: quickCanalsState });
		return formatEndoClinicalDiaryProtocol({
			toothNumber: activeTooth,
			toothTitle: `Зуб FDI: #${activeTooth} ${toothAnatomicalName} [${stageStamp === "TEMP_CAOH2" ? "ВРЕМЕННАЯ ОБТУРАЦИЯ Ca(OH)2" : "ПОЛНАЯ ОБТУРАЦИЯ ДО АПЕКСА"}]`,
			canals, irrigation, rotarySystem, radiologyControl, notes: "",
		});
	}, [activeProtocolId, activeTooth, toothAnatomicalName, quickCanalsState, stageStamp, canals, irrigation, rotarySystem, radiologyControl]);

	const costEstimate = useMemo(() => {
		if (activeTooth === null) {
			return { totalKopecks: 0n, totalRubles: 0, services: [] };
		}
		return calculateEndoTreatmentCostKopecks({
			toothNumber: activeTooth, canalsCount: canals.length, protocolId: activeProtocolId, withRvg: true,
		});
	}, [activeTooth, canals.length, activeProtocolId]);

	const handleCopyText = useCallback(() => {
		if (activeTooth === null || !generatedProtocolText) {
			showToast("Укажите номер зуба для протокола", "warning", 3000);
			return;
		}
		void copyToClinicClipboard(generatedProtocolText).then((ok) => {
			if (ok) {
				setCopied(true);
				showToast("Протокол скопирован в буфер обмена", "success", 1500);
				setTimeout(() => setCopied(false), 1500);
			} else {
				showToast("Не удалось скопировать протокол", "warning", 2000);
			}
		});
	}, [activeTooth, generatedProtocolText]);

	const handleCopyPatientMemo = useCallback(() => {
		if (!requireEndoToothOrToast(activeTooth, "Укажите номер зуба для памятки")) return;
		const memo = formatEndoPatientMemo({
			clinicName: resolvedClinicName, clinicPhone: resolvedClinicPhone,
			patientName: resolvedPatientName, doctorName: resolvedDoctorName,
			toothNumber: activeTooth, isPermanentObturation: stageStamp === "COMPLETED", isTemporaryCaOh2: stageStamp === "TEMP_CAOH2",
		});
		void copyToClinicClipboard(memo).then((ok) => {
			if (ok) {
				showToast("Памятка для пациента скопирована", "success", 2000);
			} else {
				showToast("Не удалось скопировать памятку для пациента", "warning", 2000);
			}
		});
	}, [resolvedClinicName, resolvedClinicPhone, resolvedPatientName, resolvedDoctorName, activeTooth, stageStamp]);

	const handlePrintWorksheet = useCallback(() => {
		if (!requireEndoToothOrToast(activeTooth, "Укажите номер зуба для печати карты")) return;
		const html = generateEndoCardPrintHtml({
			clinicName: resolvedClinicName,
			clinicPhone: resolvedClinicPhone,
			patientName: resolvedPatientName,
			doctorName: resolvedDoctorName,
			toothNumber: activeTooth,
			toothAnatomicalName,
			stageStamp,
			canals,
			irrigation,
			rotarySystem,
			radiologyControl,
			protocolText: generatedProtocolText,
			totalRubles: costEstimate.totalRubles,
			...(resolvedClinicTimezone ? { clinicTimezone: resolvedClinicTimezone } : {}),
		});
		printHtmlViaIframe(html, "dente-endo-card-print-iframe");
	}, [resolvedClinicName, resolvedClinicPhone, resolvedClinicTimezone, resolvedPatientName, resolvedDoctorName, activeTooth, toothAnatomicalName, stageStamp, canals, irrigation, rotarySystem, radiologyControl, generatedProtocolText, costEstimate.totalRubles]);

	const handleCommitProtocol = useCallback(async () => {
		if (!requireEndoToothOrToast(activeTooth)) return;
		setIsSaving(true);
		const sanitized = sanitizeCanalsForSubmission(canals, activeTooth, stageStamp, getAnatomicalWorkingLength);
		const allApex00 = sanitized.every((c) => !c.apexLocatorReading || c.apexLocatorReading.includes("0.0"));
		const dynamicApexLocator = allApex00 ? "0.0 Apex" : sanitized.map((c) => `${c.canalName}: ${c.apexLocatorReading || "0.0 Apex"}`).join("; ");
		const clinicalData: EndoToothClinicalData = {
			toothNumber: activeTooth, canals: sanitized, irrigation, rotarySystem, radiologyControl,
			apexLocator: dynamicApexLocator, stageStamp, updatedAt: new Date().toISOString(),
		};

		try {
			// Протокол эндодонтического лечения направляется в treatment (SOAP-дневник) и treatmentPlan без засорения objectiveStatus
			useVisitStore.getState().setVisitNoteForm((prev) => {
				const existingTreatment = prev.treatment?.trim() || "";
				const updatedTreatment = existingTreatment ? `${existingTreatment}\n\n${generatedProtocolText}` : generatedProtocolText;
				const existingPlan = prev.treatmentPlan?.trim() || "";
				const updatedPlan = existingPlan ? `${existingPlan}\n\n${generatedProtocolText}` : generatedProtocolText;
				return {
					...prev,
					treatment: updatedTreatment,
					treatmentPlan: updatedPlan,
				};
			});
		} catch (err) {
			clientLogger.warn("Не удалось обновить дневник визита", err, { module: "EndodonticStudioModal" });
		}

		try {
			if (costEstimate.services.length > 0) {
				const store = useVisitStore.getState();
				for (const s of costEstimate.services) {
					store.addCompletedService({
						code: s.code,
						title: s.title,
						price: kopecksToRubles(s.priceKopecks),
						toothNumber: activeTooth,
						toothCode: String(activeTooth),
					});
				}
				store.applyServicesToToothState({
					toothNumber: activeTooth,
					services: costEstimate.services.map((s) => ({
						code: s.code,
						name: s.title,
						price: kopecksToRubles(s.priceKopecks),
						toothNumber: activeTooth,
					})),
				});

				if (typeof window !== "undefined") {
					emitClinicEvent("billing:add-services-to-invoice", {
							toothNumber: activeTooth, teethNumbers: [activeTooth],
							services: costEstimate.services.map((s) => ({
								code: s.code, code804n: s.code, name: s.title, nameRu: s.title,
								price: kopecksToRubles(s.priceKopecks), priceRub: kopecksToRubles(s.priceKopecks),
								amountKopecks: Number(s.priceKopecks), quantity: s.quantity || 1, toothNumber: activeTooth, category: "Эндодонтия",
							})),
						});
				}
			}
		} catch (err) {
			clientLogger.warn("Ошибка применения услуг эндодонтии к визиту/счету", err, { module: "EndodonticStudioModal" });
		}

		// Сквозная связка протокола каналов со списанием расходных материалов на складе по мягкому овердрафту (Soft Negative Stock, Мандат 8aa)
		const materialsEstimate = calculateEndoBillingAndMaterialsEstimate({
			toothNumber: activeTooth,
			canals: sanitized,
			stageStamp,
			obturationTechnique: sanitized[0]?.obturationTechnique,
			sealer: sanitized[0]?.sealer,
		});

		try {
			if (typeof window !== "undefined" && materialsEstimate.materials.length > 0) {
				emitClinicEvent("warehouse:material-deducted", {
						toothNumber: activeTooth,
						stageStamp,
						materials: materialsEstimate.materials,
						allowSoftOverdraft: true,
						reason: `Обтурация каналов зуба #${activeTooth} (Мандат 8aa Soft Negative Stock)`,
					});
				emitClinicEvent("inventory:writeoff-batch", {
						toothNumber: activeTooth,
						stageStamp,
						materials: materialsEstimate.materials,
						allowSoftOverdraft: true,
						reason: `Эндодонтический протокол #${activeTooth} (${stageStamp === "COMPLETED" ? "постоянная обтурация" : "временная паста"})`,
					});
			}
		} catch (err) {
			clientLogger.warn("Ошибка отправки складского события списания", err, { module: "EndodonticStudioModal" });
		}

		const origin = typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
			? window.location.origin
			: "";

		if (origin && materialsEstimate.materials.length > 0) {
			const idempotencyKey = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : undefined;
			void deductEndoInventoryMaterialsApi(
				{
					materials: materialsEstimate.materials.map((m) => ({
						inventoryItemId: m.itemId,
						id: m.itemId,
						itemId: m.itemId,
						name: m.itemName,
						itemName: m.itemName,
						quantity: m.quantity,
						unitCostRub: m.costPriceKopecks ? kopecksToRubles(m.costPriceKopecks) : 0,
					})),
					allowOverdraft: true,
					reason: `Автоматическое списание эндодонтических материалов для зуба #${activeTooth} (Soft Negative Stock)`,
					notes: `Эндодонтический протокол #${activeTooth} (${stageStamp === "COMPLETED" ? "постоянная обтурация" : "временная паста"})`,
				},
				{ baseUrl: origin, idempotencyKey },
			).catch((err: unknown) => {
				clientLogger.error("Ошибка фонового списания материалов", err, { module: "EndodonticStudioModal" });
				showToast("Склад: не удалось списать материалы в фоне — приём можно продолжать, проверьте остатки позже", "warning", 3000);
			});
		}

		let apiSaveFailed = false;
		if (props.onSaveCanals) {
			try {
				await props.onSaveCanals(sanitized, clinicalData);
			} catch (err) {
				clientLogger.error("onSaveCanals handler failed", err, { module: "EndodonticStudioModal" });
				if (!isDemoShowcaseMode()) {
					apiSaveFailed = true;
					showToast("Не удалось сохранить протокол каналов на сервере — проверьте соединение", "warning", 4000);
				}
			}
		} else if (props.patientId && origin) {
			try {
				const idempotencyKey = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : undefined;
				await saveToothEndoProtocolApi(
					props.patientId,
					activeTooth,
					{
						toothNumber: activeTooth,
						canals: sanitized,
						irrigation: clinicalData.irrigation,
						rotarySystem: clinicalData.rotarySystem,
						radiologyControl: clinicalData.radiologyControl,
						apexLocator: clinicalData.apexLocator,
						stageStamp: clinicalData.stageStamp,
						notes: clinicalData.notes,
						visitId: props.visitId,
					},
					{ baseUrl: origin, idempotencyKey },
				);
			} catch (err: unknown) {
				clientLogger.error("Ошибка fallback сохранения каналов в API", err, { module: "EndodonticStudioModal" });
				if (!isDemoShowcaseMode()) {
					apiSaveFailed = true;
					showToast("Ошибка соединения при сохранении протокола каналов на сервере", "error", 4000);
				}
			}
		}
		if (props.onInsertToProtocol) props.onInsertToProtocol(generatedProtocolText, sanitized);
		if (props.onSave) props.onSave(sanitized, generatedProtocolText);

		draftsByTooth.current.clear();
		setIsSaving(false);
		if (!apiSaveFailed) {
			showToast(`Протокол каналов зуба #${activeTooth} сохранён`, "success", 2500);
		}
		handleClose();
	}, [canals, activeTooth, stageStamp, irrigation, rotarySystem, radiologyControl, generatedProtocolText, costEstimate, props, handleClose]);

	if (!props.isOpen) return null;

	const subtitle = [
		props.patientName ? `Пациент: ${props.patientName}` : null,
		props.toothState ?? null,
		isLoadingFromDb ? "Загрузка..." : "Каналы, ирригация и обтурация",
	].filter(Boolean).join(" • ");

	return (
		<ResponsiveModalSurface
			open={props.isOpen}
			onClose={handleClose}
			title={activeTooth !== null ? `Эндодонтическая студия · зуб ${activeTooth}` : "Эндодонтическая студия"}
			subtitle={subtitle}
			size="xl"
			testId="endodontic-studio-modal"
			footer={
				<div className="flex flex-col sm:flex-row sm:flex-nowrap items-stretch sm:items-center justify-between gap-2 w-full">
					<div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 shrink-0">
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handlePrintWorksheet}
							data-testid="endo-print-worksheet-btn"
							className="flex-1 sm:flex-initial h-9 px-2.5 max-md:min-h-[44px]"
							title="Распечатать эндодонтическую карту (А4)"
							leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary)]" />}
						>
							<span className="hidden sm:inline">Печать эндо-карты (А4)</span>
							<span className="sm:hidden">Печать А4</span>
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handleCopyPatientMemo}
							data-testid="endo-copy-patient-memo-btn"
							className="flex-1 sm:flex-initial h-9 px-2.5 max-md:min-h-[44px]"
							title="Скопировать памятку для пациента"
							leftIcon={<Copy className="w-3.5 h-3.5 text-[var(--primary)]" />}
						>
							<span className="hidden sm:inline">Скопировать для пациента</span>
							<span className="sm:hidden">Памятка</span>
						</DenteButton>
					</div>
					<div className="flex flex-wrap sm:flex-nowrap items-center justify-end gap-2 ml-auto w-full sm:w-auto shrink-0">
						<DenteButton
							variant="secondary"
							size="md"
							onClick={handleClose}
							className="px-3 max-md:min-h-[44px]"
						>
							Отмена
						</DenteButton>
						<DenteButton
							variant="primary"
							size="md"
							data-testid="insert-endo-protocol-btn"
							onClick={handleCommitProtocol}
							className="primary-button w-full sm:w-auto px-3.5 min-h-[44px] sm:min-h-[36px] whitespace-nowrap"
							title="Зафиксировать протокол каналов"
							leftIcon={<Check className="w-4 h-4" />}
						>
							{isSaving ? "Сохранение..." : "Зафиксировать протокол каналов"}
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="overflow-x-clip space-y-2 sm:space-y-3.5" data-testid="endo-canal-log-modal">
				{isLoadingFromDb && (
					<div className="text-xs text-[var(--primary)] flex items-center gap-1.5 font-medium">
						<Activity size={13} className="animate-spin" />
						<span>Загрузка данных каналов...</span>
					</div>
				)}
				{activeTooth === null ? (
					<div
						className="p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3"
						data-testid="endo-tooth-picker-empty"
					>
						<div className="space-y-1">
							<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
								Выберите зуб для протокола каналов
							</h4>
							<p className="text-xs text-[var(--ink-muted)] m-0">
								Укажите номер зуба — сразу подставим анатомические каналы, рабочие длины и расчёт.
							</p>
						</div>
						<div className="max-w-md">
							<DenteSelect
								label="Номер зуба"
								ariaLabel="Номер зуба для эндодонтического протокола"
								placeholder="Выберите зуб"
								testId="endo-select-tooth"
								value=""
								onChange={handleSelectTooth}
								options={ENDO_FDI_TOOTH_OPTIONS}
							/>
						</div>
					</div>
				) : (
					<>
						<EndoStudioToolbar
							activeTooth={activeTooth}
							activeProtocolId={activeProtocolId}
							onApplyOneClickObturationNorm={applyOneClickObturationNorm}
							onApplyCanonicalProtocol={applyCanonicalProtocol}
							onApplyAnatomicalNorm={applyAnatomicalNorm}
							onAddCanal={addCanal}
						/>

						<EndoCanalsTableSection
							activeTooth={activeTooth}
							canals={canals}
							onApplyAllCanalsApex00={applyAllCanalsApex00}
							onUpdateCanal={updateCanal}
							onToggleObliteration={toggleObliteration}
							onAdjustLength={adjustLength}
							onUpdateCanalLength={updateCanalLength}
							onRemoveCanal={removeCanal}
						/>
					</>
				)}

				{/* Клинические параметры */}
				<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5">
					<div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
						<div className="min-w-0">
							<DenteSelect
								label="Машинная NiTi-система:"
								value={rotarySystem}
								onChange={setRotarySystem}
								className="[&_button]:h-auto [&_button]:min-h-[36px] [&_button]:py-1.5 [&_button>span]:!whitespace-normal [&_button>span]:!overflow-visible [&_button>span]:!text-clip [&_button>span]:text-left [&_button>span]:leading-snug"
								options={NITI_SYSTEM_OPTIONS.map((s) => ({ value: s, label: s }))}
							/>
						</div>
						<div className="min-w-0">
							<DenteSelect
								label="Ирригация и УЗ-активация:"
								value={irrigation}
								onChange={setIrrigation}
								className="[&_button]:h-auto [&_button]:min-h-[36px] [&_button]:py-1.5 [&_button>span]:!whitespace-normal [&_button>span]:!overflow-visible [&_button>span]:!text-clip [&_button>span]:text-left [&_button>span]:leading-snug"
								options={CANONICAL_IRRIGATION_SOLUTIONS.map((s) => ({ value: s, label: s }))}
							/>
						</div>
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 border-t border-[var(--line)] items-center">
						<div className="min-w-0">
							<DenteSelect
								label="Этап обтурации:"
								value={stageStamp}
								onChange={(v) => {
									if (v === "COMPLETED" || v === "TEMP_CAOH2" || v === "DRAFT") setStageStamp(v);
								}}
								ariaLabel="Клинический штамп этапа лечения"
								className="[&_button]:min-h-[36px] [&_button]:text-xs"
								options={[
									{ value: "COMPLETED", label: "Обтурировано" },
									{ value: "TEMP_CAOH2", label: "Временная обтурация" },
									{ value: "DRAFT", label: "Черновик" },
								]}
							/>
						</div>
						<div className="min-w-0 flex items-center justify-between gap-2 px-1">
							<span className="text-xs font-medium text-[var(--ink-2)]">Предварительный расчёт:</span>
							<div className="flex items-center gap-2">
								<DenteMoney kopecks={costEstimate.totalKopecks} emphasize="default" />
								<span className="text-[11px] text-[var(--muted)]">({costEstimate.services.length} усл.)</span>
							</div>
						</div>
					</div>
				</div>

				{/* Разворачиваемый протокол приёма */}
				<details className="group border border-[var(--line)] rounded-2xl bg-[var(--paper-soft)] overflow-hidden">
					<summary className="flex items-center justify-between p-3 cursor-pointer select-none text-xs font-bold text-[var(--ink)] list-none">
						<div className="flex items-center gap-2"><FileText size={14} className="text-[var(--primary)]" /><span>Сформированный клинический протокол эндодонтии</span></div>
						<ChevronDown size={14} className="text-[var(--muted)] transition-transform duration-200 group-open:rotate-180" />
					</summary>
					<div className="p-3 border-t border-[var(--line)] space-y-2">
						<DenteTextarea
							readOnly
							rows={5}
							value={generatedProtocolText}
							aria-label="Сформированный клинический протокол эндодонтии"
							className="font-mono text-[11px] resize-none bg-[var(--paper)]"
						/>
						<div className="flex justify-end">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={handleCopyText}
								leftIcon={<Copy className="w-3.5 h-3.5" />}
							>
								{copied ? "Скопировано!" : "Скопировать текст"}
							</DenteButton>
						</div>
					</div>
				</details>
			</div>
		</ResponsiveModalSurface>
	);
}

export { EndodonticStudioModal as EndoCanalLogModal };
export type { EndodonticStudioModalProps as EndoCanalLogModalProps };
export default EndodonticStudioModal;
