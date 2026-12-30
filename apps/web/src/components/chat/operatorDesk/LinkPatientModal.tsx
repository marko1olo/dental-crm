import React, { useEffect, useState } from "react";
import { Check, RefreshCw, Search, UserPlus } from "lucide-react";
import { formatBotChannelLabel } from "../../../lib/channelLabels";
import { searchCommunicationPatientsApi } from "../../../services/communicationsApi";
import { formatPhoneDisplay } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteSegmented } from "../../ui/DenteSegmented";
import { ResponsiveModalSurface } from "../../ui/ResponsiveModalSurface";
import type { InboxConversation } from "./types";

type LinkPatientMode = "existing" | "create";

interface PatientSearchCandidate {
	readonly id: string;
	readonly fullName: string;
	readonly phone?: string | null | undefined;
}

export interface LinkPatientModalProps {
	isOpen: boolean;
	activeConv: InboxConversation | null;
	newPatientFullName: string;
	newPatientPhone: string;
	isLinkingSubmitting: boolean;
	onClose: () => void;
	onFullNameChange: (name: string) => void;
	onPhoneChange: (phone: string) => void;
	onSubmit: (e: React.FormEvent) => void;
	onLinkExisting?: ((patientId: string) => Promise<boolean> | boolean) | undefined;
	initialMode?: LinkPatientMode | undefined;
}

