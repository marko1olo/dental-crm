import React, { useCallback, useEffect, useState } from "react";
import {
	kopecksSub,
	parseStrictRublesToKopecks,
	toExactKopecks,
	type DmsMeeDefectCode,
	type DmsRegistryServiceRecord,
	type Kopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import {
	AlertTriangle,
	CheckCircle2,
	FilePlus2,
	FolderOpen,
	PlusCircle,
	Send,
} from "lucide-react";
import { fetchDmsRegistries } from "../../../features/medlegal/medlegalApi.js";

type DmsRegistrySummary = Awaited<ReturnType<typeof fetchDmsRegistries>>[number];
import { isPlainRecord } from "../../../lib/apiResponseHandler.js";
import {
	addDmsBillingRegistryItemsApi,
	createDmsBillingRegistryApi,
	fetchDmsBillingRegistryDetailApi,
	reconcileDmsRegistryPaymentApi,
	recordDmsMeeDefectsApi,
	submitDmsBillingRegistryApi,
} from "../../../services/insuranceApi.js";
import { showToast } from "../../GlobalToast.js";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney.js";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteSelect,
} from "../../ui";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveStrictDmsKopecks(
	explicitKopecks: unknown,
	fallbackRub: unknown,
	fieldLabel: string,
	serviceName: string,
): Kopecks {
	if (explicitKopecks !== undefined && explicitKopecks !== null) {
		if (typeof explicitKopecks === "bigint") {
			return toExactKopecks(explicitKopecks);
		}
		if (typeof explicitKopecks === "number" && Number.isSafeInteger(explicitKopecks) && explicitKopecks >= 0) {
			return toExactKopecks(explicitKopecks);
		}
		throw new Error(`Некорректное поле «${fieldLabel}» для услуги «${serviceName}».`);
	}
	if (fallbackRub === undefined || fallbackRub === null) {
		return toExactKopecks(0);
	}
	const parsed = parseStrictRublesToKopecks(fallbackRub);
	if (parsed === null || parsed < 0) {
		throw new Error(`Некорректная сумма «${fieldLabel}» для услуги «${serviceName}».`);
	}
	return parsed;
}

export { resolveStrictDmsKopecks };

export interface DmsRegistriesLifecycleSectionProps {
	readonly insurerKey: string;
	readonly insurerName: string;
	readonly todayYmd: string;
	readonly registryRecords: readonly DmsRegistryServiceRecord[];
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const DmsRegistriesLifecycleSection: React.FC<
	DmsRegistriesLifecycleSectionProps
> = ({ insurerKey, insurerName, todayYmd, registryRecords, currencyCode }) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const [registries, setRegistries] = useState<readonly DmsRegistrySummary[]>([]);
	const [selectedRegistryId, setSelectedRegistryId] = useState<string>("");
	const [selectedDetailCount, setSelectedDetailCount] = useState<number | null>(
		null,
	);
	const [firstItemId, setFirstItemId] = useState<string>("");
	const [paidRubInput, setPaidRubInput] = useState<string>("");
	const [paidRubError, setPaidRubError] = useState<string | null>(null);
	const [defectReason, setDefectReason] = useState<string>("");
	const [defectRubInput, setDefectRubInput] = useState<string>("0");
	const [defectRubError, setDefectRubError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const loadRegistries = useCallback(async () => {
		try {
			const list = await fetchDmsRegistries();
			setRegistries(list);
			if (!selectedRegistryId && list[0]?.id) {
				setSelectedRegistryId(list[0].id);
			}
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось загрузить список реестров ДМС",
				"warning",
			);
		}
	}, [selectedRegistryId]);

	useEffect(() => {
		void loadRegistries();
	}, [loadRegistries]);

