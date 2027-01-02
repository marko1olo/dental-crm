/**
 * useSurgeryHubState.ts — Состояние хирургического хаба у кресла (DENTE CRM).
 * Атомарная батч-имплантация, живой выбор пациента/врача из API, Zero-Leak Draft (Мандаты 8e, 8z, 8bo, 8zq).
 */

import { formatShortEntityCode } from "@dental/shared";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import {
	getPreferredImplantBrandFromStack,
	useEffectiveMaterialStack,
} from "../../hooks/useEffectiveMaterialStack";
import { showToast } from "../GlobalToast";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { clientLogger } from "../../services/logging/clientLogger";
import { usePatientStore } from "../../store/patientStore";
import { useAppStore } from "../../store/appStore";
import { useAppSessionBridgeStore } from "../../store/appSessionBridgeStore";
import { getCachedActiveStaffUser } from "../../services/offline/offlineStorage";
import {
	SURGERY_SCENARIOS, getSurgeryDefaultBatches,
	SURGERY_GRAFT_CATALOG, SURGERY_MEMBRANE_CATALOG, SURGERY_SUTURE_CATALOG,
	findImplantSystemById, calculateSurgeryFinancials, buildSurgicalPostOpMemoText,
	type SurgeryScenarioType, type SurgeryCapType, type MischBoneDensity,
} from "./surgeryCatalogData";
import { isUuid, resolveEffectiveSurgeryPatientId } from "./resolveSurgeryPatient";
import type { ToothImplantSpec } from "./SurgeryImplantParametersSection";
import type { SurgeryHubTab } from "./modules/SurgeryHubNavigation";
import {
	buildImplantBatchPayload, fetchSurgeryPatients, fetchSurgeryDoctors,
	fetchSurgeryImplantStock, fetchSurgeryMaterialsOverdraftStatus, fetchPatientImplantContext, fetchSurgeryPricelist, submitSurgeryToApi,
	type SurgeryPatientOption, type SurgeryDoctorOption, type StockImplantRecord, type BuildImplantBatchPayloadArgs,
	type SurgeryPricelistEntry, type SurgeryMaterialsOverdraftStatus,
} from "./surgeryHubApi";
import {
	buildSurgeryDiaryText, buildSurgeryPassportData,
	type ChairsideSurgerySavedProtocolData, type UseSurgeryHubStateParams,
} from "./surgeryProtocolHelpers";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { getErrorStatus } from "../../lib/apiResponseHandler";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";

export function resolveSurgeryLoadErrorMessage(err: unknown): string {
	const status = getErrorStatus(err);
	if (status === 401) {
		return "Требуется авторизация. Войдите в систему повторно.";
	}
	if (status === 403) {
		return "Недостаточно прав для загрузки данных хирургического хаба.";
	}
	if (err instanceof Error && err.message && /[А-Яа-яЁё]/.test(err.message)) {
		return err.message;
	}
	if (status !== null) {
		return `Ошибка загрузки данных хирургического хаба (HTTP ${status}).`;
	}
	return "Ошибка загрузки данных хирургического хаба";
}

export {
	buildImplantBatchPayload,
	type SurgeryPatientOption, type SurgeryDoctorOption, type StockImplantRecord,
	type BuildImplantBatchPayloadArgs, type ChairsideSurgerySavedProtocolData, type UseSurgeryHubStateParams,
};

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

const BONE_DENSITIES: readonly MischBoneDensity[] = ["D1", "D2", "D3", "D4"];

function toMischBoneDensity(val: unknown): MischBoneDensity | null {
	if (typeof val === "string") {
		for (const d of BONE_DENSITIES) {
			if (d === val) return d;
		}
	}
	return null;
}

function isPrimaryToothFdi(tooth: number): boolean {
	return tooth >= 51 && tooth <= 85;
}

function normalizeInitialTeeth(
	initialScenario: SurgeryScenarioType,
	initialTooth: number | null,
	initialTeeth: readonly number[] | undefined,
): { toothFdi: number | null; selectedTeeth: number[]; rejectedPrimaryTooth: boolean } {
	const raw = initialTeeth?.length ? [...initialTeeth] : initialTooth !== null ? [initialTooth] : [];
	if (initialScenario !== "implant") {
		return { toothFdi: raw[0] ?? initialTooth, selectedTeeth: raw, rejectedPrimaryTooth: false };
	}
	const permanent = raw.filter((t) => !isPrimaryToothFdi(t));
	return {
		toothFdi: permanent[0] ?? null,
		selectedTeeth: permanent,
		rejectedPrimaryTooth: raw.some(isPrimaryToothFdi),
	};
}

