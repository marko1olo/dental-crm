import React, { useState } from "react";
import { GraduationCap, Trash2 } from "lucide-react";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../../components/GlobalToast";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { DenteBadge, DenteButton } from "../../../components/ui";
import {
	useOnboardingMyProgressQuery,
	useTrainingSandboxMutations,
} from "./useOnboardingV2Queries";

export interface TrainingSandboxBannerProps {
	readonly sandboxPatientIdOverride?: string | null | undefined;
	readonly onPurged?: (() => void) | undefined;
}

export const TrainingSandboxBanner: React.FC<TrainingSandboxBannerProps> = ({
	sandboxPatientIdOverride,
	onPurged,
}) => {
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const setCurrentView = useAppStore((s) => s.setCurrentView);
	const setSelectedPatientId = usePatientStore((s) => s.setSelectedPatientId);

	const isDemo = isDemoShowcaseMode();
	const progressQuery = useOnboardingMyProgressQuery(
		!isDemo && sandboxPatientIdOverride === undefined,
	);
	const { purgeMutation } = useTrainingSandboxMutations();

	const sandboxPatientId =
		sandboxPatientIdOverride !== undefined
			? sandboxPatientIdOverride
			: progressQuery.data?.trainingSandboxPatientId ?? null;

	if (!sandboxPatientId) {
		return null;
	}

	const handleOpenSandboxPatient = () => {
		setSelectedPatientId(sandboxPatientId);
		setCurrentView("visit");
		navigateClinicHash({ view: "visit", patientId: sandboxPatientId, preserveParams: true });
	};

	const handleConfirmPurge = async () => {
		setErrorMsg(null);
		try {
			await purgeMutation.mutateAsync();
			setConfirmDelete(false);
			showToast("Учебная карточка и пробные записи удалены", "success");
			onPurged?.();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось удалить учебную карточку.";
			setErrorMsg(msg);
			showToast(msg, "error");
		}
	};

	return (
		<div
			role="status"
			data-testid="training-sandbox-banner"
			className="mx-3 mt-2 mb-1 rounded-xl border border-[var(--info-fg)]/25 bg-[var(--info-bg)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink)]"
		>
			<div className="flex items-center gap-2 min-w-0 flex-1">
				<GraduationCap className="w-4 h-4 text-[var(--info-fg)] shrink-0" />
				<DenteBadge tone="info">Учебный режим</DenteBadge>
				<span className="truncate text-[var(--ink-2)]">
					Пробный пациент изолирован — изменения не попадут в кассу и отчёты.
				</span>
				{errorMsg ? (
					<span className="text-[var(--bad-fg)] font-medium">{errorMsg}</span>
				) : null}
			</div>

			<div className="flex items-center gap-2 shrink-0">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleOpenSandboxPatient}
					data-testid="training-sandbox-open-patient-btn"
				>
					Открыть карточку
				</DenteButton>

				{confirmDelete ? (
					<>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setConfirmDelete(false)}
							disabled={purgeMutation.isPending}
						>
							Отмена
						</DenteButton>
						<DenteButton
							variant="destructive"
							size="sm"
							loading={purgeMutation.isPending}
							onClick={() => void handleConfirmPurge()}
							data-testid="training-sandbox-confirm-purge-btn"
						>
							Подтвердить удаление
						</DenteButton>
					</>
				) : (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setConfirmDelete(true)}
						leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
						data-testid="training-sandbox-purge-btn"
					>
						Удалить учебную карточку
					</DenteButton>
				)}
			</div>
		</div>
	);
};
