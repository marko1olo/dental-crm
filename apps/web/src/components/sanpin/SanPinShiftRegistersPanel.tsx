import React, { useCallback, useEffect, useState } from "react";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	CheckCircle2,
	ChevronDown,
	ChevronRight,
	Download,
	Plus,
	ShieldAlert,
	Thermometer,
	Trash2,
} from "lucide-react";
import {
	createEmergencyBiohazardLogApi,
	createTemperatureHumidityEquipmentApi,
	createTemperatureHumidityLogApi,
	deleteBactericidalEquipmentApi,
	deletePreSterilizationCleaningEntryApi,
	fetchEmergencyBiohazardLogsApi,
	fetchSanpinRegulatoryExportApi,
	fetchSanpinShiftSummaryApi,
	runTemperatureHumidityShiftAutopilotApi,
	type SanpinRegisterShiftSummary,
} from "../../services/sanpinApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteBadge, DenteButton, DenteInput, DenteSelect } from "../ui/index.js";

export interface SanPinShiftRegistersPanelProps {
	readonly operatorName: string;
	readonly onRefreshCycles?: (() => void) | undefined;
}

export const SanPinShiftRegistersPanel: React.FC<SanPinShiftRegistersPanelProps> = ({
	operatorName,
	onRefreshCycles,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);
	const [summary, setSummary] = useState<SanpinRegisterShiftSummary | null>(null);
	const [incidents, setIncidents] = useState<readonly Record<string, unknown>[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [isAutopilotBusy, setIsAutopilotBusy] = useState(false);
	const [isExportBusy, setIsExportBusy] = useState(false);

	const [showEquipmentForm, setShowEquipmentForm] = useState(false);
	const [equipmentName, setEquipmentName] = useState("");
	const [equipmentLocation, setEquipmentLocation] = useState("Кабинет 1");
	const [equipmentType, setEquipmentType] = useState<"refrigerator_cold" | "room_ambient">("refrigerator_cold");
	const [tempEquipmentId, setTempEquipmentId] = useState("");
	const [tempValue, setTempValue] = useState("4.2");
	const [tempPeriod, setTempPeriod] = useState<"morning" | "evening">("morning");

	const [showBiohazardForm, setShowBiohazardForm] = useState(false);
	const [injuryType, setInjuryType] = useState("Прокол иглой при обработке инструмента");
	const [circumstances, setCircumstances] = useState("Во время разбора лотка после приёма");
	const [firstAid, setFirstAid] = useState("Промывание водой с мылом, обработка 70% спиртом и 5% йодом");

	const [bactericidalIdToDelete, setBactericidalIdToDelete] = useState("");

	const loadRegistersSummary = useCallback(async () => {
		setIsLoading(true);
		try {
			const [shiftData, biohazardList] = await Promise.all([
				fetchSanpinShiftSummaryApi(),
				fetchEmergencyBiohazardLogsApi(),
			]);
			setSummary(shiftData);
			setIncidents(biohazardList);
			const firstMicro = shiftData.microclimateRecords[0];
			if (firstMicro && typeof firstMicro.equipmentId === "string" && !tempEquipmentId) {
				setTempEquipmentId(firstMicro.equipmentId);
			}
		} catch (err: unknown) {
			clientLogger.warn("[SanPinShiftRegistersPanel] Ошибка загрузки сводки журналов", err, {
				module: "SanPin",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить санитарные журналы смены. Проверьте связь и повторите.",
				"error",
			);
		} finally {
			setIsLoading(false);
		}
	}, [tempEquipmentId]);

	useEffect(() => {
		if (!isExpanded || summary !== null) return;
		void loadRegistersSummary();
	}, [isExpanded, summary, loadRegistersSummary]);

	const handleRunMicroclimateAutopilot = useCallback(async () => {
		if (isAutopilotBusy) return;
		setIsAutopilotBusy(true);
		try {
			const result = await runTemperatureHumidityShiftAutopilotApi({ period: tempPeriod });
			showToast(
				result.count > 0
					? `Записана норма микроклимата за смену: ${result.count} замеров`
					: "Замеры микроклимата за эту смену уже внесены",
				"success",
			);
			await loadRegistersSummary();
		} catch (err: unknown) {
			clientLogger.warn("[SanPinShiftRegistersPanel] Ошибка пакетной записи микроклимата", err, {
				module: "SanPin",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось записать норму микроклимата за смену",
				"error",
			);
		} finally {
			setIsAutopilotBusy(false);
		}
	}, [isAutopilotBusy, tempPeriod, loadRegistersSummary]);

	const handleCreateEquipment = useCallback(async () => {
		const trimmedName = equipmentName.trim();
		if (!trimmedName) {
			showToast("Укажите название прибора или холодильника", "warning");
			return;
		}
		try {
			const created = await createTemperatureHumidityEquipmentApi({
				equipmentType,
				name: trimmedName,
				location: equipmentLocation.trim() || "Кабинет 1",
				meterDeviceName: "Термометр-гигрометр электронный",
				targetTempMinCelsius: equipmentType === "refrigerator_cold" ? 2 : 18,
				targetTempMaxCelsius: equipmentType === "refrigerator_cold" ? 8 : 25,
				...(equipmentType === "room_ambient"
					? { targetHumidityMinPercent: 30, targetHumidityMaxPercent: 60 }
					: {}),
			});
			if (typeof created.id === "string") {
				setTempEquipmentId(created.id);
			}
			setEquipmentName("");
			setShowEquipmentForm(false);
			showToast(`Прибор «${trimmedName}» добавлен в журнал микроклимата`, "success");
			await loadRegistersSummary();
		} catch (err: unknown) {
			clientLogger.warn("[SanPinShiftRegistersPanel] Ошибка добавления прибора микроклимата", err, {
				module: "SanPin",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось добавить прибор микроклимата",
				"error",
			);
		}
	}, [equipmentName, equipmentLocation, equipmentType, loadRegistersSummary]);

	const handleRecordTemperatureLog = useCallback(async () => {
		const targetEqId = tempEquipmentId.trim();
		const numericTemp = Number(tempValue.replace(",", "."));
		if (!targetEqId || !Number.isFinite(numericTemp)) {
			showToast("Укажите прибор и корректную температуру в °C", "warning");
			return;
		}
		const todayYmd = summary?.date || getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE);
		try {
			await createTemperatureHumidityLogApi({
				equipmentId: targetEqId,
				measurementDate: todayYmd,
				measurementPeriod: tempPeriod,
				temperatureCelsius: numericTemp,
				notes: `Замер внёс: ${operatorName}`,
			});
			showToast(`Замер ${numericTemp}°C сохранён в журнал`, "success");
			await loadRegistersSummary();
		} catch (err: unknown) {
			clientLogger.warn("[SanPinShiftRegistersPanel] Ошибка записи замера температуры", err, {
				module: "SanPin",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить замер температуры",
				"error",
			);
		}
	}, [tempEquipmentId, tempValue, tempPeriod, summary?.date, operatorName, loadRegistersSummary]);

	const handleCreateBiohazardIncident = useCallback(async () => {
		try {
			await createEmergencyBiohazardLogApi({
				incidentDateTime: new Date().toISOString(),
				victimFullName: operatorName,
				victimRole: "Медицинская сестра",
				injuryType: injuryType.trim() || "Прокол при обработке инструмента",
				circumstances: circumstances.trim() || "Зафиксировано в смене",
				firstAidMeasures: firstAid.trim() || "Обработка по регламенту аптечки",
				antiHivKitUsed: true,
				bloodSampledForTesting: true,
				arvProphylaxisRecommended: false,
				arvProphylaxisStartedWithin72h: false,
				chiefPhysicianNotified: true,
			});
			setShowBiohazardForm(false);
			showToast("Запись аварийной ситуации сохранена в журнал", "success");
			await loadRegistersSummary();
		} catch (err: unknown) {
			clientLogger.warn("[SanPinShiftRegistersPanel] Ошибка записи аварийного журнала", err, {
				module: "SanPin",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить запись аварийной ситуации",
				"error",
			);
		}
	}, [operatorName, injuryType, circumstances, firstAid, loadRegistersSummary]);

	const handleExportRegisters = useCallback(async () => {
		if (isExportBusy) return;
		setIsExportBusy(true);
		try {
			const report = await fetchSanpinRegulatoryExportApi();
			if (typeof window !== "undefined" && typeof Blob !== "undefined") {
				const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json;charset=utf-8" });
				const url = URL.createObjectURL(blob);
				const link = document.createElement("a");
				link.href = url;
				link.download = `sanpin-journals-${report.date || "shift"}.json`;
				link.click();
				URL.revokeObjectURL(url);
			}
			showToast(
				`Выгрузка готова: циклов автоклавирования ${report.summary.totalSterilizationCycles}, партий предстерилизационной очистки ${report.summary.totalPsoBatches}`,
				"success",
			);
		} catch (err: unknown) {
			clientLogger.warn("[SanPinShiftRegistersPanel] Ошибка выгрузки журналов", err, {
				module: "SanPin",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось скачать пакет журналов для проверки",
				"error",
			);
		} finally {
			setIsExportBusy(false);
		}
	}, [isExportBusy]);

	const handleDeleteCleaningRecord = useCallback(
		async (entryId: string) => {
			try {
				await deletePreSterilizationCleaningEntryApi(entryId);
				showToast("Запись предстерилизационной очистки удалена", "success");
				await loadRegistersSummary();
				onRefreshCycles?.();
			} catch (err: unknown) {
				clientLogger.warn("[SanPinShiftRegistersPanel] Ошибка удаления записи очистки", err, {
					module: "SanPin",
				});
				showToast(
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось удалить запись предстерилизационной очистки",
					"error",
				);
			}
		},
		[loadRegistersSummary, onRefreshCycles],
	);

	const handleDeleteBactericidalEquipment = useCallback(async () => {
		const id = bactericidalIdToDelete.trim();
		if (!id) {
			showToast("Укажите идентификатор облучателя для списания", "warning");
			return;
		}
		try {
			await deleteBactericidalEquipmentApi(id);
			setBactericidalIdToDelete("");
			showToast("Облучатель удалён из списка оборудования", "success");
			await loadRegistersSummary();
		} catch (err: unknown) {
			clientLogger.warn("[SanPinShiftRegistersPanel] Ошибка удаления облучателя", err, {
				module: "SanPin",
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось удалить облучатель",
				"error",
			);
		}
	}, [bactericidalIdToDelete, loadRegistersSummary]);

	return (
		<div
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 flex flex-col gap-3"
			data-testid="sanpin-shift-registers-panel"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline={true}
					onClick={() => setIsExpanded((prev) => !prev)}
					className="max-w-full min-w-0 justify-start text-left text-xs sm:text-sm font-semibold text-[var(--ink)] hover:text-[var(--primary)]"
					data-testid="sanpin-shift-registers-toggle"
				>
					<span className="inline-flex items-center gap-1.5 min-w-0">
						{isExpanded ? (
							<ChevronDown className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						) : (
							<ChevronRight className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						)}
						<Thermometer className="w-4 h-4 shrink-0 text-[var(--primary)]" strokeWidth={1.75} />
						<span className="min-w-0 break-words">
							<span className="sm:hidden">Сменные журналы и выгрузка</span>
							<span className="hidden sm:inline">Сменные журналы клиники: микроклимат, очистка и выгрузка</span>
						</span>
					</span>
				</DenteButton>

				<div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto max-w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isAutopilotBusy}
						onClick={() => void handleRunMicroclimateAutopilot()}
						leftIcon={<CheckCircle2 strokeWidth={1.75} />}
						className="w-full sm:w-auto max-md:min-h-[44px]"
						data-testid="sanpin-microclimate-autopilot-btn"
					>
						<span className="sm:hidden">Микроклимат</span>
						<span className="hidden sm:inline">Записать норму микроклимата</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isExportBusy}
						onClick={() => void handleExportRegisters()}
						leftIcon={<Download strokeWidth={1.75} />}
						className="w-full sm:w-auto max-md:min-h-[44px]"
						data-testid="sanpin-regulatory-export-btn"
					>
						<span className="sm:hidden">Выгрузить</span>
						<span className="hidden sm:inline">Выгрузить журналы</span>
					</DenteButton>
				</div>
			</div>

			{isExpanded ? (
				<div className="flex flex-col gap-3 pt-2 border-t border-[var(--line)]">
					{isLoading ? (
						<div className="text-xs text-[var(--ink-muted)]">Загружаем сводку журналов смены…</div>
					) : summary ? (
						<div className="flex flex-wrap items-center gap-2 text-xs">
							<DenteBadge tone={summary.allPassed ? "success" : "warning"}>
								{summary.complianceStatusRu || "Сводка смены готова"}
							</DenteBadge>
							<DenteBadge tone="neutral">
								Автоклавирование: {summary.registers.sterilization.totalCycles}
							</DenteBadge>
							<DenteBadge tone="neutral">
								Предстерилизационная очистка: {summary.registers.pso.totalSamples}
							</DenteBadge>
							<DenteBadge tone="neutral">
								Микроклимат: {summary.registers.microclimate.measurementsCount}
							</DenteBadge>
							<DenteBadge tone="neutral">
								Аварийные ситуации: {incidents.length}
							</DenteBadge>
						</div>
					) : null}

					<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<span className="text-xs font-semibold text-[var(--ink)]">
									Контроль температуры и влажности
								</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setShowEquipmentForm((v) => !v)}
									leftIcon={<Plus strokeWidth={1.75} />}
								>
									Добавить прибор
								</DenteButton>
							</div>

							{showEquipmentForm ? (
								<div className="flex flex-col gap-2">
									<DenteInput
										value={equipmentName}
										onChange={(e) => setEquipmentName(e.target.value)}
										placeholder="Например: Холодильник Pozis №1"
									/>
									<div className="flex flex-wrap items-center gap-2">
										<DenteInput
											value={equipmentLocation}
											onChange={(e) => setEquipmentLocation(e.target.value)}
											placeholder="Помещение"
											containerClassName="flex-1 min-w-[140px]"
										/>
										<DenteSelect
											value={equipmentType}
											onChange={(val) =>
												setEquipmentType(val === "room_ambient" ? "room_ambient" : "refrigerator_cold")
											}
											ariaLabel="Тип прибора микроклимата"
											options={[
												{ value: "refrigerator_cold", label: "Холодильник (2–8 °C)" },
												{ value: "room_ambient", label: "Кабинет (18–25 °C)" },
											]}
										/>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => void handleCreateEquipment()}
										>
											Сохранить прибор
										</DenteButton>
									</div>
								</div>
							) : null}

							<div className="flex flex-wrap items-center gap-2">
								<DenteInput
									value={tempEquipmentId}
									onChange={(e) => setTempEquipmentId(e.target.value)}
									placeholder="Код прибора"
									containerClassName="flex-1 min-w-[130px]"
								/>
								<DenteInput
									value={tempValue}
									onChange={(e) => setTempValue(e.target.value)}
									placeholder="°C"
									containerClassName="w-24"
								/>
								<DenteSelect
									value={tempPeriod}
									onChange={(val) => setTempPeriod(val === "evening" ? "evening" : "morning")}
									ariaLabel="Смена замера"
									options={[
										{ value: "morning", label: "Утро" },
										{ value: "evening", label: "Вечер" },
									]}
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void handleRecordTemperatureLog()}
								>
									Внести замер
								</DenteButton>
							</div>
						</div>

						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
									<ShieldAlert className="w-4 h-4 text-[var(--warn-fg)]" strokeWidth={1.75} />
									Журнал аварийных ситуаций и списание оборудования
								</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setShowBiohazardForm((v) => !v)}
									leftIcon={<Plus strokeWidth={1.75} />}
								>
									Зафиксировать случай
								</DenteButton>
							</div>

							{showBiohazardForm ? (
								<div className="flex flex-col gap-2">
									<DenteInput
										value={injuryType}
										onChange={(e) => setInjuryType(e.target.value)}
										placeholder="Характер травмы или контакта"
									/>
									<DenteInput
										value={circumstances}
										onChange={(e) => setCircumstances(e.target.value)}
										placeholder="Обстоятельства"
									/>
									<DenteInput
										value={firstAid}
										onChange={(e) => setFirstAid(e.target.value)}
										placeholder="Принятые меры первой помощи"
									/>
									<div>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => void handleCreateBiohazardIncident()}
										>
											Сохранить запись
										</DenteButton>
									</div>
								</div>
							) : null}

							{summary && summary.psoRecords.length > 0 ? (
								<div className="flex flex-col gap-1.5">
									<span className="text-[11px] text-[var(--ink-muted)]">
										Записи предстерилизационной очистки за смену:
									</span>
									{summary.psoRecords.slice(0, 3).map((rec, idx) => {
										const recId = typeof rec.id === "string" ? rec.id : `cleaning-${idx}`;
										return (
											<div
												key={recId}
												className="flex items-center justify-between gap-2 text-xs px-2 py-1 rounded-lg bg-[var(--paper)] border border-[var(--line)]"
											>
												<span className="truncate text-[var(--ink)]">
													{typeof rec.notes === "string" && rec.notes.trim()
														? rec.notes
														: "Партия инструментов (контроль очистки)"}
												</span>
												{typeof rec.id === "string" ? (
													<DenteButton
														type="button"
														variant="destructive"
														size="sm"
														onClick={() => void handleDeleteCleaningRecord(recId)}
														leftIcon={<Trash2 strokeWidth={1.75} />}
													>
														Удалить
													</DenteButton>
												) : null}
											</div>
										);
									})}
								</div>
							) : null}

							<div className="flex flex-wrap items-center gap-2 pt-1">
								<DenteInput
									value={bactericidalIdToDelete}
									onChange={(e) => setBactericidalIdToDelete(e.target.value)}
									placeholder="Код облучателя для списания"
									containerClassName="flex-1 min-w-[160px]"
								/>
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									onClick={() => void handleDeleteBactericidalEquipment()}
									leftIcon={<Trash2 strokeWidth={1.75} />}
								>
									Списать облучатель
								</DenteButton>
							</div>
						</div>
					</div>
				</div>
			) : null}
		</div>
	);
};

export default SanPinShiftRegistersPanel;
