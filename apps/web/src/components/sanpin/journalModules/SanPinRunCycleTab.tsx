import React from "react";
import { CheckCircle2, UserCheck } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
} from "../../ui/index.js";

const PRESET_PACK_COUNTS = [4, 8, 12, 16, 24] as const;

export interface SanPinRunCycleTabProps {
	readonly selectedAutoclaveId: string;
	readonly setSelectedAutoclaveId: (val: string) => void;
	readonly selectedRegime: "standard_134" | "delicate_121" | "quick_134";
	readonly setSelectedRegime: (val: "standard_134" | "delicate_121" | "quick_134") => void;
	readonly packagesCount: number;
	readonly setPackagesCount: (val: number) => void;
	readonly itemsSummaryInput: string;
	readonly setItemsSummaryInput: (val: string) => void;
	readonly operatorName: string;
	readonly setOperatorName: (val: string) => void;
	readonly isBatchSubmitting: boolean;
	readonly onSubmitBatch: () => void;
}

export const SanPinRunCycleTab: React.FC<SanPinRunCycleTabProps> = ({
	selectedAutoclaveId,
	setSelectedAutoclaveId,
	selectedRegime,
	setSelectedRegime,
	packagesCount,
	setPackagesCount,
	itemsSummaryInput,
	setItemsSummaryInput,
	operatorName,
	setOperatorName,
	isBatchSubmitting,
	onSubmitBatch,
}) => {
	const handleRegimeKeyDown = (
		e: React.KeyboardEvent<HTMLElement>,
		regime: "standard_134" | "delicate_121" | "quick_134",
	) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			setSelectedRegime(regime);
		}
	};

	return (
		<DenteCard
			title="Провести цикл автоклава"
			subtitle="Пакетная стерилизация смены с фоновым списанием расходников"
			headerActions={<DenteBadge tone="accent">Класс B</DenteBadge>}
		>
			<div className="flex flex-col gap-4">
				<DenteSelect
					id="cycle-autoclave-select"
					label="Автоклав клиники"
					value={selectedAutoclaveId}
					onChange={setSelectedAutoclaveId}
					options={[
						{ value: "АК-01", label: "АК-01 — Основной автоклав (22 л, Класс B, ЦСО №1)" },
						{ value: "АК-02", label: "АК-02 — Автоклав (17 л, Класс B, ЦСО №2)" },
					]}
				/>

				<div className="space-y-1.5">
					<span className="text-xs font-semibold text-[var(--ink)]">Режим стерилизации</span>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
						{(
							[
								{
									id: "standard_134",
									title: "134°C • Универсальный",
									desc: "2.1 бар • 5 мин • Упакованные инструменты",
								},
								{
									id: "delicate_121",
									title: "121°C • Резина и пластик",
									desc: "1.15 бар • 20 мин • Деликатный",
								},
								{
									id: "quick_134",
									title: "134°C • Экспресс",
									desc: "2.1 бар • 3 мин • Быстрая обработка",
								},
							] as const
						).map((reg) => {
							const active = selectedRegime === reg.id;
							return (
								<DenteCard
									key={reg.id}
									as="div"
									interactive
									padding="sm"
									role="button"
									tabIndex={0}
									aria-pressed={active}
									onClick={() => setSelectedRegime(reg.id)}
									onKeyDown={(e) => handleRegimeKeyDown(e, reg.id)}
									className={`cursor-pointer min-h-[52px] ${
										active ? "border-[var(--primary)] bg-[var(--teal-surface)]" : ""
									}`}
								>
									<div className="flex flex-col gap-1">
										<strong className="text-xs text-[var(--ink)]">{reg.title}</strong>
										<span className="text-[11px] text-[var(--ink-muted)]">{reg.desc}</span>
									</div>
								</DenteCard>
							);
						})}
					</div>
				</div>

				<div className="space-y-1.5">
					<div className="flex items-center justify-between">
						<span className="text-xs font-semibold text-[var(--ink)]">Количество крафт-пакетов</span>
						<strong className="text-xs text-[var(--primary)]">{packagesCount} упаковок</strong>
					</div>
					<div className="grid grid-cols-5 gap-2">
						{PRESET_PACK_COUNTS.map((cnt) => (
							<DenteButton
								key={cnt}
								type="button"
								variant={packagesCount === cnt ? "primary" : "secondary"}
								size="md"
								aria-pressed={packagesCount === cnt}
								onClick={() => setPackagesCount(cnt)}
							>
								{cnt} шт.
							</DenteButton>
						))}
					</div>
				</div>

				<DenteInput
					id="cycle-items-input"
					label="Содержимое партии инструментов"
					type="text"
					value={itemsSummaryInput}
					onChange={(e) => setItemsSummaryInput(e.target.value)}
					placeholder="Лотки смотровые, зеркала, боры, турбинные наконечники"
				/>

				<DenteInput
					id="cycle-operator-input"
					label="Ответственный сотрудник (медсестра ЦСО)"
					type="text"
					value={operatorName}
					onChange={(e) => setOperatorName(e.target.value)}
					rightSlot={
						<UserCheck className="w-4 h-4 text-[var(--ink-muted)] pointer-events-none" strokeWidth={1.75} />
					}
				/>

				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-2">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">Фоновое списание со склада:</span>
					<div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
						<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
							<div className="text-[11px] text-[var(--ink-muted)]">Крафт-пакеты (100×200)</div>
							<strong className="text-[var(--primary)]">-{packagesCount} шт</strong>
						</div>
						<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
							<div className="text-[11px] text-[var(--ink-muted)]">Индикатор 5 класса</div>
							<strong className="text-[var(--primary)]">-1 шт</strong>
						</div>
						<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)] col-span-2 sm:col-span-1">
							<div className="text-[11px] text-[var(--ink-muted)]">Статус списания</div>
							<strong className="text-[var(--ok-fg)]">Автоматически в бэке</strong>
						</div>
					</div>
				</div>

				<div className="pt-2 flex items-center justify-end">
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						loading={isBatchSubmitting}
						onClick={onSubmitBatch}
						data-testid="primary-batch-sterilization-btn"
						leftIcon={<CheckCircle2 strokeWidth={1.75} />}
						title="Запустить автоклавирование смены (2 цикла 134°C + контроль очистки)"
					>
						{isBatchSubmitting
							? "Проведение смены..."
							: "Запустить автоклавирование смены (2 цикла 134°C + контроль очистки)"}
					</DenteButton>
				</div>
			</div>
		</DenteCard>
	);
};
