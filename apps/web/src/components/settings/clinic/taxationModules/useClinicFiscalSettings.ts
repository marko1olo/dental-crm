/**
 * apps/web/src/components/settings/clinic/taxationModules/useClinicFiscalSettings.ts
 *
 * Custom hook for loading and persisting clinic fiscal and taxation settings.
 * Synchronizes with Fastify `/api/settings/clinic/fiscal` and PostgreSQL 18.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ffd12AgentSignSchema, type Ffd12AgentSign } from "@dental/shared";
import { useOptionalAppLogicContext } from "../../../../contexts/AppLogicContext";
import { useOptionalAuthContext } from "../../../../contexts/AuthContext";
import { readDenteClinicToken, readDenteStaffToken } from "../../../../lib/safeLocalStorage";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { type CanonicalTaxationSystem, type FiscalSaveStatus, normalizeTaxationId } from "./TaxationCardTypes";
import { createFiscalAuthHeaders, fetchClinicFiscal, putClinicFiscal } from "./fiscalApiService";

export function useClinicFiscalSettings() {
	const appLogic = useOptionalAppLogicContext();
	const auth = useOptionalAuthContext();
	const authRef = useRef(auth);
	authRef.current = auth;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const [activeTaxation, setActiveTaxation] = useState<CanonicalTaxationSystem>("usn_income");
	const [ofdProvider, setOfdProvider] = useState<string>("");
	const [ffdVersion, setFfdVersion] = useState<"1.2" | "1.05">("1.2");
	const [autoSendReceipt, setAutoSendReceipt] = useState<boolean>(true);
	const [allowAutonomousBuffer, setAllowAutonomousBuffer] = useState<boolean>(true);
	const [cashBoxId, setCashBoxId] = useState<string | null>(null);
	const [cashBoxName, setCashBoxName] = useState<string>("Основная");
	const [kkmModel, setKkmModel] = useState<string>("");
	const [kkmSerialNumber, setKkmSerialNumber] = useState<string>("");
	const [branchId, setBranchId] = useState<string>("main");
	const [kkmActive, setKkmActive] = useState<boolean>(true);
	const [agentSign, setAgentSign] = useState<Ffd12AgentSign | "none">("none");
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const [saveStatus, setSaveStatus] = useState<FiscalSaveStatus>("saved");

	const buildHeaders = useCallback((extra = {}) => createFiscalAuthHeaders(authRef.current, extra), []);

	const cancelledRef = useRef(false);
	const fiscalAbortRef = useRef<AbortController | null>(null);
	useEffect(() => {
		cancelledRef.current = false;
		return () => {
			cancelledRef.current = true;
			fiscalAbortRef.current?.abort();
		};
	}, []);

	const reloadFiscal = useCallback(async () => {
		fiscalAbortRef.current?.abort();
		const controller = new AbortController();
		fiscalAbortRef.current = controller;
		setIsLoading(true);
		setLoadError(null);
		try {
			const data = await fetchClinicFiscal(buildHeaders(), controller.signal);
			if (cancelledRef.current || controller.signal.aborted) return;
			setActiveTaxation(data.taxationSystem);
			setOfdProvider(data.ofdProvider ?? "");
			if (data.ffdVersion === "1.05" || data.ffdVersion === "1.2") setFfdVersion(data.ffdVersion);
			if (typeof data.autoSendReceipt === "boolean") setAutoSendReceipt(data.autoSendReceipt);
			if (typeof data.allowAutonomousBuffer === "boolean") setAllowAutonomousBuffer(data.allowAutonomousBuffer);
			setCashBoxId(data.cashBoxId ?? null);
			setCashBoxName(data.cashBoxName?.trim() || "Основная");
			setKkmModel(data.kkmModel?.trim() ?? "");
			setKkmSerialNumber(data.kkmSerialNumber?.trim() ?? "");
			setBranchId(data.branchId?.trim() || "main");
			if (typeof data.kkmActive === "boolean") setKkmActive(data.kkmActive);
			if (data.agentSign === "none" || data.agentSign === null) {
				setAgentSign("none");
			} else if (data.agentSign) {
				const parsedAgent = ffd12AgentSignSchema.safeParse(data.agentSign);
				if (parsedAgent.success) {
					setAgentSign(parsedAgent.data);
				}
			}
			setSaveStatus("saved");
		} catch (err: unknown) {
			if (
				cancelledRef.current ||
				controller.signal.aborted ||
				(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
			) {
				return;
			}
			clientLogger.warn("[useClinicFiscalSettings] Failed to load clinic fiscal settings", err);
			setSaveStatus("error");
			setLoadError(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить настройки кассы и СНО. Повторите попытку.",
			);
		} finally {
			if (!cancelledRef.current && fiscalAbortRef.current === controller) {
				setIsLoading(false);
			}
			if (fiscalAbortRef.current === controller) {
				fiscalAbortRef.current = null;
			}
		}
	}, [buildHeaders, orgId, staffToken, clinicToken]);

	const prevOrgIdRef = useRef<string>(orgId);
	useEffect(() => {
		if (prevOrgIdRef.current !== orgId) {
			prevOrgIdRef.current = orgId;
			setActiveTaxation("usn_income");
			setOfdProvider("");
			setFfdVersion("1.2");
			setAutoSendReceipt(true);
			setAllowAutonomousBuffer(true);
			setCashBoxId(null);
			setCashBoxName("Основная");
			setKkmModel("");
			setKkmSerialNumber("");
			setBranchId("main");
			setKkmActive(true);
			setAgentSign("none");
			setLoadError(null);
		}
		void reloadFiscal();
		return () => {
			fiscalAbortRef.current?.abort();
		};
	}, [orgId, reloadFiscal]);

	const saveTaxation = async () => {
		if (isSaving) return;
		setIsSaving(true);
		setSaveStatus("idle");
		try {
			const updated = await putClinicFiscal({
				taxationSystem: activeTaxation,
				ofdProvider: ofdProvider.trim() || null,
				ffdVersion,
				autoSendReceipt,
				allowAutonomousBuffer,
				cashBoxId,
				cashBoxName: cashBoxName.trim() || "Основная",
				kkmModel: kkmModel.trim() || null,
				kkmSerialNumber: kkmSerialNumber.trim() || null,
				branchId: branchId.trim() || "main",
				kkmActive,
				agentSign,
			}, buildHeaders());
			setActiveTaxation(normalizeTaxationId(updated.taxationSystem));
			setOfdProvider(updated.ofdProvider ?? "");
			setKkmModel(updated.kkmModel?.trim() ?? "");
			setKkmSerialNumber(updated.kkmSerialNumber?.trim() ?? "");
			setBranchId(updated.branchId?.trim() || "main");
			setCashBoxId(updated.cashBoxId ?? null);
			if (updated.cashBoxName?.trim()) setCashBoxName(updated.cashBoxName.trim());
			if (updated.agentSign === "none" || updated.agentSign === null) {
				setAgentSign("none");
			} else if (updated.agentSign) {
				const parsedAgent = ffd12AgentSignSchema.safeParse(updated.agentSign);
				if (parsedAgent.success) {
					setAgentSign(parsedAgent.data);
				}
			}
			setSaveStatus("saved");
			showToast("Настройки налогов и кассы сохранены", "success");
		} catch (err) {
			setSaveStatus("error");
			showToast(err instanceof Error ? err.message : "Ошибка сохранения параметров кассы", "error");
		} finally {
			setIsSaving(false);
		}
	};

	return {
		activeTaxation, setActiveTaxation, ofdProvider, setOfdProvider, ffdVersion, setFfdVersion,
		autoSendReceipt, setAutoSendReceipt, allowAutonomousBuffer, setAllowAutonomousBuffer,
		cashBoxName, setCashBoxName, kkmModel, setKkmModel, kkmSerialNumber, setKkmSerialNumber,
		branchId, setBranchId, kkmActive, setKkmActive, agentSign, setAgentSign, isLoading, loadError, reloadFiscal, isSaving,
		saveStatus, setSaveStatus, saveTaxation,
	};
}
