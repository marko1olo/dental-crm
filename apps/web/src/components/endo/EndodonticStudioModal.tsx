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
import { kopecksToRubles, formatKopecksToRub, type EndoCanalData, type EndoToothClinicalData } from "@dental/shared";
import { getToothAnatomicalNameRu } from "../../lib/clinicalProtocols";
import { showToast } from "../GlobalToast";
import { useVisitStore } from "../../store/visitStore";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { printHtmlViaIframe } from "../documents/printHtmlViaIframe";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { DenteButton } from "../ui/DenteButton";
import { DenteMoney } from "../ui/DenteMoney";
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
	readonly toothNumber?: number | undefined;
	readonly toothState?: string | undefined;
	readonly visitId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly initialCanals?: readonly EndoCanalData[] | undefined;
	readonly initialIrrigation?: string | undefined;
	readonly initialRotarySystem?: string | undefined;
	readonly initialRadiologyControl?: string | undefined;
	readonly onInsertToProtocol?: ((protocolText: string, canals: EndoCanalData[]) => void) | undefined;
	readonly onSaveCanals?: ((canals: EndoCanalData[], clinicalData: EndoToothClinicalData) => Promise<void> | void) | undefined;
	readonly onSave?: ((savedCanals: EndoCanalData[], noteText?: string) => void) | undefined;
}

