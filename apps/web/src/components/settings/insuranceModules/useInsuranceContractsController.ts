/**
 * apps/web/src/components/settings/insuranceModules/useInsuranceContractsController.ts
 *
 * Controller hook for DMS Insurance Contracts Panel.
 * Handles data fetching, payload validation, modal form state, registry export, and mutations.
 */

import { formatDateKeyInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { useCallback, useEffect, useState } from "react";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { useAppStore } from "../../../store/appStore";
import { HttpResponseError, isPlainRecord } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import {
	settingsDownloadBlob,
	settingsRequestRawResult,
	triggerBrowserBlobDownload,
} from "../../../services/settingsApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import type { ContractFormData } from "../insurance/InsuranceContractModal";
import {
	type InsuranceContract,
	type InsuranceContractsLoadState,
	parseInsuranceContractsPayload,
} from "../insuranceContractsPanelData";
import {
	clampPct,
	defaultContractFormData,
	type GuaranteeLetterSummary,
} from "./insuranceContractsTypes";

export function useInsuranceContractsController() {
	const flags = useWorkspaceProfile();
	const clinicTimezoneRaw = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const insuranceEnabled = flags.hasInsuranceCoPay;

	const [contracts, setContracts] = useState<InsuranceContract[]>([]);
	const [guaranteeLetters, setGuaranteeLetters] = useState<
		GuaranteeLetterSummary[]
	>([]);
	const [loadState, setLoadState] = useState<InsuranceContractsLoadState>({
		phase: "loading",
	});
	const [isSaving, setIsSaving] = useState(false);
	const [showModal, setShowModal] = useState(false);
	const [editingContract, setEditingContract] =
		useState<InsuranceContract | null>(null);
	const [formData, setFormData] = useState<ContractFormData>(
		defaultContractFormData(),
	);

	const fetchContracts = useCallback(async () => {
		setLoadState({ phase: "loading" });
		try {
			const lettersPromise = (async () => {
				try {
					return await settingsRequestRawResult("GET", "/api/insurance/guarantee-letters");
				} catch (lettersFetchErr) {
					logger.warn("[договоры ДМС] не удалось загрузить гарантийные письма", lettersFetchErr);
					return null;
				}
			})();
			const [res, lettersRes] = await Promise.all([
				settingsRequestRawResult("GET", "/api/insurance/contracts"),
				lettersPromise,
			]);
			if (lettersRes?.ok && Array.isArray(lettersRes.data)) {
				const parsedLetters: GuaranteeLetterSummary[] = [];
				for (const item of lettersRes.data) {
					if (!isPlainRecord(item)) continue;
					const id = typeof item.id === "string" ? item.id : "";
					const patientId = typeof item.patientId === "string" ? item.patientId : "";
					const contractId = typeof item.contractId === "string" ? item.contractId : null;
					const letterNumber = typeof item.letterNumber === "string" ? item.letterNumber : "";
					const patientFullName =
						typeof item.patientFullName === "string" ? item.patientFullName : "Пациент";
					const policyNumber = typeof item.policyNumber === "string" ? item.policyNumber : "";
					const insurerName = typeof item.insurerName === "string" ? item.insurerName : "";
					const validFrom = typeof item.validFrom === "string" ? item.validFrom : "";
					const validUntil = typeof item.validUntil === "string" ? item.validUntil : "";
					const maxCoverageRub =
						typeof item.maxCoverageRub === "number" ? item.maxCoverageRub : 0;
					const usedAmountRub =
						typeof item.usedAmountRub === "number" ? item.usedAmountRub : 0;
					const franchisePct =
						typeof item.franchisePct === "number" ? item.franchisePct : 0;
					const curatorFullName =
						typeof item.curatorFullName === "string" ? item.curatorFullName : null;
					const curatorPhone =
						typeof item.curatorPhone === "string" ? item.curatorPhone : null;
					const status = typeof item.status === "string" ? item.status : "active";
					if (!id) continue;
					parsedLetters.push({
						id,
						contractId,
						patientId,
						patientFullName,
						policyNumber,
						insurerName,
						letterNumber,
						validFrom,
						validUntil,
						maxCoverageRub,
						usedAmountRub,
						franchisePct,
						curatorFullName,
						curatorPhone,
						status,
					});
				}
				setGuaranteeLetters(parsedLetters);
			}
			const outcome = parseInsuranceContractsPayload(res.status, res.text);
			if (!outcome.ok) {
				logger.error("[договоры ДМС] не прочитаны, ответ", outcome.status);
				setLoadState({ phase: "failed", status: outcome.status });
				return;
			}
			setContracts(outcome.contracts);
			setLoadState({ phase: "ready" });
		} catch (err) {
			const errStatus = err instanceof HttpResponseError ? err.status : null;
			showToast(
				actionFailureToast("Ошибка выполнения операции", errStatus),
				"error",
			);
			logger.error("[договоры ДМС] запрос не дошёл до сервера", err);
			setLoadState({ phase: "failed", status: null });
		}
	}, []);

	const handleExportRegistry = useCallback(
		async (format: "xml" | "csv") => {
			try {
				const { blob } = await settingsDownloadBlob(
					"GET",
					`/api/insurance/registry?format=${format}`,
					undefined,
					"Не удалось сформировать реестр счетов ДМС",
				);
				const registryDateYmd = formatDateKeyInTimeZone(
					new Date(),
					resolveValidIanaTimeZone(
						typeof clinicTimezoneRaw === "string" ? clinicTimezoneRaw : undefined,
						"Europe/Moscow",
					),
				);
				await triggerBrowserBlobDownload(
					blob,
					`dms-registry-${registryDateYmd}.${format}`,
				);
				showToast(
					`Реестр оказанных услуг ДМС (${format.toUpperCase()}) сформирован`,
					"success",
				);
			} catch (err) {
				logger.error("[договоры ДМС] ошибка выгрузки реестра", err);
				showToast("Ошибка при выгрузке реестра счетов ДМС", "error");
			}
		},
		[],
	);

	useEffect(() => {
		if (!insuranceEnabled) return;
		void fetchContracts();
	}, [fetchContracts, insuranceEnabled]);

	const openAddModal = () => {
		setEditingContract(null);
		setFormData(defaultContractFormData());
		setShowModal(true);
	};

	const openEditModal = (contract: InsuranceContract) => {
		setEditingContract(contract);
		setFormData({
			companyName: contract.companyName,
			policyNumberMask: contract.policyNumberMask ?? "",
			coverageTherapyPct: String(contract.coverageTherapyPct),
			coverageSurgeryPct: String(contract.coverageSurgeryPct),
			coverageOrthoPct: String(contract.coverageOrthoPct),
			coverageHygienePct: String(contract.coverageHygienePct),
			annualLimitRub:
				contract.annualLimitRub != null ? String(contract.annualLimitRub) : "",
			patientFranchisePct: String(contract.patientFranchisePct ?? 0),
			requiresGuaranteeLetter: Boolean(contract.requiresGuaranteeLetter),
		});
		setShowModal(true);
	};

	const handleSave = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!formData.companyName.trim()) return;

		const payload = {
			companyName: formData.companyName.trim(),
			policyNumberMask: formData.policyNumberMask.trim() || undefined,
			coverageTherapyPct: clampPct(formData.coverageTherapyPct),
			coverageSurgeryPct: clampPct(formData.coverageSurgeryPct),
			coverageOrthoPct: clampPct(formData.coverageOrthoPct),
			coverageHygienePct: clampPct(formData.coverageHygienePct),
			annualLimitRub: formData.annualLimitRub
				? parseInt(formData.annualLimitRub, 10) || undefined
				: undefined,
			patientFranchisePct: clampPct(formData.patientFranchisePct),
			requiresGuaranteeLetter: Boolean(formData.requiresGuaranteeLetter),
		};

		const failedAction = editingContract
			? `Договор «${payload.companyName}» не изменён`
			: `Договор «${payload.companyName}» не добавлен`;
		setIsSaving(true);
		try {
			const res = editingContract
				? await settingsRequestRawResult(
						"PUT",
						`/api/insurance/contracts/${encodeURIComponent(editingContract.id)}`,
						payload,
					)
				: await settingsRequestRawResult(
						"POST",
						"/api/insurance/contracts",
						payload,
					);

			if (!res.ok) {
				logger.error("[договоры ДМС] не сохранён, ответ", res.status);
				showToast(actionFailureToast(failedAction, res.status), "error");
				return;
			}
			showToast(
				editingContract
					? `Договор «${payload.companyName}» изменён`
					: `Договор «${payload.companyName}» добавлен`,
				"success",
			);
			setShowModal(false);
			await fetchContracts();
		} catch (err) {
			logger.error("[договоры ДМС] сохранение не дошло до сервера", err);
			showToast(actionFailureToast(failedAction, null), "error");
		} finally {
			setIsSaving(false);
		}
	};

	const handleDeactivate = async (contract: InsuranceContract) => {
		const failedAction = `Договор «${contract.companyName}» не убран из работы`;
		try {
			const res = await settingsRequestRawResult(
				"DELETE",
				`/api/insurance/contracts/${encodeURIComponent(contract.id)}`,
			);
			if (!res.ok) {
				logger.error("[договоры ДМС] не убран из работы, ответ", res.status);
				showToast(actionFailureToast(failedAction, res.status), "error");
				return;
			}
			showToast(`Договор «${contract.companyName}» убран из работы`, "success");
			await fetchContracts();
		} catch (err) {
			logger.error("[договоры ДМС] удаление не дошло до сервера", err);
			showToast(actionFailureToast(failedAction, null), "error");
		}
	};

	return {
		insuranceEnabled,
		contracts,
		guaranteeLetters,
		loadState,
		fetchContracts,
		handleExportRegistry,
		showModal,
		setShowModal,
		openAddModal,
		openEditModal,
		editingContract,
		formData,
		setFormData,
		isSaving,
		handleSave,
		handleDeactivate,
	};
}