export function useSurgeryHubState(params: UseSurgeryHubStateParams) {
	const {
		isOpen, onClose,
		patientName: propPatientName, patientId: propPatientId,
		doctorName: propDoctorName, doctorId: propDoctorId,
		initialTooth = null, initialScenario = "implant", initialTab = "protocol",
		inventoryOverdraftActive = false,
		initialBrand, initialDiameterMm, initialLengthMm, initialTorqueNcm,
		initialLotNumber, initialBoneGraft, initialMembrane, initialSuture, initialTeeth,
		onSaveProtocol, onInsertIntoDiary, materialStack: overrideMaterialStack,
	} = params;

	const { stack: effectiveMaterialStack } = useEffectiveMaterialStack({
		overrideStack: overrideMaterialStack,
	});
	const clinicImplantBrand = getPreferredImplantBrandFromStack(effectiveMaterialStack);
	const clinicGraft = effectiveMaterialStack.boneGraft ?? "";
	const clinicMembrane = effectiveMaterialStack.barrierMembrane ?? "";
	const clinicSuture = effectiveMaterialStack.sutures ?? "";

	const storePatientId = usePatientStore((s) => s.selectedPatientId);
	const storePatientCore = usePatientStore((s) => s.patientCoreDraft);
	const appActiveDoctorName = useAppStore((s) => s.activeDoctorName);
	const appDashboard = useAppStore((s) => s.dashboard);
	const bridgedStaffUser = useAppSessionBridgeStore(
		(s) => s.session?.sessionAuth?.activeStaffUser ?? null,
	);
	const initialSystem = useMemo(
		() => (initialBrand?.trim() ? findImplantSystemById(initialBrand) : null),
		[initialBrand],
	);

	const [manualPatient, setManualPatient] = useState<SurgeryPatientOption | null>(null);
	const [manualDoctor, setManualDoctor] = useState<SurgeryDoctorOption | null>(null);
	const [livePatients, setLivePatients] = useState<readonly SurgeryPatientOption[]>([]);
	const [liveDoctors, setLiveDoctors] = useState<readonly SurgeryDoctorOption[]>([]);
	const [patientSearchQuery, setPatientSearchQuery] = useState<string>("");
	const [isLoadingPatients, setIsLoadingPatients] = useState<boolean>(false);
	const [isLoadingDoctors, setIsLoadingDoctors] = useState<boolean>(false);
	const [apiLoadError, setApiLoadError] = useState<string | null>(null);
	const lastNotifiedErrorRef = useRef<string | null>(null);

	const reportApiLoadError = useCallback((context: string, err: unknown) => {
		const msg = resolveSurgeryLoadErrorMessage(err);
		clientLogger.warn(`[useSurgeryHubState] ${context}`, err, { module: "useSurgeryHubState" });
		setApiLoadError(msg);
		if (lastNotifiedErrorRef.current !== msg) {
			lastNotifiedErrorRef.current = msg;
			showToast(msg, "error");
		}
	}, []);

	const effectivePatient = useMemo(() => {
		if (manualPatient) return { id: manualPatient.id, name: manualPatient.fullName, isBound: isUuid(manualPatient.id) || Boolean(manualPatient.id) };
		if (propPatientName?.trim() && propPatientId?.trim()) return { id: propPatientId.trim(), name: propPatientName.trim(), isBound: true };
		const targetId = propPatientId?.trim() || storePatientId?.trim() || appDashboard?.activeVisit?.patientId?.trim() || "";
		if (appDashboard?.patients?.length) {
			const found = targetId ? appDashboard.patients.find((p) => p.id === targetId) : (propPatientName ? appDashboard.patients.find((p) => p.fullName === propPatientName) : undefined);
			if (found) return { id: found.id, name: found.fullName, isBound: true };
		}
		if (propPatientName?.trim()) return { id: targetId, name: propPatientName.trim(), isBound: Boolean(targetId) };
		if (storePatientCore?.fullName?.trim()) {
			const boundId = targetId || storePatientId?.trim() || "";
			return { id: boundId, name: storePatientCore.fullName.trim(), isBound: Boolean(boundId) };
		}
		if (targetId) {
			const shortPatientCode = formatShortEntityCode(targetId, 8);
			return { id: targetId, name: shortPatientCode ? `Карта ${shortPatientCode}` : "", isBound: true };
		}
		return { id: "", name: "Пациент не выбран", isBound: false };
	}, [manualPatient, propPatientName, propPatientId, storePatientId, appDashboard, storePatientCore]);

	const effectiveDoctor = useMemo(() => {
		const matchLiveDoctor = (idCandidate: string, nameCandidate: string) => {
			if (liveDoctors.length === 0) return null;
			if (idCandidate) {
				const byId = liveDoctors.find((d) => d.id === idCandidate);
				if (byId) return byId;
			}
			if (nameCandidate) {
				const normalized = nameCandidate.toLowerCase();
				const byName = liveDoctors.find((d) => d.fullName.toLowerCase() === normalized);
				if (byName) return byName;
			}
			return null;
		};
		if (manualDoctor) return { id: manualDoctor.id, name: manualDoctor.fullName, isBound: Boolean(manualDoctor.id || manualDoctor.fullName) };
		if (propDoctorName?.trim()) {
			const cleanName = propDoctorName.trim();
			const matched = matchLiveDoctor(propDoctorId?.trim() || "", cleanName);
			return { id: matched?.id || propDoctorId?.trim() || "", name: matched?.fullName || cleanName, isBound: true };
		}
		if (bridgedStaffUser?.fullName?.trim()) {
			const cleanName = bridgedStaffUser.fullName.trim();
			const matched = matchLiveDoctor(bridgedStaffUser.id || propDoctorId?.trim() || "", cleanName);
			return { id: matched?.id || bridgedStaffUser.id || propDoctorId?.trim() || "", name: matched?.fullName || cleanName, isBound: true };
		}
		if (appActiveDoctorName?.trim()) {
			const cleanName = appActiveDoctorName.trim();
			const matched = matchLiveDoctor(propDoctorId?.trim() || "", cleanName);
			return { id: matched?.id || propDoctorId?.trim() || "", name: matched?.fullName || cleanName, isBound: true };
		}
		const rawVisit: unknown = appDashboard?.activeVisit;
		const visit = isPlainRecord(rawVisit) ? rawVisit : null;
		const visitDoctorName = typeof visit?.doctorName === "string" ? visit.doctorName.trim() : "";
		if (visitDoctorName) {
			const visitDoctorId = typeof visit?.doctorId === "string" ? visit.doctorId : (propDoctorId?.trim() || "");
			const matched = matchLiveDoctor(visitDoctorId, visitDoctorName);
			return { id: matched?.id || visitDoctorId, name: matched?.fullName || visitDoctorName, isBound: Boolean(visitDoctorId || visitDoctorName) };
		}
		const cachedStaff = getCachedActiveStaffUser();
		const cachedName = cachedStaff && isPlainRecord(cachedStaff) && typeof cachedStaff.fullName === "string"
			? cachedStaff.fullName.trim()
			: "";
		const cachedId = cachedStaff && isPlainRecord(cachedStaff) && typeof cachedStaff.id === "string"
			? cachedStaff.id.trim()
			: "";
		if (cachedName) {
			const matched = matchLiveDoctor(cachedId, cachedName);
			return { id: matched?.id || cachedId, name: matched?.fullName || cachedName, isBound: true };
		}
		if (liveDoctors.length === 1 && liveDoctors[0]) {
			return { id: liveDoctors[0].id, name: liveDoctors[0].fullName, isBound: true };
		}
		return { id: propDoctorId?.trim() || "", name: "Врач не выбран", isBound: false };
	}, [manualDoctor, propDoctorName, propDoctorId, bridgedStaffUser, appActiveDoctorName, appDashboard, liveDoctors]);

	const [activeScenario, setActiveScenario] = useState<SurgeryScenarioType>(initialScenario);
	const [activeTab, setActiveTab] = useState<SurgeryHubTab>(initialTab);
	const initialSelection = normalizeInitialTeeth(initialScenario, initialTooth, initialTeeth);
	const [toothFdi, setToothFdi] = useState<number | null>(initialSelection.toothFdi);
	const [selectedTeeth, setSelectedTeeth] = useState<number[]>(initialSelection.selectedTeeth);
	const [toothValidationHint, setToothValidationHint] = useState<string | null>(
		initialSelection.rejectedPrimaryTooth ? "Для имплантации выберите постоянный зуб от 11 до 48" : null,
	);
	const [isOverdraftNoticeDismissed, setIsOverdraftNoticeDismissed] = useState<boolean>(false);
	const [materialsOverdraftStatus, setMaterialsOverdraftStatus] = useState<SurgeryMaterialsOverdraftStatus | null>(null);
	const [manualSelectedBrand, setSelectedBrand] = useState<string>(initialBrand?.trim() || initialSystem?.brandName || "");
	const selectedBrand = manualSelectedBrand || clinicImplantBrand;
	const [diameterMm, setDiameterMm] = useState<number>(initialDiameterMm ?? initialSystem?.defaultDiameterMm ?? 0);
	const [lengthMm, setLengthMm] = useState<number>(initialLengthMm ?? initialSystem?.defaultLengthMm ?? 0);
	const [torqueNcm, setTorqueNcm] = useState<number>(initialTorqueNcm ?? initialSystem?.defaultTorqueNcm ?? 0);
	const [boneDensity, setBoneDensity] = useState<MischBoneDensity | "">("");
	const [anesthesiaProtocol, setAnesthesiaProtocol] = useState<string>("");
	const [incisionProtocol, setIncisionProtocol] = useState<string>("");
	const [boneBedProtocol, setBoneBedProtocol] = useState<string>("");
	const [isqValue, setIsqValue] = useState<number>(0);
	const [capType, setCapType] = useState<SurgeryCapType>("");
	const [lotNumber, setLotNumber] = useState<string>(() => initialLotNumber || "");
	const [serialNumber, setSerialNumber] = useState<string>("");
	const [catalogArticle, setCatalogArticle] = useState<string>(initialSystem?.defaultArticle || "");
	const [isGuidedSurgery, setIsGuidedSurgery] = useState<boolean>(false);
	const [guidedSleeveDiameterMm, setGuidedSleeveDiameterMm] = useState<number>(5.0);
	const [guidedSleeveOffsetMm, setGuidedSleeveOffsetMm] = useState<number>(2.0);
	const [surgicalGuideTemplateId, setSurgicalGuideTemplateId] = useState<string>("");
	const [manualSelectedGraft, setSelectedGraft] = useState<string>(initialBoneGraft || "");
	const [manualSelectedMembrane, setSelectedMembrane] = useState<string>(initialMembrane || "");
	const [manualSelectedSuture, setSelectedSuture] = useState<string>(initialSuture || "");
	const selectedGraft =
		manualSelectedGraft ||
		clinicGraft ||
		(activeScenario === "sinus_gbr" ? (SURGERY_GRAFT_CATALOG[0]?.name || "") : "");
	const selectedMembrane =
		manualSelectedMembrane ||
		clinicMembrane ||
		(activeScenario === "sinus_gbr" ? (SURGERY_MEMBRANE_CATALOG[0]?.name || "") : "");
	const selectedSuture =
		manualSelectedSuture ||
		clinicSuture ||
		(activeScenario === "sinus_gbr" ? (SURGERY_SUTURE_CATALOG[0]?.name || "") : "");
	const [livePricelistMap, setLivePricelistMap] = useState<Map<string, SurgeryPricelistEntry>>(() => new Map());
	const [stockImplants, setStockImplants] = useState<readonly StockImplantRecord[]>([]);
	const [selectedInventoryItemId, setSelectedInventoryItemId] = useState<string | null>(null);
	const [apiPassportData, setApiPassportData] = useState<Record<string, unknown> | null>(null);
	const [activeEditingTooth, setActiveEditingTooth] = useState<number | null>(initialSelection.toothFdi);
	const [perToothSpecs, setPerToothSpecs] = useState<Record<number, ToothImplantSpec>>({});
	const clinicTimezone = useEffectiveClinicTimezone();
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const isSavingRef = useRef<boolean>(false);
	const patientReqSeqRef = useRef<number>(0);
	const metaReqSeqRef = useRef<number>(0);
	const implantCtxReqSeqRef = useRef<number>(0);
	const userEditedFieldsRef = useRef<Set<keyof ToothImplantSpec>>(new Set());
	const patientHydratedStockFieldsRef = useRef<Set<"lotNumber" | "serialNumber" | "catalogArticle">>(new Set());
	const selectedTeethRef = useRef<number[]>(initialSelection.selectedTeeth);
	const perToothSpecsRef = useRef<Record<number, ToothImplantSpec>>({});
	selectedTeethRef.current = selectedTeeth;
	perToothSpecsRef.current = perToothSpecs;

	useEffect(() => {
		if (!isOpen || typeof fetch !== "function") return;
		const reqSeq = ++patientReqSeqRef.current;
		let isCancelled = false;
		const timer = setTimeout(() => {
			setIsLoadingPatients(true);
			void fetchSurgeryPatients(patientSearchQuery)
				.then((rows) => {
					if (!isCancelled && reqSeq === patientReqSeqRef.current) {
						setLivePatients(rows);
						setApiLoadError(null);
					}
				})
				.catch((err) => {
					if (!isCancelled && reqSeq === patientReqSeqRef.current) {
						reportApiLoadError("Ошибка загрузки пациентов", err);
					}
				})
				.finally(() => {
					if (!isCancelled && reqSeq === patientReqSeqRef.current) {
						setIsLoadingPatients(false);
					}
				});
		}, patientSearchQuery.trim() ? 220 : 0);
		return () => { isCancelled = true; clearTimeout(timer); };
	}, [isOpen, patientSearchQuery, reportApiLoadError]);

	useEffect(() => {
		if (!isOpen || typeof fetch !== "function") return;
		const reqSeq = ++metaReqSeqRef.current;
		let isCancelled = false;
		setIsLoadingDoctors(true);
		void fetchSurgeryDoctors()
			.then((rows) => { if (!isCancelled && reqSeq === metaReqSeqRef.current) setLiveDoctors(rows); })
			.catch((err) => { if (!isCancelled && reqSeq === metaReqSeqRef.current) reportApiLoadError("Ошибка загрузки врачей", err); })
			.finally(() => { if (!isCancelled && reqSeq === metaReqSeqRef.current) setIsLoadingDoctors(false); });
		void fetchSurgeryImplantStock()
			.then((implants) => { if (!isCancelled && reqSeq === metaReqSeqRef.current && implants.length > 0) setStockImplants(implants); })
			.catch((err) => { if (!isCancelled && reqSeq === metaReqSeqRef.current) reportApiLoadError("Ошибка загрузки остатков имплантов", err); });
		void fetchSurgeryPricelist()
			.then((map) => { if (!isCancelled && reqSeq === metaReqSeqRef.current && map.size > 0) setLivePricelistMap(map); })
			.catch((err) => { if (!isCancelled && reqSeq === metaReqSeqRef.current) reportApiLoadError("Ошибка загрузки прейскуранта", err); });
		void fetchSurgeryMaterialsOverdraftStatus()
			.then((status) => { if (!isCancelled && reqSeq === metaReqSeqRef.current) setMaterialsOverdraftStatus(status); })
			.catch((err) => {
				if (!isCancelled && reqSeq === metaReqSeqRef.current) {
					clientLogger.warn("[useSurgeryHubState] Проверка овердрафта материалов недоступна", err, { module: "useSurgeryHubState" });
				}
			});
		return () => { isCancelled = true; };
	}, [isOpen, reportApiLoadError]);

	useEffect(() => {
		if (!isOpen || typeof fetch !== "function" || !isUuid(effectivePatient.id)) return;
		const reqSeq = ++implantCtxReqSeqRef.current;
		let isCancelled = false;
		void fetchPatientImplantContext(effectivePatient.id, toothFdi)
			.then((ctx) => {
				if (isCancelled || reqSeq !== implantCtxReqSeqRef.current || !ctx) return;
				const { matched, passport, resolvedBrandName } = ctx;
				const edited = userEditedFieldsRef.current;
				const hydrated = patientHydratedStockFieldsRef.current;
				if (passport) {
					setApiPassportData(passport);
					if (passport.lotNumber && !edited.has("lotNumber")) {
						setLotNumber(String(passport.lotNumber));
						hydrated.add("lotNumber");
					}
					if (passport.serialNumber && !edited.has("serialNumber")) {
						setSerialNumber(String(passport.serialNumber));
						hydrated.add("serialNumber");
					}
					if (passport.diameterMm && !edited.has("diameterMm")) setDiameterMm(Number(passport.diameterMm));
					if (passport.lengthMm && !edited.has("lengthMm")) setLengthMm(Number(passport.lengthMm));
					if (passport.torqueNcm && !edited.has("torqueNcm")) setTorqueNcm(Number(passport.torqueNcm));
					if (passport.baselineIsq && !edited.has("isqValue")) setIsqValue(Number(passport.baselineIsq));
					const passportBoneDensity = toMischBoneDensity(passport.boneDensityClass);
					if (passportBoneDensity) {
						setBoneDensity(passportBoneDensity);
					}
				}
				if (resolvedBrandName) setSelectedBrand(resolvedBrandName);
				if (matched.implantDiameterMm != null && Number(matched.implantDiameterMm) > 0 && !edited.has("diameterMm")) setDiameterMm(Number(matched.implantDiameterMm));
				if (matched.implantLengthMm != null && Number(matched.implantLengthMm) > 0 && !edited.has("lengthMm")) setLengthMm(Number(matched.implantLengthMm));
				if (matched.finalInsertionTorqueNcm != null && Number(matched.finalInsertionTorqueNcm) > 0 && !edited.has("torqueNcm")) setTorqueNcm(Number(matched.finalInsertionTorqueNcm));
				const matchedBoneDensity = toMischBoneDensity(matched.boneDensityClass);
				if (matchedBoneDensity) {
					setBoneDensity(matchedBoneDensity);
				}
				if (matched.lotNumber && !edited.has("lotNumber")) {
					setLotNumber(String(matched.lotNumber));
					hydrated.add("lotNumber");
				}
				if (matched.serialNumber && !edited.has("serialNumber")) {
					setSerialNumber(String(matched.serialNumber));
					hydrated.add("serialNumber");
				}
				if (matched.catalogArticle && !edited.has("catalogArticle")) {
					setCatalogArticle(String(matched.catalogArticle));
					hydrated.add("catalogArticle");
				}
			})
			.catch((err) => {
				if (!isCancelled && reqSeq === implantCtxReqSeqRef.current) {
					reportApiLoadError("Ошибка гидратации имплантов пациента", err);
				}
			});
		return () => { isCancelled = true; };
	}, [isOpen, effectivePatient.id, toothFdi, reportApiLoadError]);

	const matchedStockItem = useMemo(() => {
		const brandLower = selectedBrand.trim().toLowerCase();
		if (!brandLower) return null;
		if (stockImplants.length > 0) {
			const exact = stockImplants.find((item) => {
				const name = (item.name || "").toLowerCase();
				return name.includes(brandLower) && (name.includes(`${diameterMm}`) || name.includes(`ø${diameterMm}`)) && name.includes(`${lengthMm}`);
			});
			if (exact) return exact;
			const brandOnly = stockImplants.find((item) => (item.name || "").toLowerCase().includes(brandLower));
			if (brandOnly) return brandOnly;
		}
		return (
			getSurgeryDefaultBatches().find((b) => (b.brand.toLowerCase() === brandLower || brandLower.includes(b.brand.toLowerCase())) && b.diameterMm === diameterMm && b.lengthMm === lengthMm)
			|| getSurgeryDefaultBatches().find((b) => b.brand.toLowerCase() === brandLower || brandLower.includes(b.brand.toLowerCase()))
			|| null
		);
	}, [stockImplants, selectedBrand, diameterMm, lengthMm]);

	useEffect(() => {
		if (!matchedStockItem) return;
		const edited = userEditedFieldsRef.current;
		const hydrated = patientHydratedStockFieldsRef.current;
		if (matchedStockItem.lotNumber && !edited.has("lotNumber") && !hydrated.has("lotNumber")) {
			setLotNumber(matchedStockItem.lotNumber);
		}
		if ("sku" in matchedStockItem && matchedStockItem.sku && !edited.has("catalogArticle") && !hydrated.has("catalogArticle")) {
			setCatalogArticle(matchedStockItem.sku);
		}
		if ("serialNumber" in matchedStockItem && matchedStockItem.serialNumber && !edited.has("serialNumber") && !hydrated.has("serialNumber")) {
			setSerialNumber(matchedStockItem.serialNumber);
		}
		setSelectedInventoryItemId(matchedStockItem.id);
	}, [matchedStockItem]);

	const effectiveInventoryItemId = useMemo(() => {
		const candidate = selectedInventoryItemId || matchedStockItem?.id || null;
		return isUuid(candidate) ? candidate : undefined;
	}, [selectedInventoryItemId, matchedStockItem]);

	const scenarioConfig = SURGERY_SCENARIOS[activeScenario];
	const currentSystem = useMemo(
		() => (selectedBrand.trim() ? findImplantSystemById(selectedBrand) : null),
		[selectedBrand],
	);

	const resetDraftState = useCallback(() => {
		const resetSelection = normalizeInitialTeeth(initialScenario, initialTooth, initialTeeth);
		const sys = initialBrand?.trim() ? findImplantSystemById(initialBrand) : null;
		setActiveScenario(initialScenario);
		setActiveTab(initialTab);
		setToothFdi(resetSelection.toothFdi);
		setSelectedTeeth(resetSelection.selectedTeeth);
		setToothValidationHint(
			resetSelection.rejectedPrimaryTooth ? "Для имплантации выберите постоянный зуб от 11 до 48" : null,
		);
		setIsOverdraftNoticeDismissed(false);
		setSelectedBrand(initialBrand?.trim() || sys?.brandName || "");
		setDiameterMm(initialDiameterMm ?? sys?.defaultDiameterMm ?? 0);
		setLengthMm(initialLengthMm ?? sys?.defaultLengthMm ?? 0);
		setTorqueNcm(initialTorqueNcm ?? sys?.defaultTorqueNcm ?? 0);
		setBoneDensity("");
		setAnesthesiaProtocol("");
		setIncisionProtocol("");
		setBoneBedProtocol("");
		setIsqValue(0);
		setCapType("");
		setLotNumber(initialLotNumber || "");
		setSerialNumber("");
		setCatalogArticle(sys?.defaultArticle || "");
		setIsGuidedSurgery(false);
		setGuidedSleeveDiameterMm(5.0);
		setGuidedSleeveOffsetMm(2.0);
		setSurgicalGuideTemplateId("");
		setSelectedInventoryItemId(null);
		setApiPassportData(null);
		setActiveEditingTooth(resetSelection.toothFdi);
		setPerToothSpecs({});
		setManualPatient(null);
		setManualDoctor(null);
		setSelectedGraft(initialBoneGraft || "");
		setSelectedMembrane(initialMembrane || "");
		setSelectedSuture(initialSuture || "");
		setPatientSearchQuery("");
		setApiLoadError(null);
		lastNotifiedErrorRef.current = null;
		implantCtxReqSeqRef.current += 1;
		userEditedFieldsRef.current.clear();
		patientHydratedStockFieldsRef.current.clear();
		selectedTeethRef.current = resetSelection.selectedTeeth;
		perToothSpecsRef.current = {};
	}, [initialTooth, initialScenario, initialTab, initialTeeth, initialBrand, initialDiameterMm, initialLengthMm, initialTorqueNcm, initialLotNumber, initialBoneGraft, initialMembrane, initialSuture]);

	const buildCurrentFlatSpec = useCallback((): ToothImplantSpec => ({
		diameterMm, lengthMm, torqueNcm, isqValue, capType, lotNumber, serialNumber, catalogArticle,
	}), [diameterMm, lengthMm, torqueNcm, isqValue, capType, lotNumber, serialNumber, catalogArticle]);

	const getToothSpec = useCallback((toothNum: number): ToothImplantSpec => {
		const stored = perToothSpecs[toothNum];
		if (stored) return stored;
		return {
			...buildCurrentFlatSpec(),
			lotNumber: toothNum === activeEditingTooth ? lotNumber : "",
			serialNumber: toothNum === activeEditingTooth ? serialNumber : "",
		};
	}, [perToothSpecs, buildCurrentFlatSpec, activeEditingTooth, lotNumber, serialNumber]);

	const updateActiveImplantSpec = useCallback((patch: Partial<ToothImplantSpec>) => {
		if (patch.diameterMm !== undefined) {
			userEditedFieldsRef.current.add("diameterMm");
			setDiameterMm(patch.diameterMm);
		}
		if (patch.lengthMm !== undefined) {
			userEditedFieldsRef.current.add("lengthMm");
			setLengthMm(patch.lengthMm);
		}
		if (patch.torqueNcm !== undefined) {
			userEditedFieldsRef.current.add("torqueNcm");
			setTorqueNcm(patch.torqueNcm);
		}
		if (patch.isqValue !== undefined) {
			userEditedFieldsRef.current.add("isqValue");
			setIsqValue(patch.isqValue);
		}
		if (patch.capType !== undefined) {
			userEditedFieldsRef.current.add("capType");
			setCapType(patch.capType);
		}
		if (patch.lotNumber !== undefined) {
			userEditedFieldsRef.current.add("lotNumber");
			setLotNumber(patch.lotNumber);
		}
		if (patch.serialNumber !== undefined) {
			userEditedFieldsRef.current.add("serialNumber");
			setSerialNumber(patch.serialNumber);
		}
		if (patch.catalogArticle !== undefined) {
			userEditedFieldsRef.current.add("catalogArticle");
			setCatalogArticle(patch.catalogArticle);
		}
		if (activeEditingTooth === null) return;
		const nextSpecs = {
			...perToothSpecsRef.current,
			[activeEditingTooth]: { ...(perToothSpecsRef.current[activeEditingTooth] ?? buildCurrentFlatSpec()), ...patch },
		};
		perToothSpecsRef.current = nextSpecs;
		setPerToothSpecs(nextSpecs);
	}, [activeEditingTooth, buildCurrentFlatSpec]);

	const handleSelectActiveEditingTooth = useCallback((targetTooth: number) => {
		const prev = perToothSpecsRef.current;
		const withCurrent = activeEditingTooth !== null && !prev[activeEditingTooth]
			? { ...prev, [activeEditingTooth]: buildCurrentFlatSpec() }
			: prev;
		const nextSpec = withCurrent[targetTooth] ?? { ...buildCurrentFlatSpec(), lotNumber: "", serialNumber: "" };
		const nextSpecs = withCurrent[targetTooth] ? withCurrent : { ...withCurrent, [targetTooth]: nextSpec };
		perToothSpecsRef.current = nextSpecs;
		setPerToothSpecs(nextSpecs);
		setDiameterMm(nextSpec.diameterMm);
		setLengthMm(nextSpec.lengthMm);
		setTorqueNcm(nextSpec.torqueNcm);
		setIsqValue(nextSpec.isqValue);
		setCapType(nextSpec.capType);
		setLotNumber(nextSpec.lotNumber);
		setSerialNumber(nextSpec.serialNumber);
		setCatalogArticle(nextSpec.catalogArticle);
		setActiveEditingTooth(targetTooth);
	}, [activeEditingTooth, buildCurrentFlatSpec]);

	const handleSelectScenario = useCallback((scen: SurgeryScenarioType) => {
		setActiveScenario(scen);
		if (scen === "sinus_gbr") {
			setToothValidationHint(null);
		} else if (scen === "implant") {
			if (!initialBoneGraft) setSelectedGraft("");
			if (!initialMembrane) setSelectedMembrane("");
			if (!initialSuture) setSelectedSuture("");
			const permanent = selectedTeeth.filter((t) => !isPrimaryToothFdi(t));
			const hadPrimary = selectedTeeth.some(isPrimaryToothFdi) || (toothFdi !== null && isPrimaryToothFdi(toothFdi));
			setSelectedTeeth(permanent);
			setToothFdi(permanent[0] ?? null);
			setActiveEditingTooth((prev) => (prev !== null && permanent.includes(prev) ? prev : (permanent[0] ?? null)));
			setToothValidationHint(hadPrimary ? "Для имплантации выберите постоянный зуб от 11 до 48" : null);
		} else {
			setToothValidationHint(null);
		}
	}, [initialBoneGraft, initialMembrane, initialSuture, selectedTeeth, toothFdi]);

	const closeAndReset = useCallback(() => { resetDraftState(); onClose(); }, [resetDraftState, onClose]);
	const handleClose = useCallback(() => {
		if (isSavingRef.current) return;
		closeAndReset();
	}, [closeAndReset]);

	const prevExternalPatientRef = useRef(propPatientId ?? storePatientId ?? "");
	useEffect(() => {
		const nextExtId = propPatientId ?? storePatientId ?? "";
		if (prevExternalPatientRef.current !== nextExtId) {
			prevExternalPatientRef.current = nextExtId;
			resetDraftState();
		}
	}, [propPatientId, storePatientId, resetDraftState]);

	useEffect(() => { if (!isOpen) resetDraftState(); }, [isOpen, resetDraftState]);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isOpen) handleClose(); };
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [isOpen, handleClose]);

	const handleSelectBrand = useCallback((brand: string) => {
		setSelectedBrand(brand);
		setSelectedInventoryItemId(null);
		userEditedFieldsRef.current.clear();
		patientHydratedStockFieldsRef.current.clear();
		const sys = findImplantSystemById(brand);
		if (!sys) return;
		setDiameterMm(sys.defaultDiameterMm);
		setLengthMm(sys.defaultLengthMm);
		setCatalogArticle(sys.defaultArticle);
		setLotNumber(sys.defaultLotNumber);
		setSerialNumber(sys.defaultSerialNumber);
		setTorqueNcm(sys.defaultTorqueNcm);
		perToothSpecsRef.current = {};
		setPerToothSpecs({});
	}, []);

	const handleApplyPhysiologicalNorm = useCallback(() => {
		if (activeScenario === "implant") {
			setAnesthesiaProtocol("Инфильтрационная анестезия 1.7 мл");
			setIncisionProtocol("По гребню альвеолы, лоскут отслоен");
			setBoneBedProtocol("Препарирование фрезами с NaCl 0.9%");
			setTorqueNcm(35);
			setCapType("fdm");
			setBoneDensity("D2");
			setIsqValue(74);
			showToast("✓ Стандартный протокол имплантации без осложнений: 35 Н·см, ФДМ, D2 (ISQ 74)", "success");
		} else if (activeScenario === "extraction") {
			showToast("✓ Стандартное атравматичное удаление: кюретаж, гемостаз, швы ПГА 4-0", "success");
		} else if (activeScenario === "sinus_gbr") {
			showToast("✓ Стандартный синус-лифтинг: ксеногенный гранулят 0.5 г и резорбируемая мембрана 16×22", "success");
		} else {
			showToast("✓ Стандартная периостотомия: разрез по переходной складке, дренаж", "success");
		}
	}, [activeScenario]);

	const diaryText = useMemo(() => buildSurgeryDiaryText({
		activeScenario, scenarioConfig, toothFdi, selectedTeeth, getToothSpec,
		doctorName: effectiveDoctor.name, patientName: effectivePatient.name, selectedBrand,
		diameterMm, lengthMm, catalogArticle, lotNumber, torqueNcm, isqValue, boneDensity, capType, selectedSuture,
		anesthesiaProtocol, incisionProtocol, boneBedProtocol,
		clinicTimezone,
	}), [activeScenario, scenarioConfig, toothFdi, selectedTeeth, getToothSpec, effectiveDoctor.name, effectivePatient.name, selectedBrand, diameterMm, lengthMm, catalogArticle, lotNumber, torqueNcm, isqValue, boneDensity, capType, selectedSuture, anesthesiaProtocol, incisionProtocol, boneBedProtocol, clinicTimezone]);

	const liveScenarioEntry = livePricelistMap.get(scenarioConfig.serviceCode);

	const financials = useMemo(() => calculateSurgeryFinancials({
		scenario: activeScenario,
		implantBrand: selectedBrand,
		graftName: selectedGraft,
		membraneName: selectedMembrane,
		sutureName: selectedSuture,
		overrideOperationPriceRub: liveScenarioEntry?.priceRub,
	}), [activeScenario, selectedBrand, selectedGraft, selectedMembrane, selectedSuture, liveScenarioEntry?.priceRub]);

	const passportData = useMemo(() => buildSurgeryPassportData({
		apiPassportData, toothFdi, currentSystem, catalogArticle, diameterMm, lengthMm, torqueNcm,
		lotNumber, serialNumber, boneDensity, isqValue, capType,
		patientName: effectivePatient.name, patientId: effectivePatient.id, doctorName: effectiveDoctor.name, doctorId: effectiveDoctor.id,
		inventoryOverdraftActive, effectiveInventoryItemId, selectedInventoryItemId, matchedStockItemId: matchedStockItem?.id,
		selectedBrand, financials, selectedGraft, selectedMembrane, selectedSuture,
		clinicTimezone,
	}), [apiPassportData, toothFdi, currentSystem, catalogArticle, diameterMm, lengthMm, torqueNcm, lotNumber, serialNumber, boneDensity, isqValue, capType, effectivePatient.name, effectivePatient.id, effectiveDoctor.name, effectiveDoctor.id, inventoryOverdraftActive, effectiveInventoryItemId, selectedInventoryItemId, matchedStockItem?.id, selectedBrand, financials, selectedGraft, selectedMembrane, selectedSuture, clinicTimezone]);

	const handleSaveOperationAndCommit = useCallback(async () => {
		if (isSavingRef.current) return;
		const teethToProcess = selectedTeeth.length > 0 ? selectedTeeth : (toothFdi !== null ? [toothFdi] : []);
		if (activeScenario === "implant" && teethToProcess.length === 0) {
			const msg = "Для имплантации выберите постоянный зуб от 11 до 48.";
			setToothValidationHint(msg);
			showToast(msg, "error");
			return;
		}
		isSavingRef.current = true;
		setIsSaving(true);
		const dateIso = new Date().toISOString();
		const baseLot = lotNumber.trim();
		try {
			let unresolvedMessageRu: string | null = null;
			if (typeof fetch === "function") {
				const targetId = await resolveEffectiveSurgeryPatientId(effectivePatient.id, effectivePatient.name);
				if (!targetId) { showToast("Пациент не выбран. Выберите пациента из списка для сохранения протокола.", "error"); return; }
				const apiRes = await submitSurgeryToApi({
					targetId, activeScenario, scenarioConfig, toothFdi, teethToProcess, getToothSpec,
					implantBrandId: currentSystem?.id || selectedBrand.trim(), effectiveInventoryItemId,
					boneDensity: boneDensity || undefined, isGuidedSurgery,
					guidedSleeveDiameterMm, guidedSleeveOffsetMm, surgicalGuideTemplateId,
					selectedGraft, selectedMembrane, selectedSuture,
					...(liveScenarioEntry
						? { operationPriceRub: liveScenarioEntry.priceRub, operationPriceKopecks: liveScenarioEntry.priceKopecks }
						: {}),
					diaryText, baseLot, dateIso, inventoryOverdraftActive,
				});
				if (!apiRes.ok) { showToast(apiRes.errorMessage || "Ошибка сохранения операции", "error"); return; }
				if (apiRes.deductDeferred) showToast("Протокол сохранён, но списание материалов по техкарте отложено", "warning");
				if ((apiRes.unresolvedServicesCount && apiRes.unresolvedServicesCount > 0) || apiRes.billingUnresolved) {
					unresolvedMessageRu =
						apiRes.messageRu ||
						(apiRes.billingUnresolved
							? "Имплантация сохранена. Для выставления счёта укажите цену в прайсе или в счёте вручную."
							: "Протокол операции сохранён. Для выставления счёта укажите цены в прайсе или в счёте вручную.");
				}
			}
			onSaveProtocol?.({ activeScenario, toothFdi, passportData, diaryText, selectedTeeth: teethToProcess });
			onInsertIntoDiary?.(diaryText);
			if (typeof window !== "undefined") {
				const resolvedEventPriceRub =
					liveScenarioEntry?.priceRub ?? (isDemoShowcaseMode() ? scenarioConfig.defaultPriceRub : undefined);
				const items = teethToProcess.length > 0
					? teethToProcess.map((t) => ({
						code: scenarioConfig.serviceCode,
						name: `${scenarioConfig.serviceNameRu} (#${t})`,
						quantity: 1,
						...(resolvedEventPriceRub !== undefined ? { priceRub: resolvedEventPriceRub } : {}),
					}))
					: [{
						code: scenarioConfig.serviceCode,
						name: scenarioConfig.serviceNameRu,
						quantity: 1,
						...(resolvedEventPriceRub !== undefined ? { priceRub: resolvedEventPriceRub } : {}),
					}];
				emitClinicEvent("cart:add-items", { items });
				emitClinicEvent("soap:apply-protocol", { soap: { treatmentDescription: diaryText }, text: diaryText, protocolText: diaryText, mode: "smart_append", ...(toothFdi !== null ? { tooth: toothFdi } : {}), teeth: teethToProcess, scenario: activeScenario });
			}
			if (unresolvedMessageRu) {
				showToast(unresolvedMessageRu, "info");
			} else {
				const teethSuffix = teethToProcess.length > 0 ? ` #${teethToProcess.join(", #")}` : "";
				showToast(`✓ Операция «${scenarioConfig.titleRu}${teethSuffix}» зафиксирована в карте приёма`, "success");
			}
			isSavingRef.current = false;
			setIsSaving(false);
			closeAndReset();
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Ошибка связи с сервером при фиксации операции", "error");
		} finally {
			isSavingRef.current = false;
			setIsSaving(false);
		}
	}, [onSaveProtocol, activeScenario, toothFdi, selectedTeeth, passportData, diaryText, onInsertIntoDiary, scenarioConfig, inventoryOverdraftActive, currentSystem?.id, selectedBrand, lotNumber, boneDensity, selectedGraft, selectedMembrane, selectedSuture, liveScenarioEntry, effectivePatient.id, effectivePatient.name, closeAndReset, effectiveInventoryItemId, getToothSpec, isGuidedSurgery, guidedSleeveDiameterMm, guidedSleeveOffsetMm, surgicalGuideTemplateId]);

	const memoText = useMemo(() => buildSurgicalPostOpMemoText(activeScenario, {
		patientName: effectivePatient.name, toothFdi, doctorName: effectiveDoctor.name, implantBrand: selectedBrand, capType: capType || undefined, hasSutures: true,
	}), [activeScenario, effectivePatient.name, toothFdi, effectiveDoctor.name, selectedBrand, capType]);

	const handleCopyMemo = useCallback(() => {
		void copyToClinicClipboard(memoText).then((ok) => {
			if (ok) {
				showToast("Памятка для пациента скопирована в буфер обмена", "success");
			} else {
				showToast("Не удалось скопировать памятку для пациента", "warning");
			}
		});
	}, [memoText]);
	const handleShareWhatsAppMemo = useCallback(() => { window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(memoText)}`, "_blank", "noopener,noreferrer"); showToast("Памятка пациенту открыта для отправки в WhatsApp", "success"); }, [memoText]);
	const handleShareTelegramMemo = useCallback(() => { window.open(`https://t.me/share/url?text=${encodeURIComponent(memoText)}`, "_blank", "noopener,noreferrer"); showToast("Памятка пациенту открыта для отправки в Telegram", "success"); }, [memoText]);
	const handlePrintDocument = useCallback(() => {
		if (activeTab === "protocol") flushSync(() => { setActiveTab(activeScenario === "implant" ? "passport" : "diary"); });
		try { window.print?.(); } catch (err) { clientLogger.warn("[useSurgeryHubState] Ошибка печати", err, { module: "useSurgeryHubState" }); }
		showToast(toothFdi !== null ? `Печать документа операции #${toothFdi}` : "Печать документа операции", "success");
	}, [activeTab, activeScenario, toothFdi]);

	const handleSelectTooth = useCallback((t: number) => {
		if (activeScenario === "implant" && isPrimaryToothFdi(t)) {
			const msg = `Для имплантации выберите постоянный зуб от 11 до 48 (молочный зуб #${t} не подходит).`;
			setToothValidationHint(msg);
			showToast(msg, "error");
			return;
		}
		setToothValidationHint(null);
		const prev = selectedTeethRef.current;
		const exists = prev.includes(t);
		const next = exists ? prev.filter((x) => x !== t) : [...prev, t];
		selectedTeethRef.current = next;
		setSelectedTeeth(next);
		setToothFdi(next[0] ?? null);
		if (!exists && activeScenario === "implant") {
			const base = buildCurrentFlatSpec();
			const newSpec: ToothImplantSpec = { ...base, lotNumber: "", serialNumber: "" };
			const specs = perToothSpecsRef.current;
			const nextSpecs = {
				...specs,
				...(activeEditingTooth !== null && !specs[activeEditingTooth] ? { [activeEditingTooth]: base } : {}),
				[t]: specs[t] ?? newSpec,
			};
			perToothSpecsRef.current = nextSpecs;
			setPerToothSpecs(nextSpecs);
			setActiveEditingTooth(t);
			setLotNumber(newSpec.lotNumber);
			setSerialNumber("");
		} else if (exists && activeEditingTooth === t) {
			if (next.length > 0 && next[0] !== undefined) {
				handleSelectActiveEditingTooth(next[0]);
			} else {
				setActiveEditingTooth(null);
			}
		}
	}, [activeScenario, activeEditingTooth, buildCurrentFlatSpec, handleSelectActiveEditingTooth]);

	return {
		effectivePatient, effectiveDoctor, livePatients, liveDoctors, isLoadingPatients, isLoadingDoctors, apiLoadError,
		patientSearchQuery, setPatientSearchQuery, selectPatient: setManualPatient, selectDoctor: setManualDoctor,
		activeScenario, scenarioConfig, livePricelistMap, liveScenarioPriceRub: liveScenarioEntry?.priceRub ?? null, activeTab, setActiveTab, toothFdi, selectedTeeth, activeEditingTooth, toothValidationHint,
		perToothSpecs, getToothSpec, isOverdraftNoticeDismissed, dismissOverdraftNotice: () => setIsOverdraftNoticeDismissed(true),
		materialsOverdraftStatus,
		selectedBrand, diameterMm, lengthMm, torqueNcm, boneDensity, setBoneDensity,
		anesthesiaProtocol, setAnesthesiaProtocol, incisionProtocol, setIncisionProtocol, boneBedProtocol, setBoneBedProtocol,
		isqValue, capType, lotNumber, serialNumber, catalogArticle,
		isGuidedSurgery, setIsGuidedSurgery, guidedSleeveDiameterMm, setGuidedSleeveDiameterMm,
		guidedSleeveOffsetMm, setGuidedSleeveOffsetMm, surgicalGuideTemplateId, setSurgicalGuideTemplateId,
		selectedGraft, setSelectedGraft, selectedMembrane, setSelectedMembrane,
		selectedSuture, setSelectedSuture, diaryText, memoText, passportData, isSaving,
		handleSelectScenario, handleSelectBrand, handleSelectTooth, handleSelectActiveEditingTooth,
		updateActiveImplantSpec, handleApplyPhysiologicalNorm, handleSaveOperationAndCommit,
		handleCopyMemo, handleShareWhatsAppMemo, handleShareTelegramMemo, handlePrintDocument, handleClose,
	};
}
