import React, { useState } from "react";
import {
	buildCanonicalLanHttpsOrigin,
	CLINIC_TOPOLOGY_MODE_CATALOG,
	type ClinicTopologyMode,
	type PreLoginTopologyProfile,
} from "@dental/shared";
import {
	ArrowLeft,
	ArrowRight,
	CheckCircle2,
	Cloud,
	Laptop,
	Monitor,
	Server,
} from "lucide-react";
import { LanClientJoinWizard } from "../../../components/network/lanQrModal/LanClientJoinWizard";
import { DenteBadge, DenteButton } from "../../../components/ui";
import {
	readSavedTopologyProfile,
	saveTopologyProfile,
} from "./preLoginTopologyStorage";

export interface PreLoginTopologyStepProps {
	readonly initialMode?: ClinicTopologyMode | undefined;
	readonly onComplete: (profile: PreLoginTopologyProfile) => void;
	readonly onBack?: (() => void) | undefined;
	readonly compact?: boolean | undefined;
}

function renderModeIcon(mode: ClinicTopologyMode): React.ReactNode {
	if (mode === "solo_local") return <Laptop className="w-5 h-5 shrink-0" />;
	if (mode === "lan_server") return <Server className="w-5 h-5 shrink-0" />;
	if (mode === "lan_client") return <Monitor className="w-5 h-5 shrink-0" />;
	return <Cloud className="w-5 h-5 shrink-0" />;
}

export const PreLoginTopologyStep: React.FC<PreLoginTopologyStepProps> = ({
	initialMode,
	onComplete,
	onBack,
	compact = false,
}) => {
	const [selectedMode, setSelectedMode] = useState<ClinicTopologyMode>(() => {
		if (initialMode) return initialMode;
		const saved = readSavedTopologyProfile();
		return saved?.mode ?? "solo_local";
	});
	const [saving, setSaving] = useState(false);

	const handleConfirmSelection = async (overrideOrigin?: string | null) => {
		setSaving(true);
		try {
			const saved = await saveTopologyProfile({
				mode: selectedMode,
				serverOrigin:
					overrideOrigin !== undefined
						? overrideOrigin
						: selectedMode === "lan_server" || selectedMode === "lan_client"
							? buildCanonicalLanHttpsOrigin({ preferLocalMdns: true })
							: selectedMode === "cloud_hybrid"
								? "https://app.dentecrm.ru"
								: null,
			});
			onComplete(saved);
		} finally {
			setSaving(false);
		}
	};

	const isLanClientSelected = selectedMode === "lan_client";

	return (
		<div
			className={`space-y-3 sm:space-y-4 min-w-0 ${compact ? "" : "p-0.5 sm:p-1"}`}
			data-testid="prelogin-topology-step"
		>
			<div className="space-y-1">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="m-0 text-base sm:text-lg font-semibold tracking-tight text-[var(--ink)]">
						Как будет работать этот компьютер?
					</h2>
					<DenteBadge tone="neutral">Шаг 0</DenteBadge>
				</div>
				<p className="m-0 text-xs sm:text-sm text-[var(--ink-muted)] leading-snug sm:leading-relaxed">
					Выберите подходящий вариант — его можно изменить позже в настройках клиники без потери данных.
				</p>
			</div>

			<div
				className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3"
				role="radiogroup"
				aria-label="Режим работы компьютера"
			>
				{CLINIC_TOPOLOGY_MODE_CATALOG.map((item) => {
					const isSelected = selectedMode === item.mode;
					return (
						<div
							key={item.mode}
							role="radio"
							aria-checked={isSelected}
							tabIndex={0}
							data-testid={`topology-mode-card-${item.mode}`}
							onClick={() => setSelectedMode(item.mode)}
							onKeyDown={(e) => {
								if (e.key === "Enter" || e.key === " ") {
									e.preventDefault();
									setSelectedMode(item.mode);
								}
							}}
							className={`min-h-[44px] rounded-xl border p-3 sm:p-4 text-left transition-colors cursor-pointer flex flex-col justify-between gap-2 outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] ${
								isSelected
									? "border-[var(--primary)] bg-[var(--paper)] shadow-xs"
									: "border-[var(--line)] bg-[var(--paper-soft)] hover:bg-[var(--paper)]"
							}`}
						>
							<div className="flex items-start justify-between gap-2.5">
								<div
									className={`w-9 h-9 rounded-lg inline-flex items-center justify-center shrink-0 ${
										isSelected
											? "bg-[var(--primary-soft,rgba(13,148,136,0.12))] text-[var(--primary)]"
											: "bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)]"
									}`}
								>
									{renderModeIcon(item.mode)}
								</div>
								<div className="flex items-center gap-1.5 shrink-0">
									<DenteBadge tone={isSelected ? "accent" : "neutral"}>
										{item.badge}
									</DenteBadge>
									{isSelected ? (
										<CheckCircle2
											className="w-4 h-4 text-[var(--primary)] shrink-0"
											aria-hidden="true"
										/>
									) : null}
								</div>
							</div>

							<div className="space-y-1 min-w-0">
								<div className="text-sm font-semibold text-[var(--ink)] leading-snug">
									{item.title}
								</div>
								<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
									{item.description}
								</p>
							</div>
						</div>
					);
				})}
			</div>

			{isLanClientSelected ? (
				<div
					className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-4 space-y-2.5"
					data-testid="prelogin-topology-lan-join-box"
				>
					<div className="text-xs font-semibold text-[var(--ink)]">
						Подключение кабинета к главному компьютеру клиники
					</div>
					<LanClientJoinWizard
						initialOrigin={buildCanonicalLanHttpsOrigin({ preferLocalMdns: true })}
						onConnected={(connectedOrigin) => {
							void handleConfirmSelection(connectedOrigin);
						}}
					/>
				</div>
			) : null}

			<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
				{onBack ? (
					<DenteButton
						variant="ghost"
						size="md"
						onClick={onBack}
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
						className="max-sm:w-full"
						data-testid="prelogin-topology-back-btn"
					>
						Назад ко входу
					</DenteButton>
				) : (
					<span className="text-xs text-[var(--ink-muted)]">
						Выбор сохраняется для этого рабочего места.
					</span>
				)}

				{!isLanClientSelected ? (
					<DenteButton
						variant="primary"
						size="md"
						loading={saving}
						onClick={() => void handleConfirmSelection()}
						rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
						className="max-sm:w-full sm:ml-auto"
						data-testid="prelogin-topology-continue-btn"
					>
						Продолжить
					</DenteButton>
				) : (
					<DenteButton
						variant="secondary"
						size="md"
						loading={saving}
						onClick={() => void handleConfirmSelection()}
						className="max-sm:w-full sm:ml-auto"
						data-testid="prelogin-topology-skip-join-btn"
					>
						Сохранить режим и перейти ко входу
					</DenteButton>
				)}
			</div>
		</div>
	);
};