export function LinkPatientModal({
	isOpen,
	activeConv,
	newPatientFullName,
	newPatientPhone,
	isLinkingSubmitting,
	onClose,
	onFullNameChange,
	onPhoneChange,
	onSubmit,
	onLinkExisting,
	initialMode = "existing",
}: LinkPatientModalProps) {
	const [mode, setMode] = useState<LinkPatientMode>(initialMode);
	const [searchQuery, setSearchQuery] = useState("");
	const [candidates, setCandidates] = useState<readonly PatientSearchCandidate[]>([]);
	const [isSearching, setIsSearching] = useState(false);
	const [searchError, setSearchError] = useState<string | null>(null);
	const [searchReloadToken, setSearchReloadToken] = useState(0);
	const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
	const [selectionHint, setSelectionHint] = useState<string | null>(null);

	const resetDraft = () => {
		setMode(initialMode);
		setSearchQuery("");
		setCandidates([]);
		setSearchError(null);
		setSelectedPatientId(null);
		setSelectionHint(null);
	};

	const handleClose = () => {
		resetDraft();
		onClose();
	};

	useEffect(() => {
		if (!isOpen || mode !== "existing") return;
		const trimmed = searchQuery.trim();
		if (trimmed.length < 2) {
			setCandidates([]);
			setSearchError(null);
			setIsSearching(false);
			return;
		}
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			setIsSearching(true);
			setSearchError(null);
			searchCommunicationPatientsApi(trimmed, { signal: controller.signal })
				.then((list) => {
					if (controller.signal.aborted) return;
					setCandidates(list);
				})
				.catch((err: unknown) => {
					if (controller.signal.aborted) return;
					setSearchError(
						err instanceof Error
							? err.message
							: "Не удалось найти пациентов",
					);
				})
				.finally(() => {
					if (!controller.signal.aborted) {
						setIsSearching(false);
					}
				});
		}, 220);

		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [isOpen, mode, searchQuery, searchReloadToken]);

	if (!isOpen || !activeConv) return null;

	const handleExistingSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!selectedPatientId) {
			setSelectionHint("Выберите карту пациента из списка ниже.");
			return;
		}
		setSelectionHint(null);
		if (onLinkExisting) {
			const linked = await onLinkExisting(selectedPatientId);
			if (linked) {
				resetDraft();
			}
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Привязать диалог к карте"
			subtitle={`${formatBotChannelLabel(activeConv.channel)} · ${activeConv.senderName}`}
			size="sm"
			testId="link-patient-modal"
		>
			<div className="flex flex-col gap-3.5">
				<DenteSegmented<LinkPatientMode>
					size="sm"
					fullWidth
					ariaLabel="Способ привязки диалога"
					value={mode}
					onChange={(nextMode) => {
						setMode(nextMode);
						setSelectionHint(null);
					}}
					options={[
						{ value: "existing", label: "Найти карту", testId: "link-patient-tab-existing" },
						{ value: "create", label: "Новая карта", testId: "link-patient-tab-create" },
					]}
				/>

				{mode === "existing" ? (
					<form onSubmit={(e) => void handleExistingSubmit(e)} className="flex flex-col gap-3">
						<DenteInput
							id="link-patient-search"
							label="Поиск по ФИО или телефону"
							type="text"
							placeholder="Введите фамилию или от 4 цифр телефона"
							value={searchQuery}
							onChange={(e) => {
								setSearchQuery(e.target.value);
								setSelectionHint(null);
							}}
							leftIcon={<Search className="w-4 h-4 shrink-0" />}
						/>

						{searchError && (
							<div
								className="p-2.5 rounded-xl border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2"
								role="alert"
							>
								<span className="min-w-0 break-words">{searchError}</span>
								<DenteButton
									variant="secondary"
									size="sm"
									type="button"
									onClick={() => setSearchReloadToken((prev) => prev + 1)}
									className="shrink-0 max-md:min-h-[44px]"
								>
									Повторить
								</DenteButton>
							</div>
						)}

						<div
							className="max-h-52 overflow-y-auto rounded-xl border border-[var(--line)] divide-y divide-[var(--line)] bg-[var(--paper-soft)]/60"
							data-testid="link-patient-search-results"
						>
							{isSearching ? (
								<div className="p-4 text-center text-xs text-[var(--ink-muted)] flex items-center justify-center gap-2">
									<RefreshCw size={14} className="animate-spin text-[var(--primary-text)]" />
									<span>Ищем карты пациентов…</span>
								</div>
							) : searchQuery.trim().length < 2 ? (
								<div className="p-4 text-center text-xs text-[var(--ink-muted)]">
									Начните вводить фамилию или имя пациента, чтобы избежать дубля карты.
								</div>
							) : candidates.length === 0 ? (
								<div className="p-4 text-center text-xs text-[var(--ink-muted)] space-y-2">
									<p className="m-0">По запросу карты не найдены.</p>
									<DenteButton
										variant="secondary"
										size="sm"
										type="button"
										onClick={() => setMode("create")}
										leftIcon={<UserPlus size={13} />}
										className="max-md:min-h-[44px]"
									>
										Создать новую карту
									</DenteButton>
								</div>
							) : (
								candidates.map((cand) => {
									const isSelected = cand.id === selectedPatientId;
									return (
										<DenteButton
											key={cand.id}
											variant={isSelected ? "secondary" : "ghost"}
											size="md"
											type="button"
											multiline
											onClick={() => {
												setSelectedPatientId(cand.id);
												setSelectionHint(null);
											}}
											className="w-full h-auto min-h-[44px] rounded-none justify-between text-left px-3 py-2"
											data-testid={`link-patient-candidate-${cand.id}`}
										>
											<span className="min-w-0 flex flex-col">
												<span className="text-xs font-semibold text-[var(--ink)] truncate">
													{cand.fullName}
												</span>
												{cand.phone && (
													<span className="text-[11px] font-mono text-[var(--ink-muted)]">
														{formatPhoneDisplay(cand.phone)}
													</span>
												)}
											</span>
											{isSelected && (
												<Check size={15} className="text-[var(--primary-text)] shrink-0" />
											)}
										</DenteButton>
									);
								})
							)}
						</div>

						{selectionHint && (
							<p className="m-0 text-xs text-[var(--warn-fg)]" role="alert">
								{selectionHint}
							</p>
						)}

						<div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--line,#e2e8f0)] mt-1">
							<DenteButton
								variant="secondary"
								size="md"
								type="button"
								onClick={handleClose}
								className="max-md:min-h-[44px]"
							>
								Отмена
							</DenteButton>
							<DenteButton
								variant="primary"
								size="md"
								type="submit"
								loading={isLinkingSubmitting}
								className="max-md:min-h-[44px]"
								data-testid="submit-link-existing-patient-btn"
							>
								Привязать к карте
							</DenteButton>
						</div>
					</form>
				) : (
					<form onSubmit={onSubmit} className="flex flex-col gap-3.5">
						<DenteInput
							id="link-patient-name"
							label="ФИО пациента"
							type="text"
							placeholder="Иванов Иван Иванович"
							value={newPatientFullName}
							onChange={(e) => onFullNameChange(e.target.value)}
							className="font-semibold"
							required
						/>

						<DenteInput
							id="link-patient-phone"
							label="Номер телефона"
							type="tel"
							placeholder="Номер с кодом страны"
							value={newPatientPhone}
							onChange={(e) => onPhoneChange(e.target.value)}
							className="font-mono"
						/>

						<p className="m-0 text-xs text-[var(--muted,#64748b)] leading-relaxed">
							Карта появится в базе клиники, а все входящие сообщения этого чата привяжутся к ней.
						</p>

						<div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--line,#e2e8f0)] mt-1">
							<DenteButton
								variant="secondary"
								size="md"
								type="button"
								onClick={handleClose}
								className="max-md:min-h-[44px]"
							>
								Отмена
							</DenteButton>
							<DenteButton
								variant="primary"
								size="md"
								type="submit"
								loading={isLinkingSubmitting}
								className="max-md:min-h-[44px]"
								data-testid="submit-link-patient-btn"
							>
								Создать и привязать
							</DenteButton>
						</div>
					</form>
				)}
			</div>
		</ResponsiveModalSurface>
	);
}
