import React, { useMemo, useState } from "react";
import {
	CheckCircle2,
	AlertTriangle,
	Monitor,
	Shield,
	Wifi,
	Wrench,
	RefreshCw,
	Cpu,
} from "lucide-react";
import type { SelfHealAction, TriggerSelfHealResponse } from "@dental/shared";
import type {
	HardwareNodeRole,
	WorkstationPassportState,
} from "../../../hooks/useHardwareSettings";
import type { LowSpecOverrideMode } from "../../../native/desktop/types";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSelect,
	DenteStatusBanner,
} from "../../ui/index.js";

export interface WorkstationPassportAndSelfHealCardProps {
	readonly workstation: WorkstationPassportState;
	readonly isSelfHealing: boolean;
	readonly selfHealResult: TriggerSelfHealResponse | null;
	readonly selfHealError: string | null;
	readonly onChangeNodeRole: (role: HardwareNodeRole) => void;
	readonly onChangeLowSpecMode: (mode: LowSpecOverrideMode) => void;
	readonly onRunSelfHeal: (actions: readonly SelfHealAction[]) => void;
}

const NODE_ROLE_OPTIONS = [
	{
		value: "server_host",
		label: "Главный ПК клиники",
		description: "Хранит базу данных, принимает снимки и раздаёт сеть кабинетам",
	},
	{
		value: "client_workstation",
		label: "Кабинет или ресепшен",
		description: "Подключается к главному компьютеру клиники по локальной сети",
	},
	{
		value: "kiosk",
		label: "Стойка регистрации",
		description: "Упрощённый режим для самостоятельной отметки визита",
	},
	{
		value: "lounge_display",
		label: "Экран зоны ожидания",
		description: "Табло очереди пациентов в холле клиники",
	},
] as const;

const LOW_SPEC_OPTIONS = [
	{
		value: "auto",
		label: "Авто (по параметрам ПК)",
	},
	{
		value: "force_low_spec",
		label: "Экономия памяти (4 ГБ ОЗУ)",
	},
	{
		value: "force_full",
		label: "Максимальная плавность графики",
	},
] as const;

const SELF_HEAL_ACTION_ITEMS: readonly {
	readonly action: SelfHealAction;
	readonly label: string;
}[] = [
	{ action: "rebind_usb_com", label: "USB и COM-порты" },
	{ action: "restart_print_spooler", label: "Очередь печати" },
	{ action: "rotate_kkt_shift", label: "Кассовая смена" },
	{ action: "repair_lan_firewall", label: "Сетевой экран" },
	{ action: "restart_dicom_scp", label: "Приёмник снимков" },
] as const;

const ALL_SELF_HEAL_ACTIONS: readonly SelfHealAction[] = SELF_HEAL_ACTION_ITEMS.map(
	(item) => item.action,
);

const PLATFORM_LABELS: Readonly<Record<WorkstationPassportState["platform"], string>> = {
	electron_win: "Настольное приложение (Windows)",
	electron_mac: "Настольное приложение (macOS)",
	electron_linux: "Настольное приложение (Linux)",
	web_desktop: "Браузер на компьютере",
	android_apk: "Планшет или смартфон (Android)",
	ios_web: "Планшет или смартфон (iOS)",
};

