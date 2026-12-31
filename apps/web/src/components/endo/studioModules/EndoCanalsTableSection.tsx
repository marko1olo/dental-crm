/**
 * DENTE Dental CRM — Endodontic Canals Table & Cards Section
 * apps/web/src/components/endo/studioModules/EndoCanalsTableSection.tsx
 *
 * Декомпозированная секция разметки и управления анатомическими корневыми каналами (Мандаты 8e, 8am, Apple HIG).
 * Поддержка десктопной таблицы с быстрым вводом и сенсорных карточек Apple HIG для мобильных устройств.
 */

import React, { useMemo, useState } from "react";
import { SlidersHorizontal, Check, Trash2, AlertTriangle } from "lucide-react";
import { getAnatomicalRootCanalCount, type EndoCanalData } from "@dental/shared";
import {
	CANONICAL_MAF_SIZES,
	CURATED_ISO_MAF_OPTIONS,
	CURATED_SEALERS,
} from "../endodonticsCatalogData";
import { DenteButton, DenteCheckbox, DenteInput, DenteSegmented, DenteSelect } from "../../ui";
import { DenteVirtualTable, type DenteVirtualColumn } from "../../ui/DenteVirtualTable";

export interface EndoCanalsTableSectionProps {
	readonly activeTooth: number;
	readonly canals: readonly EndoCanalData[];
	readonly onApplyAllCanalsApex00: () => void;
	readonly onUpdateCanal: <K extends keyof EndoCanalData>(id: string, field: K, val: EndoCanalData[K]) => void;
	readonly onToggleObliteration: (id: string) => void;
	readonly onAdjustLength: (id: string, delta: number) => void;
	readonly onUpdateCanalLength: (id: string, rawVal: number | string) => void;
	readonly onRemoveCanal: (id: string) => void;
}

function formatMobileCanalLengthLabel(canal: EndoCanalData): string {
	if (canal.isObliterated) return "Облитерирован";
	if (
		canal.workingLengthMm === null ||
		canal.workingLengthMm === undefined ||
		String(canal.workingLengthMm).trim() === ""
	) {
		return "Не указана";
	}
	return `${canal.workingLengthMm} мм`;
}

function formatCanalsCountRu(count: number): string {
	const abs = Math.abs(Math.trunc(count));
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	const word =
		mod100 >= 11 && mod100 <= 14
			? "каналов"
			: mod10 === 1
				? "канал"
				: mod10 >= 2 && mod10 <= 4
					? "канала"
					: "каналов";
	return `${abs} ${word}`;
}