export function EndodonticStudioModal(props: EndodonticStudioModalProps) {
	const [activeTooth, setActiveTooth] = useState<number>(props.toothNumber || 16);
	const toothAnatomicalName = useMemo(() => getToothAnatomicalNameRu(activeTooth), [activeTooth]);

	// Кэш черновиков каналов по номерам зубов (Мандаты 8zq, 8bn: исключение затирания замеров при смене зуба)
	const draftsByTooth = React.useRef<Map<number, EndoCanalData[]>>(new Map());
	const prevToothRef = React.useRef<number>(props.toothNumber || 16);

	const [canals, setCanals] = useState<EndoCanalData[]>(() => {
		if (props.initialCanals && props.initialCanals.length > 0) return [...props.initialCanals];
		return getDefaultCanalsForTooth(activeTooth);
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

	const resetDraft = useCallback(() => {
		draftsByTooth.current.clear();
		const targetTooth = props.toothNumber || 16;
		prevToothRef.current = targetTooth;
		setActiveTooth(targetTooth);
		setCanals(props.initialCanals?.length ? [...props.initialCanals] : getDefaultCanalsForTooth(targetTooth));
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

	useEffect(() => {
		const targetTooth = props.toothNumber || 16;
		const prevTooth = prevToothRef.current;

		if (prevTooth !== targetTooth) {
			// Сохраняем текущие каналы в кэш перед переключением зуба
			if (canals.length > 0) {
				draftsByTooth.current.set(prevTooth, canals);
			}
			prevToothRef.current = targetTooth;
		}

		setActiveTooth(targetTooth);

		// Проверяем наличие сохраненного черновика для целевого зуба
		const cached = draftsByTooth.current.get(targetTooth);
		if (cached && cached.length > 0) {
			setCanals(cached);
		} else if (props.initialCanals?.length && targetTooth === (props.toothNumber || 16)) {
			setCanals([...props.initialCanals]);
		} else {
			setCanals(getDefaultCanalsForTooth(targetTooth));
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
		if (!props.isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				handleClose();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [props.isOpen, handleClose]);

	useEffect(() => {
		if (!props.isOpen || !props.patientId || props.initialCanals?.length) return;
		let cancelled = false;
		setIsLoadingFromDb(true);
		fetch(`/api/patients/${props.patientId}/tooth-states/${activeTooth}/endo`, { headers: getDenteAuthHeaders() })
			.then((res) => (res.ok ? res.json() : null))
			.then((data) => {
				const payload = data?.data ?? data;
				if (!cancelled && payload?.clinicalData?.canals?.length) {
					setCanals(payload.clinicalData.canals);
					if (payload.clinicalData.rotarySystem) setRotarySystem(payload.clinicalData.rotarySystem);
					if (payload.clinicalData.irrigation) setIrrigation(payload.clinicalData.irrigation);
					if (payload.clinicalData.radiologyControl) setRadiologyControl(payload.clinicalData.radiologyControl);
					if (payload.clinicalData.stageStamp) setStageStamp(payload.clinicalData.stageStamp);
				}
			})
			.catch((err) => {
				clientLogger.error("Ошибка загрузки эндодонтических данных", err, { module: "EndodonticStudioModal" });
			})
			.finally(() => { if (!cancelled) setIsLoadingFromDb(false); });
		return () => { cancelled = true; };
	}, [props.isOpen, props.patientId, activeTooth, props.initialCanals]);

	const updateCanal = useCallback(<K extends keyof EndoCanalData>(id: string, field: K, val: EndoCanalData[K]) => {
		setCanals((prev) => prev.map((c) => (c.id === id ? { ...c, [field]: val } : c)));
	}, []);

	const updateCanalLength = useCallback((id: string, rawVal: number | string) => {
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
		setCanals((prev) => prev.map((c) => {
			if (c.id !== id) return c;
			const isOb = !c.isObliterated;
			return { ...c, isObliterated: isOb, workingLengthMm: isOb ? 0 : getAnatomicalWorkingLength(activeTooth, c.canalName) };
		}));
	}, [activeTooth]);

	const addCanal = useCallback(() => {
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
		setCanals(getDefaultCanalsForTooth(activeTooth));
		setStageStamp("COMPLETED");
		showToast(`Восстановлена анатомическая норма зуба #${activeTooth}`, "info", 1800);
	}, [activeTooth]);

	const applyOneClickObturationNorm = useCallback(() => {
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

	const quickCanalsState: QuickCanalState[] = useMemo(() => canals.map((c) => ({
		id: c.id, name: c.canalName,
		workingLengthMm: typeof c.workingLengthMm === "number" && !Number.isNaN(c.workingLengthMm) && c.workingLengthMm > 0
			? c.workingLengthMm
			: getAnatomicalWorkingLength(activeTooth, c.canalName),
		masterApicalFile: c.masterApicalFile || "#25.04", taper: c.taper || ".04",
		obturationType: stageStamp === "TEMP_CAOH2" ? "temp_caoh2" : "gutta_sealer",
		sealer: c.sealer || "AH Plus", isObliterated: Boolean(c.isObliterated),
		apexLocatorReading: c.apexLocatorReading || "0.0 (Apex)",
	})), [canals, stageStamp, activeTooth]);

	const generatedProtocolText = useMemo(() => {
		const protoDef = CANONICAL_ENDO_PROTOCOLS[activeProtocolId];
		if (protoDef) return protoDef.generateSoapNote({ activeTooth, toothAnatomicalName, canals: quickCanalsState });
		return formatEndoClinicalDiaryProtocol({
			toothNumber: activeTooth,
			toothTitle: `Зуб FDI: #${activeTooth} ${toothAnatomicalName} [${stageStamp === "TEMP_CAOH2" ? "ВРЕМЕННАЯ ОБТУРАЦИЯ Ca(OH)2" : "ПОЛНАЯ ОБТУРАЦИЯ ДО АПЕКСА"}]`,
			canals, irrigation, rotarySystem, radiologyControl, notes: "",
		});
	}, [activeProtocolId, activeTooth, toothAnatomicalName, quickCanalsState, stageStamp, canals, irrigation, rotarySystem, radiologyControl]);

	const costEstimate = useMemo(() => calculateEndoTreatmentCostKopecks({
		toothNumber: activeTooth, canalsCount: canals.length, protocolId: activeProtocolId, withRvg: true,
	}), [activeTooth, canals.length, activeProtocolId]);

	const handleCopyText = useCallback(() => {
		if (typeof navigator !== "undefined" && navigator.clipboard) {
			navigator.clipboard.writeText(generatedProtocolText).then(() => {
				setCopied(true); showToast("Протокол скопирован в буфер обмена", "success", 1500);
				setTimeout(() => setCopied(false), 1500);
			});
		}
	}, [generatedProtocolText]);

	const handleCopyPatientMemo = useCallback(() => {
		const memo = formatEndoPatientMemo({
			clinicName: props.clinicName || "Стоматологическая клиника DENTE", clinicPhone: props.clinicPhone || "+7 (495) 123-45-67",
			patientName: props.patientName || "Пациент", doctorName: props.doctorName || "Лечащий врач",
			toothNumber: activeTooth, isPermanentObturation: stageStamp === "COMPLETED", isTemporaryCaOh2: stageStamp === "TEMP_CAOH2",
		});
		if (typeof navigator !== "undefined" && navigator.clipboard) {
			navigator.clipboard.writeText(memo).then(() => showToast("Памятка для пациента скопирована", "success", 2000));
		}
	}, [props.clinicName, props.clinicPhone, props.patientName, props.doctorName, activeTooth, stageStamp]);

	const handlePrintWorksheet = useCallback(() => {
		const html = generateEndoCardPrintHtml({
			clinicName: props.clinicName || "Стоматологическая клиника DENTE",
			clinicPhone: props.clinicPhone || "+7 (495) 123-45-67",
			patientName: props.patientName || "Пациент",
			doctorName: props.doctorName || "Лечащий врач",
			toothNumber: activeTooth,
			toothAnatomicalName,
			stageStamp,
			canals,
			irrigation,
			rotarySystem,
			radiologyControl,
			protocolText: generatedProtocolText,
			totalRubles: costEstimate.totalRubles,
		});
		printHtmlViaIframe(html, "dente-endo-card-print-iframe");
	}, [props.clinicName, props.clinicPhone, props.patientName, props.doctorName, activeTooth, toothAnatomicalName, stageStamp, canals, irrigation, rotarySystem, radiologyControl, generatedProtocolText, costEstimate.totalRubles]);

	const handleCommitProtocol = useCallback(async () => {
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
			fetch(`${origin}/api/inventory/deduct`, {
				method: "POST",
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
				}),
				body: JSON.stringify({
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
				}),
			})
				.then(async (res) => {
					if (!res.ok) {
						clientLogger.warn("Фоновое списание материалов завершилось с ошибкой", { status: res.status }, { module: "EndodonticStudioModal" });
					}
				})
				.catch((err) => {
					clientLogger.error("Ошибка фонового списания материалов", err, { module: "EndodonticStudioModal" });
					showToast("Склад: задержка фонового списания материалов (Soft Overdraft сохранён)", "warning", 3000);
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
				const res = await fetch(`${origin}/api/patients/${props.patientId}/tooth-states/${activeTooth}/endo`, {
					method: "POST",
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
					}),
					body: JSON.stringify({
						toothNumber: activeTooth,
						canals: sanitized,
						irrigation: clinicalData.irrigation,
						rotarySystem: clinicalData.rotarySystem,
						radiologyControl: clinicalData.radiologyControl,
						apexLocator: clinicalData.apexLocator,
						stageStamp: clinicalData.stageStamp,
						notes: clinicalData.notes,
						visitId: props.visitId,
					}),
				});
				if (!res.ok) {
					clientLogger.warn("Fallback сохранение каналов завершилось с ошибкой", { status: res.status, activeTooth }, { module: "EndodonticStudioModal" });
					if (!isDemoShowcaseMode()) {
						apiSaveFailed = true;
						showToast(`Не удалось сохранить протокол каналов на сервере (${res.status})`, "warning", 4000);
					}
				}
			} catch (err) {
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
			showToast(`Протокол каналов зуба #${activeTooth} успешно зафиксирован!`, "success", 2500);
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
			title={`Эндодонтическая студия · зуб ${activeTooth}`}
			subtitle={subtitle}
			size="xl"
			testId="endodontic-studio-modal"
			footer={
				<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-1.5 sm:gap-2.5 w-full">
					<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
						<div className="flex items-center gap-1.5 sm:gap-2">
							<DenteButton
								variant="secondary"
								size="md"
								onClick={handlePrintWorksheet}
								data-testid="endo-print-worksheet-btn"
								className="flex-1 sm:flex-initial max-md:min-h-[44px]"
								title="Распечатать эндодонтическую карту (А4)"
								leftIcon={<Printer className="w-4 h-4 text-[var(--primary)]" />}
							>
								<span className="hidden sm:inline">Печать эндо-карты (А4)</span>
								<span className="sm:hidden">Печать А4</span>
							</DenteButton>
							<DenteButton
								variant="secondary"
								size="md"
								onClick={handleCopyPatientMemo}
								data-testid="endo-copy-patient-memo-btn"
								className="flex-1 sm:flex-initial max-md:min-h-[44px]"
								title="Скопировать памятку для пациента"
								leftIcon={<Copy className="w-4 h-4 text-[var(--primary)]" />}
							>
								<span className="hidden sm:inline">Скопировать для пациента</span>
								<span className="sm:hidden">Памятка</span>
							</DenteButton>
						</div>
						<div className="flex items-center gap-1.5 sm:gap-2">
							<select
								value={stageStamp}
								onChange={(e) => {
									const v = e.target.value;
									if (v === "COMPLETED" || v === "TEMP_CAOH2" || v === "DRAFT") setStageStamp(v);
								}}
								aria-label="Клинический штамп этапа лечения"
								className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-[36px] h-11 sm:h-9 px-2.5 rounded-xl text-xs font-bold bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] cursor-pointer"
							>
								<option value="COMPLETED">Обтурировано</option>
								<option value="TEMP_CAOH2">Временная обтурация</option>
								<option value="DRAFT">Черновик</option>
							</select>
							<DenteButton
								variant="secondary"
								size="md"
								onClick={handleClose}
								className="max-md:min-h-[44px]"
							>
								Отмена
							</DenteButton>
						</div>
					</div>
					<DenteButton
						variant="primary"
						size="md"
						data-testid="insert-endo-protocol-btn"
						onClick={handleCommitProtocol}
						className="primary-button w-full sm:w-auto min-h-[44px] sm:min-h-[36px] whitespace-nowrap"
						title="Зафиксировать протокол каналов"
						leftIcon={<Check className="w-4 h-4" />}
					>
						{isSaving ? "Сохранение..." : "Зафиксировать протокол каналов"}
					</DenteButton>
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

				{/* Клинические параметры */}
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
					<div className="p-3 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)]">
						<span className="text-[11px] font-bold text-[var(--ink)] block mb-1.5">Машинная NiTi-система:</span>
						<select value={rotarySystem} onChange={(e) => setRotarySystem(e.target.value)} className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-xs text-[var(--ink)] cursor-pointer">
							{NITI_SYSTEM_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
						</select>
					</div>
					<div className="p-3 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)]">
						<span className="text-[11px] font-bold text-[var(--ink)] block mb-1.5">Ирригация и УЗ-активация:</span>
						<select value={irrigation} onChange={(e) => setIrrigation(e.target.value)} className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-xs text-[var(--ink)] cursor-pointer">
							{CANONICAL_IRRIGATION_SOLUTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
						</select>
					</div>
					<div className="p-3 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)]">
						<span className="text-[11px] font-bold text-[var(--ink)] block mb-1.5">Предварительный расчёт:</span>
						<div className="flex items-center justify-between text-xs pt-0.5">
							<DenteMoney kopecks={Math.round(costEstimate.totalRubles * 100)} emphasize="default" />
							<span className="text-[11px] text-[var(--muted)]">({costEstimate.services.length} усл.)</span>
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
						<textarea readOnly rows={5} value={generatedProtocolText} className="w-full p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] font-mono text-[11px] text-[var(--ink)] outline-none resize-none" />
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
