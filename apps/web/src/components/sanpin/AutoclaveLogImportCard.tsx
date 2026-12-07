import React, { useRef, useState } from "react";
import {
	generateUuidV7,
	type AutoclaveImportResult,
	type AutoclaveVendor,
} from "@dental/shared";
import {
	AlertTriangle,
	CheckCircle2,
	ChevronDown,
	ChevronUp,
	FileText,
	FileUp,
	RefreshCw,
} from "lucide-react";
import { z } from "zod";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteBadge, DenteButton, DenteSelect } from "../ui";

const parsedCycleSchema = z.object({
	cycleNumber: z.number(),
	programName: z.string(),
	temperatureC: z.number(),
	pressureBar: z.number(),
	holdingMinutes: z.number(),
	startedAt: z.string(),
	result: z.enum(["passed", "failed"]),
	isBowieDickOrHelixTest: z.boolean(),
});

const autoclaveImportResultSchema = z.object({
	batchId: z.string(),
	vendor: z.enum(["melag", "wh_lisa", "euronda", "generic"]),
	autoclaveSerial: z.string(),
	sourceFileSha256: z.string(),
	deduplicated: z.boolean(),
	importedCyclesCount: z.number(),
	importedTestsCount: z.number(),
	labelsPrintedCount: z.number(),
	cycles: z.array(parsedCycleSchema),
});

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const chunk = bytes.subarray(i, i + chunkSize);
		binary += String.fromCharCode(...chunk);
	}
	return btoa(binary);
}

async function readFileAsBase64(file: File): Promise<string> {
	if (typeof file.arrayBuffer === "function") {
		const buffer = await file.arrayBuffer();
		return bytesToBase64(new Uint8Array(buffer));
	}
	const text = await file.text();
	const encoded = new TextEncoder().encode(text);
	return bytesToBase64(encoded);
}

const VENDOR_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
	{ value: "auto", label: "Автовыбор (Melag / W&H / Euronda)" },
	{ value: "melag", label: "Melag Vacuklav" },
	{ value: "wh_lisa", label: "W&H Lisa" },
	{ value: "euronda", label: "Euronda E9 / E10" },
	{ value: "generic", label: "Другой текстовый журнал" },
];

export interface AutoclaveLogImportCardProps {
	readonly operatorName?: string | undefined;
	readonly sterilizerEquipmentId?: string | undefined;
	readonly defaultCollapsed?: boolean | undefined;
	readonly onImported?: ((result: AutoclaveImportResult) => void) | undefined;
}

