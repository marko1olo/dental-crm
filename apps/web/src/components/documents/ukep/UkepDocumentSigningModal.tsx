/**
 * UkepDocumentSigningModal.tsx — Каноническая студия подписания медицинских документов УКЭП врача
 * Мандаты: 8b (Sweet Spot <= 350 строк), 8e (Автономия врача), 8am (1 Primary CTA), 8ze/8al (Apple HIG), [CRY-01]..[CRY-03].
 */

import React from "react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import {
	ShieldCheck,
	KeyRound,
	FileText,
	Printer,
	RefreshCw,
	Lock,
	Fingerprint,
} from "lucide-react";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
	ResponsiveModalSurface,
} from "../../ui/index.js";
import { useUkepSigningEngine } from "./useUkepSigningEngine";

export interface UkepDocumentSigningModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onPrintPaper?: ((docId: string) => void) | undefined;
	readonly onRequestStaffPin?: (() => void) | undefined;
	readonly patientId?: string | null | undefined;
	readonly patientFullName?: string | null | undefined;
}

export const UkepDocumentSigningModal: React.FC<UkepDocumentSigningModalProps> = ({
	isOpen,
	onClose,
	onPrintPaper,
	onRequestStaffPin,
	patientId,
	patientFullName,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
	const engine = useUkepSigningEngine({ patientId, patientFullName });

	const {
		documents,
		selectedDoc,
		selectedDocId,
		setSelectedDocId,
		certificates,
		selectedCert,
		selectedThumbprint,
		setSelectedThumbprint,
		pinCode,
		setPinCode,
		hasPlugin,
		isCheckingPlugin,
		isSigning,
		statusMessage,
		errorMessage,
		requiresStaffPin,
		detectCryptoPro,
		signSelectedDocumentUkep,
		signSelectedDocumentPep,
	} = engine;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Электронная подпись УКЭП"
			subtitle="Квалифицированная подпись врача (ГОСТ)"
			size="xl"
			testId="ukep-signing-modal-root"
			footer={
				<div className="flex flex-wrap items-center justify-between gap-3 w-full">
					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={signSelectedDocumentPep}
							leftIcon={<FileText className="w-4 h-4 text-[var(--primary-text)]" />}
						>
							Подписать ПЭП
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => onPrintPaper?.(selectedDocId)}
							leftIcon={<Printer className="w-4 h-4" />}
						>
							Печать на бумагу
						</DenteButton>
					</div>

					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={isSigning}
						onClick={() => {
							if (!isSigning) signSelectedDocumentUkep();
						}}
						leftIcon={<ShieldCheck className="w-4 h-4" />}
						data-testid="btn-ukep-sign-primary"
					>
						{isSigning ? "Идёт подписание..." : "Подписать документ УКЭП врача"}
					</DenteButton>
				</div>
			}
		>
			<div className="flex flex-col gap-5">
				<DenteCard padding="sm" className="bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-3">
					<div className="flex items-center gap-2.5">
						<Fingerprint className={`w-5 h-5 ${hasPlugin ? "text-[var(--primary-text)]" : "text-amber-500"}`} />
						<div>
							<div className="text-xs font-semibold text-[var(--ink)]">
								{isCheckingPlugin
									? "Опрос криптопровайдера КриптоПро..."
									: hasPlugin
									? "Криптопровайдер готов к работе (ГОСТ)"
									: "Криптопровайдер не обнаружен"}
							</div>
							<div className="text-[11px] text-[var(--ink-muted)]">
								{hasPlugin
									? "Доступен браузерный плагин подписи и локальный модуль"
									: "Врач может подписать ПЭП или распечатать бумажный бланк без блокировок"}
							</div>
						</div>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => {
							if (!isCheckingPlugin) void detectCryptoPro();
						}}
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isCheckingPlugin ? "animate-spin" : ""}`} />}
					>
						Обновить статус
					</DenteButton>
				</DenteCard>

				<div className="grid grid-cols-1 md:grid-cols-2 gap-5">
					<div className="flex flex-col gap-2.5">
						<label className="text-xs font-semibold text-[var(--ink-muted)]">
							Документы приёма ({documents.length})
						</label>

						{documents.length > 0 ? (
							<div className="flex flex-col gap-2">
								{documents.map((doc) => {
									const isSelected = doc.id === selectedDocId;
									const isSignedUkep = doc.status === "signed_ukep";
									const isSignedPep = doc.status === "signed_pep";

									return (
										<DenteCard
											key={doc.id}
											as="div"
											interactive
											padding="sm"
											role="button"
											tabIndex={0}
											onClick={() => setSelectedDocId(doc.id)}
											onKeyDown={(e) => {
												if (e.key === "Enter" || e.key === " ") {
													e.preventDefault();
													setSelectedDocId(doc.id);
												}
											}}
											className={isSelected ? "border-[var(--primary)] bg-[var(--teal-surface)]" : ""}
										>
											<div className="flex items-center justify-between gap-2 mb-1">
												<span className="text-xs font-semibold line-clamp-1 text-[var(--ink)]">{doc.title}</span>
												{isSignedUkep ? (
													<DenteBadge tone="accent">УКЭП ГОСТ</DenteBadge>
												) : isSignedPep ? (
													<DenteBadge tone="success">ПЭП врача</DenteBadge>
												) : (
													<DenteBadge tone="warning">Черновик</DenteBadge>
												)}
											</div>

											<div className="text-[11px] text-[var(--ink-muted)] flex items-center justify-between">
												<span>{doc.documentNumber} · {doc.patientFullName}</span>
												<span>{doc.date}</span>
											</div>

											{doc.signerFullName && (
												<div className="text-[10px] text-[var(--primary-text)] mt-1 line-clamp-1 font-mono">
													Подписал: {doc.signerFullName}
												</div>
											)}
										</DenteCard>
									);
								})}
							</div>
						) : (
							<div data-testid="ukep-empty-state">
								<DenteEmptyState
									icon={<FileText className="w-10 h-10" />}
									title="Нет документов для подписания"
									description="Все документы приёма уже подписаны либо ещё не сформированы."
								/>
							</div>
						)}
					</div>

					<DenteCard padding="md" className="flex flex-col gap-3.5 bg-[var(--paper-soft)]">
						<div className="flex items-center justify-between">
							<span className="text-xs font-semibold text-[var(--ink-muted)]">
								Квалифицированный сертификат
							</span>
							<KeyRound className="w-4 h-4 text-[var(--ink-muted)]" />
						</div>

						{certificates.length > 0 ? (
							<div className="flex flex-col gap-1.5">
								<DenteSelect
									id="ukep-cert-select"
									label="Выберите сертификат врача"
									value={selectedThumbprint}
									onChange={setSelectedThumbprint}
									options={certificates.map((cert) => ({
										value: cert.thumbprint,
										label: `${cert.subjectName || cert.name} (${cert.serialNumber || cert.thumbprint.slice(0, 8)})`,
									}))}
								/>
								{selectedCert && (
									<div className="text-[11px] text-[var(--ink-muted)] mt-1 flex flex-col gap-0.5">
										<div><strong>Действителен до:</strong> {selectedCert.validTo ? formatInClinicTz(selectedCert.validTo, clinicTimezone, "DD.MM.YYYY") : "—"}</div>
										<div><strong>Издатель:</strong> {selectedCert.issuerName?.trim() || "—"}</div>
										<div className="font-mono text-[10px]"><strong>Отпечаток:</strong> {selectedCert.thumbprint}</div>
									</div>
								)}
							</div>
						) : (
							<div className="p-3 rounded-lg border border-dashed border-[var(--line)] bg-[var(--paper)] text-xs text-[var(--ink-muted)] leading-relaxed">
								Личные сертификаты в хранилище не обнаружены. Проверьте подключение ключевого носителя или используйте ПЭП и печать на бумагу.
							</div>
						)}

						<DenteInput
							id="ukep-pin-input"
							type="password"
							label="ПИН-код контейнера / носителя"
							hint="Если установлен на ключевом носителе"
							value={pinCode}
							onChange={(e) => setPinCode(e.target.value)}
							placeholder="Введите ПИН-код"
						/>

						{selectedDoc && (
							<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-1">
								<div className="text-[11px] font-semibold text-[var(--ink-muted)] flex items-center justify-between">
									<span>Контрольная сумма документа:</span>
									<Lock className="w-3 h-3 text-[var(--primary-text)]" />
								</div>
								<div className="text-[10px] font-mono break-all text-[var(--ink)]">
									{selectedDoc.hashHex}
								</div>
							</div>
						)}
					</DenteCard>
				</div>

				{statusMessage && (
					<DenteStatusBanner
						tone="info"
						message={statusMessage}
					/>
				)}

				{errorMessage && (
					<div className="flex flex-col gap-2">
						<DenteStatusBanner
							tone="warning"
							message={errorMessage}
						/>
						{requiresStaffPin && onRequestStaffPin && (
							<div className="flex justify-end">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={onRequestStaffPin}
									data-testid="btn-ukep-request-pin"
								>
									Ввести PIN врача
								</DenteButton>
							</div>
						)}
					</div>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};

export default UkepDocumentSigningModal;