	const runStep = async (label: string, fn: () => Promise<void>) => {
		setBusy(label);
		try {
			await fn();
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить операцию с реестром ДМС",
				"error",
			);
		} finally {
			setBusy(null);
		}
	};

	const handleCreateRegistry = () => {
		const periodStart = `${todayYmd.slice(0, 7)}-01`;
		void runStep("create", async () => {
			const created = await createDmsBillingRegistryApi({
				insurerKey: insurerKey || "custom",
				insurerName: insurerName || "Страховая компания",
				insurerInn: "",
				periodStart,
				periodEnd: todayYmd,
			});
			const newId =
				typeof created.id === "string"
					? created.id
					: isPlainRecord(created.registry) &&
						  typeof created.registry.id === "string"
						? created.registry.id
						: "";
			if (newId) setSelectedRegistryId(newId);
			showToast("Черновик реестра ДМС создан", "success");
			await loadRegistries();
		});
	};

	const handleLoadDetail = () => {
		if (!selectedRegistryId) {
			showToast("Выберите реестр ДМС из списка", "warning");
			return;
		}
		void runStep("detail", async () => {
			const detail = await fetchDmsBillingRegistryDetailApi(selectedRegistryId);
			const rawItems = Array.isArray(detail.items) ? detail.items : [];
			setSelectedDetailCount(rawItems.length);
			const first = rawItems[0];
			if (isPlainRecord(first) && typeof first.id === "string") {
				setFirstItemId(first.id);
			}
			showToast(`Загружено позиций в реестре: ${rawItems.length}`, "success");
		});
	};

	const handleIncludeCurrentRecords = () => {
		if (!selectedRegistryId) {
			showToast("Сначала выберите или создайте реестр ДМС", "warning");
			return;
		}
		if (registryRecords.length === 0) {
			showToast("В текущем периоде нет услуг для добавления в реестр", "warning");
			return;
		}
		void runStep("items", async () => {
			const manualItems = registryRecords.slice(0, 50).map((r, idx) => {
				const gross = resolveStrictDmsKopecks(
					r.totalPriceKopecks ?? r.totalKopecks ?? r.totalBillKopecks,
					r.totalPriceRub ?? r.totalRubles,
					"Всего",
					r.serviceName,
				);
				const patientPaid = resolveStrictDmsKopecks(
					r.patientPaidKopecks ?? r.patientOutOfPocketKopecks,
					r.patientPaidRub ?? r.patientOutOfPocketRubles,
					"Оплата пациента",
					r.serviceName,
				);
				const unitPriceKopecks = resolveStrictDmsKopecks(
					r.unitPriceKopecks,
					r.unitPriceRub,
					"Цена за единицу",
					r.serviceName,
				);
				const insurerClaimed = gross > patientPaid ? kopecksSub(gross, patientPaid) : toExactKopecks(0);
				return {
					sourceKey: r.id || `rec-${idx + 1}-${r.visitDate}`,
					serviceDate: /^\d{4}-\d{2}-\d{2}$/.test(r.visitDate)
						? r.visitDate
						: todayYmd,
					patientFullName: r.patientFullName,
					policyNumber: r.policyNumber || "",
					letterNumber: r.letterNumber || "",
					serviceCode804n: r.serviceCode804n || "",
					serviceName: r.serviceName,
					diagnosisMkb10: r.diagnosisCodeMkb10 || "",
					quantity: Math.max(1, r.quantity ?? 1),
					unitPriceKopecks,
					totalGrossKopecks: gross,
					patientPaidKopecks: patientPaid,
					insurerClaimedKopecks: insurerClaimed,
				};
			});
			await addDmsBillingRegistryItemsApi(selectedRegistryId, {
				items: manualItems,
			});
			showToast(`В реестр включено услуг: ${manualItems.length}`, "success");
			await loadRegistries();
		});
	};

	const handleSubmitRegistry = () => {
		if (!selectedRegistryId) {
			showToast("Выберите реестр ДМС для отправки", "warning");
			return;
		}
		void runStep("submit", async () => {
			await submitDmsBillingRegistryApi(selectedRegistryId);
			showToast("Реестр переведён в статус «Отправлен в страховую»", "success");
			await loadRegistries();
		});
	};

	const handleRecordMeeDefect = () => {
		if (!selectedRegistryId) {
			showToast("Выберите реестр ДМС", "warning");
			return;
		}
		if (!firstItemId || !UUID_REGEX.test(firstItemId)) {
			showToast("Сначала откройте детали реестра, чтобы выбрать позицию", "warning");
			return;
		}
		const parsedDefect = parseNonNegativeMajorDraft(defectRubInput, effectiveCurrency);
		if (parsedDefect.kind === "invalid") {
			const msg =
				effectiveCurrency === "RUB"
					? "Укажите сумму удержания цифрами, например 1 500 или 250,50"
					: `Укажите сумму удержания цифрами, например ${inputMeta.example}`;
			setDefectRubError(msg);
			showToast(msg, "warning");
			return;
		}
		setDefectRubError(null);
		const meeDeductedKopecks = parsedDefect.kind === "valid" ? Number(parsedDefect.minorUnits) : 0;
		const defectCode: DmsMeeDefectCode = "OTHER";
		void runStep("mee", async () => {
			await recordDmsMeeDefectsApi(selectedRegistryId, {
				defects: [
					{
						itemId: firstItemId,
						meeDefectCode: defectCode,
						meeDefectReason:
							defectReason.trim() || "Уточнение по результатам экспертизы",
						meeDeductedKopecks,
					},
				],
			});
			showToast("Замечание экспертизы зафиксировано в реестре", "info");
			await loadRegistries();
		});
	};

	const handleReconcilePayment = () => {
		if (!selectedRegistryId) {
			showToast("Выберите реестр ДМС для сверки оплаты", "warning");
			return;
		}
		const parsedPaid = parseNonNegativeMajorDraft(paidRubInput, effectiveCurrency);
		if (parsedPaid.kind !== "valid") {
			const msg =
				effectiveCurrency === "RUB"
					? "Укажите сумму оплаты цифрами, например 15 000 или 1 250,50"
					: `Укажите сумму оплаты цифрами, например ${inputMeta.example}`;
			setPaidRubError(msg);
			showToast(msg, "warning");
			return;
		}
		setPaidRubError(null);
		void runStep("reconcile", async () => {
			await reconcileDmsRegistryPaymentApi(selectedRegistryId, {
				paidAmountKopecks: Number(parsedPaid.minorUnits),
				reconciliationActDate: todayYmd,
			});
			showToast("Оплата страховой сверена с реестром", "success");
			await loadRegistries();
		});
	};

	return (
		<details
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 space-y-3"
			data-testid="dms-registries-lifecycle-section"
		>
			<summary className="cursor-pointer select-none flex items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
				<span>Реестры счетов страховой: формирование, экспертиза и сверка</span>
				<DenteBadge tone="neutral">Реестров: {registries.length}</DenteBadge>
			</summary>

			<div className="pt-3 border-t border-[var(--line-subtle)] space-y-3">
				<div className="flex flex-wrap items-end gap-2">
					<div className="flex-1 min-w-[220px]">
						<DenteSelect
							label="Активный реестр"
							value={selectedRegistryId}
							onChange={setSelectedRegistryId}
							options={
								registries.length > 0
									? registries.map((reg) => ({
											value: reg.id,
											label: `${reg.registryNumber} · ${reg.insurerName} (${reg.status})`,
										}))
									: [{ value: "", label: "Реестры ещё не созданы" }]
							}
							testId="select-dms-billing-registry"
						/>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						leftIcon={<FilePlus2 className="w-3.5 h-3.5" />}
						onClick={handleCreateRegistry}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-dms-registry-create"
					>
						Создать реестр
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						leftIcon={<FolderOpen className="w-3.5 h-3.5" />}
						onClick={handleLoadDetail}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-dms-registry-detail"
					>
						Детали{selectedDetailCount !== null ? ` (${selectedDetailCount})` : ""}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
						onClick={handleIncludeCurrentRecords}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-dms-registry-add-items"
					>
						Включить услуги
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						leftIcon={<Send className="w-3.5 h-3.5" />}
						onClick={handleSubmitRegistry}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-dms-registry-submit"
					>
						Отправить в страховую
					</DenteButton>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--line-subtle)]">
					<div className="space-y-2">
						<div className="grid grid-cols-2 gap-2">
							<DenteInput
								label={`Удержание экспертизы, ${inputMeta.symbol}`}
								type="text"
								inputMode={inputMeta.inputMode}
								placeholder={inputMeta.placeholder}
								value={defectRubInput}
								error={defectRubError ?? undefined}
								onChange={(e) => {
									setDefectRubInput(e.target.value);
									if (defectRubError) setDefectRubError(null);
								}}
							/>
							<DenteInput
								label="Причина замечания"
								value={defectReason}
								onChange={(e) => setDefectReason(e.target.value)}
								placeholder="Замечание страховой"
							/>
						</div>
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							leftIcon={<AlertTriangle className="w-3.5 h-3.5" />}
							onClick={handleRecordMeeDefect}
							disabled={busy !== null}
							clinicalAutonomy
							data-testid="btn-dms-registry-mee"
						>
							Зафиксировать замечание
						</DenteButton>
					</div>

					<div className="space-y-2">
						<DenteInput
							label={`Сумма поступившей оплаты, ${inputMeta.symbol}`}
							type="text"
							inputMode={inputMeta.inputMode}
							value={paidRubInput}
							error={paidRubError ?? undefined}
							onChange={(e) => {
								setPaidRubInput(e.target.value);
								if (paidRubError) setPaidRubError(null);
							}}
							placeholder={effectiveCurrency === "RUB" ? "15 000" : inputMeta.placeholder}
						/>
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
							onClick={handleReconcilePayment}
							disabled={busy !== null}
							clinicalAutonomy
							data-testid="btn-dms-registry-reconcile"
						>
							Сверить оплату по банку
						</DenteButton>
					</div>
				</div>
			</div>
		</details>
	);
};