function formatLastHealTime(iso: string | null | undefined): string {
	if (!iso) return "Ещё не выполнялось";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "Ещё не выполнялось";
	return parsed.toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export const WorkstationPassportAndSelfHealCard: React.FC<
	WorkstationPassportAndSelfHealCardProps
> = ({
	workstation,
	isSelfHealing,
	selfHealResult,
	selfHealError,
	onChangeNodeRole,
	onChangeLowSpecMode,
	onRunSelfHeal,
}) => {
	const [isNodesExpanded, setIsNodesExpanded] = useState(
		() => typeof window === "undefined" || window.innerWidth > 768,
	);
	const firewallLabel = useMemo(() => {
		if (workstation.firewallStatus?.isOpen === true) {
			return "Открыт для сети клиники";
		}
		if (workstation.firewallStatus?.isOpen === false) {
			return "Требуется проверка доступа";
		}
		if (workstation.firewallStatus?.message) {
			return workstation.firewallStatus.message;
		}
		return workstation.nodeRole === "server_host"
			? "Ожидает проверки сети"
			: "Работает через главный ПК";
	}, [workstation.firewallStatus, workstation.nodeRole]);

	const lanPort = workstation.lanHttpsPort ?? 4443;
	const lanStatusLabel =
		workstation.nodeRole === "server_host" || workstation.lanIp
			? `Защищённая сеть клиники (порт ${lanPort})`
			: "Локальное подключение";

	const secondDisplayLabel = workstation.secondMonitorDisplayId
		? `Подключён (${workstation.secondMonitorDisplayId})`
		: "Не назначен";

	return (
		<DenteCard
			title="Паспорт рабочего места"
			subtitle="Сеть, экран пациента и самовосстановление"
			data-testid="workstation-passport-self-heal-card"
		>
			<div className="space-y-3">
				<div className="flex justify-end">
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={isSelfHealing}
						onClick={() => onRunSelfHeal(ALL_SELF_HEAL_ACTIONS)}
						leftIcon={
							<Wrench
								className={`w-4 h-4 shrink-0 ${isSelfHealing ? "animate-spin" : ""}`}
								aria-hidden="true"
							/>
						}
						className="w-full sm:w-auto max-md:min-h-[44px] shrink-0"
						data-testid="btn-hardware-self-heal-all"
					>
						<span>
							{isSelfHealing ? "Восстановление..." : "Восстановить связь"}
						</span>
					</DenteButton>
				</div>
				<div className="grid grid-cols-2 md:grid-cols-3 gap-2 md:gap-3">
					<div className="col-span-2 md:col-span-1 p-2.5 md:p-3 rounded-xl bg-[var(--paper-soft)] space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
							<Cpu className="w-3.5 h-3.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
							<span>Текущий компьютер</span>
						</span>
						<div className="text-sm font-semibold text-[var(--ink)] truncate">
							{workstation.displayName}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{PLATFORM_LABELS[workstation.platform]}
						</div>
					</div>

					<div className="p-2.5 md:p-3 rounded-xl bg-[var(--paper-soft)] space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
							<Wifi className="w-3.5 h-3.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
							<span>Сеть и доступ</span>
						</span>
						<div className="text-xs font-semibold text-[var(--ink)]">
							{lanStatusLabel}
						</div>
						<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
							<Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>{firewallLabel}</span>
						</div>
					</div>

					<div className="p-2.5 md:p-3 rounded-xl bg-[var(--paper-soft)] space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
							<Monitor className="w-3.5 h-3.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
							<span>Второй экран</span>
						</span>
						<div className="flex items-center gap-2">
							<DenteBadge
								tone={workstation.secondMonitorDisplayId ? "success" : "neutral"}
							>
								{secondDisplayLabel}
							</DenteBadge>
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							Проверка: {formatLastHealTime(workstation.lastSelfHealAt)}
						</div>
					</div>
				</div>

				<div className="space-y-2 pt-2 border-t border-[var(--line)]">
					<div className="flex items-center justify-between gap-2">
						<div className="text-xs font-medium text-[var(--ink-muted)]">
							Роль, графика и узлы станции
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsNodesExpanded((prev) => !prev)}
							className="max-md:min-h-[44px]"
							data-testid="btn-toggle-node-self-heal"
						>
							<span>{isNodesExpanded ? "Свернуть" : "Настроить узлы"}</span>
						</DenteButton>
					</div>
					{isNodesExpanded && (
						<div className="space-y-3 pt-1">
							<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
								<DenteSelect
									label="Роль этого компьютера"
									value={workstation.nodeRole}
									onChange={(val) => {
										if (
											val === "server_host" ||
											val === "client_workstation" ||
											val === "kiosk" ||
											val === "lounge_display"
										) {
											onChangeNodeRole(val);
										}
									}}
									options={NODE_ROLE_OPTIONS}
									testId="workstation-node-role-select"
								/>

								<DenteSelect
									label="Режим производительности интерфейса"
									value={workstation.lowSpecOverride}
									onChange={(val) => {
										if (val === "auto" || val === "force_low_spec" || val === "force_full") {
											onChangeLowSpecMode(val);
										}
									}}
									options={LOW_SPEC_OPTIONS}
									testId="workstation-low-spec-select"
								/>
							</div>

							<div className="flex flex-wrap gap-2">
								{SELF_HEAL_ACTION_ITEMS.map((item) => (
									<DenteButton
										key={item.action}
										type="button"
										variant="secondary"
										size="sm"
										loading={isSelfHealing}
										onClick={() => onRunSelfHeal([item.action])}
										leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										className="max-md:min-h-[44px]"
										data-testid={`btn-self-heal-${item.action}`}
									>
										<span>{item.label}</span>
									</DenteButton>
								))}
							</div>
						</div>
					)}
				</div>

				{selfHealError ? (
					<DenteStatusBanner
						tone="warning"
						message="Не удалось завершить самовосстановление"
						detail={selfHealError}
						actionLabel="Повторить"
						onAction={() => onRunSelfHeal(ALL_SELF_HEAL_ACTIONS)}
					/>
				) : null}

				{selfHealResult && selfHealResult.outcomes.length > 0 ? (
					<div
						className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-2"
						data-testid="self-heal-outcomes-panel"
					>
						<div className="flex items-center justify-between text-xs font-semibold text-[var(--ink)]">
							<span>Итог проверки и восстановления</span>
							<span className="text-[var(--ink-muted)] font-normal">
								{formatLastHealTime(selfHealResult.executedAt)}
							</span>
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							{selfHealResult.outcomes.map((outcome) => {
								const isOk =
									outcome.status === "healthy" || outcome.status === "repaired";
								const itemMeta = SELF_HEAL_ACTION_ITEMS.find(
									(x) => x.action === outcome.action,
								);
								const statusLabel =
									outcome.status === "repaired"
										? "Восстановлено"
										: outcome.status === "healthy"
											? "В норме"
											: outcome.status === "manual_required"
												? "Нужно действие"
												: "Сбой";
								return (
									<div
										key={outcome.action}
										className="p-2.5 rounded-lg bg-[var(--paper)] flex items-start gap-2 text-xs"
									>
										{isOk ? (
											<CheckCircle2
												className="w-4 h-4 shrink-0 text-[var(--primary)] mt-0.5"
												aria-hidden="true"
											/>
										) : (
											<AlertTriangle
												className="w-4 h-4 shrink-0 text-[var(--warn-fg)] mt-0.5"
												aria-hidden="true"
											/>
										)}
										<div className="min-w-0 flex-1">
											<div className="flex items-center justify-between gap-2">
												<span className="font-semibold text-[var(--ink)]">
													{itemMeta?.label ?? outcome.action}
												</span>
												<DenteBadge
													tone={
														outcome.status === "repaired" ||
														outcome.status === "healthy"
															? "success"
															: outcome.status === "manual_required"
																? "warning"
																: "danger"
													}
												>
													{statusLabel}
												</DenteBadge>
											</div>
											<div className="text-[var(--ink-muted)] mt-0.5 leading-snug">
												{outcome.message}
											</div>
										</div>
									</div>
								);
							})}
						</div>
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