export const AutoclaveLogImportCard: React.FC<AutoclaveLogImportCardProps> = ({
	operatorName,
	sterilizerEquipmentId,
	defaultCollapsed = false,
	onImported,
}) => {
	const [isExpanded, setIsExpanded] = useState(!defaultCollapsed);
	const [vendorChoice, setVendorChoice] = useState<string>("auto");
	const [isImporting, setIsImporting] = useState(false);
	const [importError, setImportError] = useState<string | null>(null);
	const [lastResult, setLastResult] = useState<AutoclaveImportResult | null>(null);
	const [selectedFileName, setSelectedFileName] = useState<string>("");
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;

		setSelectedFileName(file.name);
		setIsImporting(true);
		setImportError(null);

		try {
			const contentBase64 = await readFileAsBase64(file);
			const explicitVendor: AutoclaveVendor | undefined =
				vendorChoice === "melag" ||
				vendorChoice === "wh_lisa" ||
				vendorChoice === "euronda" ||
				vendorChoice === "generic"
					? vendorChoice
					: undefined;

			const body: Record<string, unknown> = {
				sourceFileName: file.name,
				contentBase64,
				printLabels: false,
			};
			if (explicitVendor) body.vendor = explicitVendor;
			if (sterilizerEquipmentId) body.sterilizerEquipmentId = sterilizerEquipmentId;
			if (operatorName && operatorName.trim()) body.operatorName = operatorName.trim();

			const res = await fetch("/api/sterilization/autoclave-import", {
				method: "POST",
				headers: {
					...denteClinicalMutationHeaders(),
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify(body),
			});

			if (!res.ok) {
				const errMsg = await readApiErrorMessage(
					res,
					"Не удалось загрузить файл журнала автоклава",
				);
				throw new Error(errMsg);
			}

			const rawJson: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(rawJson);
			const candidate = isPlainRecord(unwrapped) ? unwrapped : rawJson;
			const parsed = autoclaveImportResultSchema.safeParse(candidate);
			if (!parsed.success) {
				throw new Error("Сервер вернул некорректный отчёт загрузки журнала автоклава");
			}

			setLastResult(parsed.data);
			if (parsed.data.deduplicated) {
				showToast("Этот файл журнала автоклава уже был загружен ранее.", "info", 3500);
			} else {
				showToast(
					`Загружено циклов смены: ${parsed.data.importedCyclesCount}`,
					"success",
					3500,
				);
			}
			onImported?.(parsed.data);
		} catch (err: unknown) {
			clientLogger.warn("[AutoclaveLogImportCard] Autoclave batch import failed", err, {
				module: "SanPin",
			});
			const msg = err instanceof Error ? err.message : "Ошибка загрузки файла автоклава";
			setImportError(msg);
		} finally {
			setIsImporting(false);
			if (fileInputRef.current) fileInputRef.current.value = "";
		}
	};

	return (
		<div
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 sm:p-4 flex flex-col gap-3 shadow-2xs"
			data-testid="autoclave-log-import-card"
		>
			<input
				ref={fileInputRef}
				type="file"
				accept=".pro,.str,.log,.txt,.xml,.csv,.dat"
				onChange={(e) => void handleFileChange(e)}
				className="hidden"
				data-testid="autoclave-log-file-input"
			/>

			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
						<FileUp className="w-4 h-4 shrink-0" />
					</div>
					<div className="min-w-0">
						<div className="text-xs sm:text-sm font-semibold text-[var(--ink)]">
							Импорт журнала с флешки автоклава
						</div>
						<div className="text-xs text-[var(--ink-muted)] leading-snug">
							Пакетная загрузка всей смены для Melag, W&H Lisa и Euronda
						</div>
					</div>
				</div>

				<div className="flex items-center gap-2 shrink-0">
					{defaultCollapsed ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsExpanded((prev) => !prev)}
							className="max-md:min-h-[44px]"
							leftIcon={
								isExpanded ? (
									<ChevronUp className="w-3.5 h-3.5 shrink-0" />
								) : (
									<ChevronDown className="w-3.5 h-3.5 shrink-0" />
								)
							}
							data-testid="btn-toggle-autoclave-import"
						>
							{isExpanded ? "Скрыть" : "Загрузить файл"}
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isImporting}
							onClick={() => fileInputRef.current?.click()}
							className="max-md:min-h-[44px]"
							leftIcon={
								isImporting ? (
									<RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
								) : (
									<FileUp className="w-3.5 h-3.5 shrink-0" />
								)
							}
							data-testid="btn-select-autoclave-log-file"
						>
							{isImporting ? "Загрузка..." : "Выбрать файл с флешки"}
						</DenteButton>
					)}
				</div>
			</div>

			{isExpanded && (
				<div className="flex flex-col gap-3 pt-2 border-t border-[var(--line)]">
					<div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-end">
						<DenteSelect
							label="Модель автоклава"
							value={vendorChoice}
							onChange={(val) => setVendorChoice(val)}
							options={VENDOR_OPTIONS.map((opt) => ({
								value: opt.value,
								label: opt.label,
							}))}
						/>
						{defaultCollapsed && (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								loading={isImporting}
								onClick={() => fileInputRef.current?.click()}
								className="max-md:min-h-[44px]"
								leftIcon={<FileUp className="w-4 h-4 shrink-0" />}
								data-testid="btn-select-autoclave-log-file"
							>
								{isImporting ? "Загрузка..." : "Выбрать файл"}
							</DenteButton>
						)}
					</div>

					{selectedFileName && !importError && !lastResult && (
						<div className="text-xs text-[var(--ink-muted)] flex items-center gap-1.5">
							<FileText className="w-3.5 h-3.5 shrink-0 text-[var(--primary)]" />
							<span>Файл: {selectedFileName}</span>
						</div>
					)}

					{importError && (
						<div
							className="p-2.5 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-xs text-[var(--danger)] flex items-center gap-2"
							role="alert"
							data-testid="autoclave-import-error"
						>
							<AlertTriangle className="w-4 h-4 shrink-0" />
							<span>{importError}</span>
						</div>
					)}

					{lastResult && (
						<div
							className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-2"
							data-testid="autoclave-import-result"
						>
							<div className="flex items-center justify-between gap-2 flex-wrap">
								<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
									<CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--primary)]" />
									<span>
										{lastResult.deduplicated
											? "Этот файл уже был загружен ранее — дубли циклов не созданы"
											: `Импортировано циклов: ${lastResult.importedCyclesCount} (тестов: ${lastResult.importedTestsCount})`}
									</span>
								</div>
								<DenteBadge tone={lastResult.deduplicated ? "warning" : "success"}>
									{lastResult.deduplicated ? "Повторный файл" : "Смена загружена"}
								</DenteBadge>
							</div>

							{lastResult.cycles.length > 0 && (
								<div className="space-y-1.5 max-h-40 overflow-y-auto">
									{lastResult.cycles.map((cyc, idx) => (
										<div
											key={`${cyc.cycleNumber}-${idx}`}
											className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-xs"
										>
											<span className="font-medium text-[var(--ink)] truncate">
												Цикл №{cyc.cycleNumber} · {cyc.programName} ({cyc.temperatureC}°C,{" "}
												{cyc.holdingMinutes} мин)
											</span>
											<span
												className={`font-semibold shrink-0 ${
													cyc.result === "passed"
														? "text-[var(--success-ink)]"
														: "text-[var(--danger)]"
												}`}
											>
												{cyc.result === "passed" ? "Пройден" : "Сбой цикла"}
											</span>
										</div>
									))}
								</div>
							)}
						</div>
					)}
				</div>
			)}
		</div>
	);
};