export function EndoCanalsTableSection(props: EndoCanalsTableSectionProps) {
	const {
		activeTooth,
		canals,
		onApplyAllCanalsApex00,
		onUpdateCanal,
		onToggleObliteration,
		onAdjustLength,
		onUpdateCanalLength,
		onRemoveCanal,
	} = props;

	const [activeMobileCanalId, setActiveMobileCanalId] = useState<string>(canals[0]?.id ?? "");
	const activeMobileCanal = useMemo(
		() => canals.find((c) => c.id === activeMobileCanalId) ?? canals[0] ?? null,
		[canals, activeMobileCanalId],
	);

	const expectedCanals = useMemo(() => getAnatomicalRootCanalCount(activeTooth), [activeTooth]);
	const hasAnatomicalVariation = canals.length > expectedCanals;

	const toothGroup = useMemo(() => {
		const pos = activeTooth % 10;
		if (pos === 1 || pos === 2) return "резца";
		if (pos === 3) return "клыка";
		if (pos === 4 || pos === 5) return "премоляра";
		return "моляра";
	}, [activeTooth]);

	const expectedCanalsText = useMemo(() => {
		if (expectedCanals === 1) return "1–2 канала";
		if (expectedCanals === 2) return "2–3 канала";
		if (expectedCanals === 3) return "3–4 канала";
		return `${expectedCanals} каналов`;
	}, [expectedCanals]);

	const columns = useMemo<readonly DenteVirtualColumn<EndoCanalData>[]>(() => [
		{
			key: "canalName",
			header: "Канал",
			widthClass: "w-[76px] min-w-[76px]",
			render: (c) => (
				<DenteInput
					type="text"
					value={c.canalName}
					aria-label={`Название канала ${c.canalName}`}
					onChange={(e) => onUpdateCanal(c.id, "canalName", e.target.value)}
					containerClassName="w-16"
					className="h-7 min-h-[28px] !px-2 text-xs font-bold"
				/>
			),
		},
		{
			key: "isObliterated",
			header: "Склероз",
			widthClass: "w-[68px] min-w-[68px]",
			align: "center",
			render: (c) => (
				<div className="flex justify-center">
					<DenteCheckbox
						aria-label={`Облитерация / склероз канала ${c.canalName}`}
						checked={Boolean(c.isObliterated)}
						onCheckedChange={() => onToggleObliteration(c.id)}
					/>
				</div>
			),
		},
		{
			key: "workingLengthMm",
			header: "Длина, мм",
			widthClass: "w-[132px] min-w-[132px]",
			render: (c) => (
				<div className="flex items-center justify-center gap-1 min-w-[116px] shrink-0 whitespace-nowrap">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAdjustLength(c.id, -0.5)}
						aria-label="Уменьшить длину на 0.5 мм"
						className="sm:!h-6 sm:!w-6 !min-w-[24px] !px-0 font-bold shrink-0"
					>
						-
					</DenteButton>
					<DenteInput
						type="number"
						step="0.5"
						min={activeTooth >= 51 && activeTooth <= 85 ? "5" : "10"}
						max="35"
						placeholder="21"
						value={c.isObliterated ? "0" : String(c.workingLengthMm ?? "").trim()}
						aria-label={`Рабочая длина канала ${c.canalName} (мм)`}
						onChange={(e) => onUpdateCanalLength(c.id, e.target.value)}
						containerClassName="!w-[52px] shrink-0"
						className="h-7 min-h-[28px] !px-1 text-xs text-center font-mono font-bold bg-[var(--paper)] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAdjustLength(c.id, 0.5)}
						aria-label="Увеличить длину на 0.5 мм"
						className="sm:!h-6 sm:!w-6 !min-w-[24px] !px-0 font-bold shrink-0"
					>
						+
					</DenteButton>
				</div>
			),
		},
		{
			key: "apexLocatorReading",
			header: "Апекс",
			widthClass: "w-[114px] min-w-[114px]",
			render: (c) => (
				<DenteSelect
					value={c.apexLocatorReading || "0.0 (Apex)"}
					onChange={(val) => onUpdateCanal(c.id, "apexLocatorReading", val)}
					ariaLabel={`Показания апекслокатора ${c.canalName}`}
					className="w-[100px] [&_button]:h-7 [&_button]:min-h-[28px] [&_button]:text-xs [&_button]:font-semibold"
					options={[
						{ value: "0.0 (Apex)", label: "0.0 Apex" },
						{ value: "-0.5 мм", label: "-0.5 мм" },
						{ value: "+0.5 мм", label: "+0.5 мм" },
						{ value: "-1.0 мм", label: "-1.0 мм" },
						{ value: "За апексом", label: "За апексом" },
					]}
				/>
			),
		},
		{
			key: "masterApicalFile",
			header: "Мастер-файл MAF",
			widthClass: "w-[152px] min-w-[152px]",
			render: (c) => (
				<DenteSelect
					value={c.masterApicalFile}
					onChange={(val) => onUpdateCanal(c.id, "masterApicalFile", val)}
					ariaLabel={`Мастер-файл MAF ${c.canalName}`}
					className="w-[138px] [&_button]:h-7 [&_button]:min-h-[28px] [&_button]:text-xs"
					options={[
						...CANONICAL_MAF_SIZES.map((opt) => ({
							value: opt.label,
							label: `${opt.label} (${opt.system})`,
						})),
						...CURATED_ISO_MAF_OPTIONS.map((opt) => ({
							value: opt,
							label: opt,
						})),
					]}
				/>
			),
		},
		{
			key: "taper",
			header: "Конусность",
			render: (c) => (
				<DenteSelect
					value={c.taper}
					onChange={(val) => onUpdateCanal(c.id, "taper", val)}
					ariaLabel={`Конусность канала ${c.canalName}`}
					className="min-w-[94px] [&_button]:h-7 [&_button]:min-h-[28px] [&_button]:text-xs"
					options={[
						{ value: ".04 (Конусность 4%)", label: ".04 (4%)" },
						{ value: ".06 (Конусность 6%)", label: ".06 (6%)" },
						{ value: ".02 (Конусность 2%)", label: ".02 (2%)" },
					]}
				/>
			),
		},
		{
			key: "sealer",
			header: "Обтурация и силер",
			render: (c) => (
				<DenteSelect
					value={c.sealer || "Эпоксидный полимерный силер"}
					onChange={(val) => onUpdateCanal(c.id, "sealer", val)}
					ariaLabel={`Обтурация и силер ${c.canalName}`}
					className="min-w-[148px] [&_button]:h-7 [&_button]:min-h-[28px] [&_button]:text-xs"
					options={CURATED_SEALERS.map((s) => ({ value: s, label: s }))}
				/>
			),
		},
		{
			key: "actions",
			header: "Удалить",
			align: "center",
			render: (c) => (
				canals.length > 1 ? (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onRemoveCanal(c.id)}
						aria-label="Удалить канал"
						title="Удалить"
						className="sm:!h-7 sm:!w-7 !px-0 !text-[var(--danger)] hover:!bg-[var(--danger-soft)]"
						leftIcon={<Trash2 className="w-3.5 h-3.5" />}
					/>
				) : null
			),
		},
	], [activeTooth, canals.length, onAdjustLength, onRemoveCanal, onToggleObliteration, onUpdateCanal, onUpdateCanalLength]);

	return (
		<div className="space-y-2">
			<div className="flex items-center justify-between gap-2 px-0.5">
				<div className="flex items-center gap-2 min-w-0">
					<SlidersHorizontal size={14} className="text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)] truncate">
						<span className="sm:hidden">Каналы #{activeTooth}</span>
						<span className="hidden sm:inline">Корневые каналы зуба #{activeTooth}</span>
					</span>
					<span className="text-[11px] text-[var(--muted)] shrink-0">({formatCanalsCountRu(canals.length)})</span>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onApplyAllCanalsApex00}
						data-testid="btn-endo-all-apex-00"
						className="btn-endo-all-apex-00 !text-[var(--success)] !bg-[var(--success-soft)] !border-[var(--success)]/30"
						title="Выставить 0.0 Apex на все каналы"
						leftIcon={<Check className="w-3.5 h-3.5 text-[var(--success)]" />}
					>
						Все 0.0 (Apex)
					</DenteButton>
				</div>
			</div>

			{/* Анатомическая подсказка топологии Wheeler */}
			{hasAnatomicalVariation && (
				<div className="p-2.5 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning-line)] text-xs text-[var(--ink)] flex items-center gap-2" data-testid="endo-anatomical-variation-hint">
					<AlertTriangle size={15} className="text-[var(--warning)] shrink-0" />
					<span>
						<strong className="font-semibold">Редкая анатомическая вариация:</strong> для {toothGroup} характерно {expectedCanalsText}. Проверьте КЛКТ.
					</span>
				</div>
			)}

			<div>
				<div className="hidden md:block">
					<DenteVirtualTable<EndoCanalData>
						rows={[...canals]}
						columns={columns}
						getRowKey={(c) => c.id}
						rowHeightPx={48}
						containerHeightPx={Math.min(280, Math.max(190, canals.length * 48 + 46))}
						className="[&_th]:px-2 [&_td]:px-2"
						ariaLabel={`Корневые каналы зуба #${activeTooth}`}
					/>
				</div>

				<div className="md:hidden space-y-2.5">
					{canals.length > 1 && activeMobileCanal && (
						<DenteSegmented<string>
							ariaLabel="Выбор корневого канала"
							className="flex-wrap overflow-visible w-full [&>button]:min-h-[44px]"
							value={activeMobileCanal.id}
							onChange={setActiveMobileCanalId}
							options={canals.map((c, idx) => ({
								value: c.id,
								label: c.canalName || `Канал ${idx + 1}`,
							}))}
						/>
					)}
					{activeMobileCanal && (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2">
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<DenteInput
										type="text"
										value={activeMobileCanal.canalName}
										aria-label={`Название канала ${activeMobileCanal.canalName}`}
										onChange={(e) => onUpdateCanal(activeMobileCanal.id, "canalName", e.target.value)}
										containerClassName="w-20"
										className="text-xs font-bold"
									/>
									<span className="text-xs font-bold text-[var(--primary-text)]">
										{formatMobileCanalLengthLabel(activeMobileCanal)}
									</span>
								</div>
								<div className="flex items-center gap-2">
									<DenteCheckbox
										label="Склероз"
										checked={Boolean(activeMobileCanal.isObliterated)}
										onCheckedChange={() => onToggleObliteration(activeMobileCanal.id)}
										className="[&_span.block]:text-[11px] [&_span.block]:text-[var(--muted)]"
									/>
									{canals.length > 1 && (
										<DenteButton
											variant="ghost"
											size="sm"
											onClick={() => onRemoveCanal(activeMobileCanal.id)}
											aria-label="Удалить канал"
											className="max-md:min-h-[44px] max-md:min-w-[44px] !px-0 !text-[var(--danger)] hover:!bg-[var(--danger-soft)]"
											leftIcon={<Trash2 className="w-3.5 h-3.5" />}
										/>
									)}
								</div>
							</div>
							<div className="flex items-center gap-2">
								<span className="text-[11px] text-[var(--muted)] w-14">Длина:</span>
								<div className="flex items-center gap-1 flex-1">
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => onAdjustLength(activeMobileCanal.id, -0.5)}
										aria-label="Уменьшить длину на 0.5 мм"
										className="max-md:min-h-[44px] w-11 !px-0 font-bold"
									>
										-
									</DenteButton>
									<DenteInput
										type="number"
										step="0.5"
										min={activeTooth >= 51 && activeTooth <= 85 ? "5" : "10"}
										max="35"
										placeholder="21"
										value={activeMobileCanal.isObliterated ? "0" : String(activeMobileCanal.workingLengthMm ?? "").trim()}
										aria-label="Рабочая длина канала (мм)"
										onChange={(e) => onUpdateCanalLength(activeMobileCanal.id, e.target.value)}
										containerClassName="flex-1"
										className="text-center font-bold bg-[var(--paper)]"
									/>
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => onAdjustLength(activeMobileCanal.id, 0.5)}
										aria-label="Увеличить длину на 0.5 мм"
										className="max-md:min-h-[44px] w-11 !px-0 font-bold"
									>
										+
									</DenteButton>
								</div>
							</div>
							<div className="grid grid-cols-[120px_1fr] gap-2">
								<div>
									<DenteSelect
										label="Апекслокатор:"
										value={activeMobileCanal.apexLocatorReading || "0.0 (Apex)"}
										onChange={(val) => onUpdateCanal(activeMobileCanal.id, "apexLocatorReading", val)}
										options={[
											{ value: "0.0 (Apex)", label: "0.0 Apex" },
											{ value: "-0.5 мм", label: "-0.5 мм" },
											{ value: "+0.5 мм", label: "+0.5 мм" },
											{ value: "-1.0 мм", label: "-1.0 мм" },
											{ value: "За апексом", label: "За апексом" },
										]}
									/>
								</div>
								<div>
									<DenteSelect
										label="Мастер-файл MAF:"
										value={activeMobileCanal.masterApicalFile}
										onChange={(val) => onUpdateCanal(activeMobileCanal.id, "masterApicalFile", val)}
										options={[
											...CANONICAL_MAF_SIZES.map((opt) => ({
												value: opt.label,
												label: opt.label,
											})),
											...CURATED_ISO_MAF_OPTIONS.map((opt) => ({
												value: opt,
												label: opt,
											})),
										]}
									/>
								</div>
							</div>
							<div>
								<DenteSelect
									label="Силер или герметик:"
									value={activeMobileCanal.sealer || "Эпоксидный полимерный силер"}
									onChange={(val) => onUpdateCanal(activeMobileCanal.id, "sealer", val)}
									options={CURATED_SEALERS.map((s) => ({ value: s, label: s }))}
								/>
							</div>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
