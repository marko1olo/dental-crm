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
import { DenteButton, DenteSegmented } from "../../ui";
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
			render: (c) => (
				<input
					type="text"
					value={c.canalName}
					onChange={(e) => onUpdateCanal(c.id, "canalName", e.target.value)}
					className="w-16 px-1.5 py-1 rounded border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] text-xs font-bold"
				/>
			),
		},
		{
			key: "isObliterated",
			header: "Склероз",
			render: (c) => (
				<label className="inline-flex items-center gap-1 cursor-pointer">
					<input
						type="checkbox"
						checked={Boolean(c.isObliterated)}
						onChange={() => onToggleObliteration(c.id)}
						className="rounded text-[var(--primary)] cursor-pointer"
					/>
					<span className="text-[11px] text-[var(--muted)]">Облит.</span>
				</label>
			),
		},
		{
			key: "workingLengthMm",
			header: "Длина WL",
			render: (c) => (
				<div className="flex items-center gap-1">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAdjustLength(c.id, -0.5)}
						aria-label="Уменьшить длину на 0.5 мм"
						className="sm:!h-6 sm:!w-6 !px-0 font-bold"
					>
						-
					</DenteButton>
					<input
						type="number"
						step="0.5"
						min={activeTooth >= 51 && activeTooth <= 85 ? "5" : "10"}
						max="35"
						value={c.workingLengthMm || 0}
						onChange={(e) => onUpdateCanalLength(c.id, e.target.value)}
						className="w-14 px-1.5 py-1 rounded border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs text-center font-bold"
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAdjustLength(c.id, 0.5)}
						aria-label="Увеличить длину на 0.5 мм"
						className="sm:!h-6 sm:!w-6 !px-0 font-bold"
					>
						+
					</DenteButton>
				</div>
			),
		},
		{
			key: "apexLocatorReading",
			header: "Апекс",
			render: (c) => (
				<select
					value={c.apexLocatorReading || "0.0 (Apex)"}
					onChange={(e) => onUpdateCanal(c.id, "apexLocatorReading", e.target.value)}
					className="pl-2 pr-6 py-1 rounded border border-[var(--line)] bg-[var(--paper)] text-[var(--success)] text-xs font-semibold cursor-pointer"
				>
					<option value="0.0 (Apex)">0.0 Apex</option>
					<option value="-0.5 мм">-0.5 мм</option>
					<option value="+0.5 мм">+0.5 мм</option>
					<option value="-1.0 мм">-1.0 мм</option>
					<option value="За апексом">За апексом</option>
				</select>
			),
		},
		{
			key: "masterApicalFile",
			header: "Мастер-файл MAF",
			render: (c) => (
				<select
					value={c.masterApicalFile}
					onChange={(e) => onUpdateCanal(c.id, "masterApicalFile", e.target.value)}
					className="pl-2 pr-7 py-1 rounded border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs min-w-[165px] cursor-pointer"
				>
					{CANONICAL_MAF_SIZES.map((opt) => (
						<option key={opt.label} value={opt.label}>
							{opt.label} ({opt.system})
						</option>
					))}
					{CURATED_ISO_MAF_OPTIONS.map((opt) => (
						<option key={opt} value={opt}>
							{opt}
						</option>
					))}
				</select>
			),
		},
		{
			key: "taper",
			header: "Конусность",
			render: (c) => (
				<select
					value={c.taper}
					onChange={(e) => onUpdateCanal(c.id, "taper", e.target.value)}
					className="pl-2 pr-6 py-1 rounded border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs min-w-[105px] cursor-pointer"
				>
					<option value=".04 (Конусность 4%)">.04 (4%)</option>
					<option value=".06 (Конусность 6%)">.06 (6%)</option>
					<option value=".02 (Конусность 2%)">.02 (2%)</option>
				</select>
			),
		},
		{
			key: "sealer",
			header: "Обтурация и силер",
			render: (c) => (
				<select
					value={c.sealer || "AH Plus (эпоксидный герметик)"}
					onChange={(e) => onUpdateCanal(c.id, "sealer", e.target.value)}
					className="pl-2 pr-6 py-1 rounded border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs min-w-[180px] cursor-pointer"
				>
					{CURATED_SEALERS.map((s) => (
						<option key={s} value={s}>
							{s}
						</option>
					))}
				</select>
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
		<div className="border border-[var(--line)] rounded-2xl bg-[var(--paper)] overflow-hidden shadow-xs">
			<div className="p-3 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<SlidersHorizontal size={14} className="text-[var(--primary)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)] truncate">
						<span className="sm:hidden">Каналы #{activeTooth}</span>
						<span className="hidden sm:inline">Корневые каналы зуба #{activeTooth}</span>
					</span>
					<span className="text-[11px] text-[var(--muted)] shrink-0">({canals.length} {canals.length === 1 ? "канал" : "канала"})</span>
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
				<div className="mx-3 mt-3 p-2.5 rounded-xl bg-[var(--warning-soft,rgba(245,158,11,0.1))] border border-[var(--warning,var(--line))] text-xs text-[var(--ink)] flex items-center gap-2" data-testid="endo-anatomical-variation-hint">
					<AlertTriangle size={15} className="text-[var(--warning)] shrink-0" />
					<span>
						<strong className="font-semibold">Редкая анатомическая вариация:</strong> для {toothGroup} характерно {expectedCanalsText}. Проверьте КЛКТ.
					</span>
				</div>
			)}

			<div className="p-1.5 sm:p-2.5">
				<div className="hidden md:block">
					<DenteVirtualTable<EndoCanalData>
						rows={[...canals]}
						columns={columns}
						getRowKey={(c) => c.id}
						rowHeightPx={48}
						containerHeightPx={Math.min(230, Math.max(200, canals.length * 140 + 44))}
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
									<input
										type="text"
										value={activeMobileCanal.canalName}
										onChange={(e) => onUpdateCanal(activeMobileCanal.id, "canalName", e.target.value)}
										className="w-16 px-2 py-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] text-xs font-bold"
									/>
									<span className="text-xs font-bold text-[var(--primary)]">
										{activeMobileCanal.isObliterated ? "Облитерирован" : `${activeMobileCanal.workingLengthMm} мм`}
									</span>
								</div>
								<div className="flex items-center gap-2">
									<label className="flex items-center gap-1 text-[11px] text-[var(--muted)]">
										<input
											type="checkbox"
											checked={Boolean(activeMobileCanal.isObliterated)}
											onChange={() => onToggleObliteration(activeMobileCanal.id)}
											className="rounded text-[var(--primary)]"
										/>
										<span>Склероз</span>
									</label>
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
									<input
										type="number"
										step="0.5"
										min={activeTooth >= 51 && activeTooth <= 85 ? "5" : "10"}
										max="35"
										value={activeMobileCanal.workingLengthMm || 0}
										onChange={(e) => onUpdateCanalLength(activeMobileCanal.id, e.target.value)}
										className="min-h-[44px] flex-1 px-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-center font-bold text-sm"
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
							<div className="grid grid-cols-[115px_1fr] gap-2">
								<div>
									<span className="text-[11px] text-[var(--muted)] block mb-1">Апекслокатор:</span>
									<select
										value={activeMobileCanal.apexLocatorReading || "0.0 (Apex)"}
										onChange={(e) => onUpdateCanal(activeMobileCanal.id, "apexLocatorReading", e.target.value)}
										className="min-h-[44px] w-full pl-2 pr-7 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--success)] text-xs font-semibold"
									>
										<option value="0.0 (Apex)">0.0 Apex</option>
										<option value="-0.5 мм">-0.5 мм</option>
										<option value="+0.5 мм">+0.5 мм</option>
										<option value="-1.0 мм">-1.0 мм</option>
										<option value="За апексом">За апексом</option>
									</select>
								</div>
								<div>
									<span className="text-[11px] text-[var(--muted)] block mb-1">Мастер-файл MAF:</span>
									<select
										value={activeMobileCanal.masterApicalFile}
										onChange={(e) => onUpdateCanal(activeMobileCanal.id, "masterApicalFile", e.target.value)}
										className="min-h-[44px] w-full pl-2 pr-7 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs font-medium"
									>
										{CANONICAL_MAF_SIZES.map((opt) => (
											<option key={opt.label} value={opt.label}>
												{opt.label}
											</option>
										))}
										{CURATED_ISO_MAF_OPTIONS.map((opt) => (
											<option key={opt} value={opt}>
												{opt}
											</option>
										))}
									</select>
								</div>
							</div>
							<div>
								<span className="text-[11px] text-[var(--muted)] block mb-1">Силер или герметик:</span>
								<select
									value={activeMobileCanal.sealer || "AH Plus (эпоксидный герметик)"}
									onChange={(e) => onUpdateCanal(activeMobileCanal.id, "sealer", e.target.value)}
									className="min-h-[44px] w-full pl-2 pr-7 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs font-medium"
								>
									{CURATED_SEALERS.map((s) => (
										<option key={s} value={s}>
											{s}
										</option>
									))}
								</select>
							</div>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
