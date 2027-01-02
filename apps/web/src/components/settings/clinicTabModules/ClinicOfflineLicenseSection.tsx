/**
 * @file ClinicOfflineLicenseSection.tsx
 * @description Collapsible offline license certificate activation block (Cat-A POST /api/licensing/offline-certificate).
 * Zero-Leak Draft on collapse/success (8zq), unlocked Primary CTA (8e), strict Zod verification,
 * zero engineering jargon in visible Russian UI (8zg).
 */

import {
	DENTE_LICENSE_TOKEN_V1_PREFIX,
	DENTE_LICENSE_TOKEN_V2_PREFIX,
	signedOfflineLicenseCertificateSchema,
	type SignedOfflineLicenseCertificate,
} from "@dental/shared";
import { ChevronDown, ChevronUp, FileCheck2, KeyRound } from "lucide-react";
import React, { useCallback, useState } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	activateOfflineLicenseCertificateApi,
	SettingsApiError,
	type ClinicLicenseStatusDto,
} from "../../../services/settingsApi";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteFileDropzone, DenteTextarea } from "../../ui/index.js";

const MAX_CERT_FILE_BYTES = 64 * 1024;
const MAX_OFFLINE_LICENSE_TOKEN_LENGTH = 16_384;
const BASE64URL_PART_RE = /^[A-Za-z0-9_-]+$/;

export type OfflineLicensePayloadInput = SignedOfflineLicenseCertificate | string;

export interface ParsedOfflineLicenseCertificateResult {
	readonly ok: true;
	readonly certificate: OfflineLicensePayloadInput;
}

export interface ParsedOfflineLicenseCertificateError {
	readonly ok: false;
	readonly errorMessage: string;
}

function parseOfflineLicenseTokenString(
	rawToken: string,
): ParsedOfflineLicenseCertificateResult | ParsedOfflineLicenseCertificateError | null {
	const trimmed = rawToken.trim();
	if (!trimmed) {
		return null;
	}
	if (trimmed.startsWith(`${DENTE_LICENSE_TOKEN_V1_PREFIX}.`)) {
		return {
			ok: false,
			errorMessage:
				"Этот сертификат устарел. Запросите новый сертификат лицензии у поставщика.",
		};
	}
	if (!trimmed.startsWith(`${DENTE_LICENSE_TOKEN_V2_PREFIX}.`)) {
		return null;
	}
	if (trimmed.length > MAX_OFFLINE_LICENSE_TOKEN_LENGTH) {
		return {
			ok: false,
			errorMessage:
				"Размер сертификата превышает допустимый лимит. Проверьте, что вставлен только один сертификат.",
		};
	}
	const parts = trimmed.split(".");
	if (
		parts.length !== 3 ||
		!parts[1] ||
		!parts[2] ||
		!BASE64URL_PART_RE.test(parts[1]) ||
		!BASE64URL_PART_RE.test(parts[2])
	) {
		return {
			ok: false,
			errorMessage:
				"Файл сертификата повреждён. Проверьте, что содержимое скопировано целиком.",
		};
	}
	return { ok: true, certificate: trimmed };
}

export function parseAndValidateOfflineLicenseText(
	rawText: string,
): ParsedOfflineLicenseCertificateResult | ParsedOfflineLicenseCertificateError {
	const trimmed = rawText.trim();
	if (!trimmed) {
		return {
			ok: false,
			errorMessage: "Выберите файл сертификата лицензии или вставьте его содержимое.",
		};
	}
	if (trimmed.length > MAX_CERT_FILE_BYTES) {
		return {
			ok: false,
			errorMessage:
				"Размер сертификата превышает 64 КБ. Проверьте, что содержимое скопировано целиком.",
		};
	}

	const directToken = parseOfflineLicenseTokenString(trimmed);
	if (directToken) {
		return directToken;
	}

	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(trimmed);
	} catch (err: unknown) {
		clientLogger.warn(
			"[ClinicOfflineLicenseSection] Не удалось разобрать файл сертификата лицензии",
			err,
			{ module: "Settings" },
		);
		return {
			ok: false,
			errorMessage:
				"Файл сертификата повреждён. Проверьте, что содержимое скопировано целиком.",
		};
	}

	const candidate =
		isPlainRecord(parsedJson) && "certificate" in parsedJson
			? parsedJson.certificate
			: parsedJson;

	if (typeof candidate === "string") {
		const wrappedToken = parseOfflineLicenseTokenString(candidate);
		if (wrappedToken) {
			return wrappedToken;
		}
		return {
			ok: false,
			errorMessage:
				"Сертификат не соответствует ожидаемому формату. Проверьте файл и повторите попытку.",
		};
	}

	const validation = signedOfflineLicenseCertificateSchema.safeParse(candidate);
	if (!validation.success) {
		clientLogger.warn(
			"[ClinicOfflineLicenseSection] Сертификат не прошёл проверку структуры",
			{ issuesCount: validation.error.issues.length },
			{ module: "Settings" },
		);
		return {
			ok: false,
			errorMessage:
				"Сертификат не соответствует ожидаемому формату. Проверьте файл и повторите попытку.",
		};
	}

	return { ok: true, certificate: validation.data };
}

export function humanizeLicenseActivationError(err: unknown): string {
	const fallback =
		"Не удалось активировать сертификат лицензии. Проверьте файл и повторите попытку.";
	if (!(err instanceof Error)) return fallback;
	const rawCode =
		err instanceof SettingsApiError && err.code ? err.code.toLowerCase() : "";
	const raw = err.message.trim();
	if (!raw && !rawCode) return fallback;

	const lower = raw.toLowerCase();
	if (
		rawCode === "unsupportedlicenseversion" ||
		lower.includes("unsupportedlicenseversion") ||
		lower.includes("dente1") ||
		lower.includes("устаревший формат")
	) {
		return "Этот сертификат устарел. Запросите новый сертификат лицензии у поставщика.";
	}
	if (
		rawCode === "unknownsigningkey" ||
		lower.includes("unknownsigningkey") ||
		lower.includes("keyid") ||
		lower.includes("публичный ключ")
	) {
		return "Для этого сертификата не найден доверенный ключ на сервере. Проверьте настройки сервера или обратитесь в поддержку.";
	}
	if (
		rawCode === "invalidlicensesignature" ||
		lower.includes("invalidlicensesignature") ||
		lower.includes("ed25519") ||
		lower.includes("криптографическ") ||
		lower.includes("длина подписи") ||
		lower.includes("подпись")
	) {
		return "Подпись сертификата не прошла проверку. Убедитесь, что файл не изменён, и повторите попытку.";
	}
	if (
		rawCode === "licensetenantmismatch" ||
		lower.includes("licensetenantmismatch") ||
		lower.includes("другой клиники")
	) {
		return "Сертификат лицензии выдан для другой клиники.";
	}
	if (
		rawCode === "invalidlicenseformat" ||
		lower.includes("invalidlicenseformat") ||
		lower.includes("неподдерживаемый формат") ||
		lower.includes("повреждена структура") ||
		lower.includes("не удалось прочитать полезную нагрузку")
	) {
		return "Сертификат не соответствует ожидаемому формату. Проверьте файл и повторите попытку.";
	}
	const sanitized = raw
		.replace(/\b(?:Ed25519|UUID|JSON|API|keyId|DENTE1|DENTE2)\b/gi, "")
		.replace(/\s{2,}/g, " ")
		.trim();
	return sanitized || fallback;
}

export interface ClinicOfflineLicenseSectionProps {
	readonly onActivated: (license: ClinicLicenseStatusDto) => void;
	readonly defaultOpen?: boolean | undefined;
}

export const ClinicOfflineLicenseSection: React.FC<ClinicOfflineLicenseSectionProps> = ({
	onActivated,
	defaultOpen = false,
}) => {
	const [isOpen, setIsOpen] = useState(defaultOpen);
	const [certFiles, setCertFiles] = useState<File[]>([]);
	const [certText, setCertText] = useState("");
	const [certError, setCertError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const resetDraft = useCallback(() => {
		setCertFiles([]);
		setCertText("");
		setCertError(null);
	}, []);

	const handleToggle = useCallback(() => {
		setIsOpen((prev) => {
			if (prev) {
				resetDraft();
				return false;
			}
			return true;
		});
	}, [resetDraft]);

	const handleCollapse = useCallback(() => {
		resetDraft();
		setIsOpen(false);
	}, [resetDraft]);

	const handleSelectFiles = useCallback(async (files: File[]) => {
		const file = files[0];
		if (!file) return;
		setCertError(null);
		if (file.size < 16 || file.size > MAX_CERT_FILE_BYTES) {
			setCertError("Файл сертификата должен быть размером до 64 КБ.");
			return;
		}
		try {
			const text = await file.text();
			setCertFiles([file]);
			setCertText(text);
		} catch (err: unknown) {
			clientLogger.warn(
				"[ClinicOfflineLicenseSection] Ошибка чтения файла сертификата лицензии",
				err,
				{ module: "Settings" },
			);
			setCertError("Не удалось прочитать выбранный файл. Выберите его повторно.");
		}
	}, []);

	const handleActivate = useCallback(async () => {
		if (isSubmitting) return;
		setCertError(null);

		const parsed = parseAndValidateOfflineLicenseText(certText);
		if (!parsed.ok) {
			setCertError(parsed.errorMessage);
			return;
		}

		setIsSubmitting(true);
		try {
			const updated = await activateOfflineLicenseCertificateApi(parsed.certificate);
			onActivated(updated);
			resetDraft();
			setIsOpen(false);
			showToast("Офлайн-сертификат лицензии активирован", "success");
		} catch (err: unknown) {
			clientLogger.warn(
				"[ClinicOfflineLicenseSection] Ошибка активации офлайн-сертификата",
				err,
				{ module: "Settings" },
			);
			const message = humanizeLicenseActivationError(err);
			setCertError(message);
			showToast(message, "error");
		} finally {
			setIsSubmitting(false);
		}
	}, [certText, isSubmitting, onActivated, resetDraft]);

	return (
		<div
			className="pt-3 border-t border-[var(--line)] space-y-3"
			data-testid="clinic-license-offline-section"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					className="max-w-full text-left"
					leftIcon={<FileCheck2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					rightIcon={
						isOpen ? (
							<ChevronUp className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						) : (
							<ChevronDown className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						)
					}
					onClick={handleToggle}
					aria-expanded={isOpen}
					data-testid="clinic-license-cert-toggle-btn"
				>
					Активировать офлайн-сертификат
				</DenteButton>
			</div>

			{isOpen ? (
				<div
					className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3"
					data-testid="clinic-license-cert-form"
				>
					<DenteFileDropzone
						compact
						multiple={false}
						accept=".json,.txt,.lic,.dente,application/json,text/plain"
						maxBytes={MAX_CERT_FILE_BYTES}
						files={certFiles}
						onFilesSelected={(files) => void handleSelectFiles(files)}
						onRemoveFile={() => {
							setCertFiles([]);
							setCertText("");
							setCertError(null);
						}}
						onReject={(reason) => setCertError(reason)}
						label="Файл сертификата лицензии"
						title="Перетащите файл сертификата или выберите на компьютере"
						hint="Файл сертификата или код лицензии до 64 КБ"
						selectLabel="Выбрать файл"
						showImagePreviews={false}
						testId="clinic-license-cert-dropzone"
					/>

					<DenteTextarea
						label="Содержимое сертификата"
						rows={4}
						value={certText}
						onChange={(e) => {
							setCertText(e.target.value);
							if (certError) setCertError(null);
						}}
						placeholder="Вставьте код лицензии или содержимое файла сертификата"
						data-testid="clinic-license-cert-textarea"
					/>

					{certError ? (
						<div
							className="text-xs text-[var(--bad-fg)] px-3 py-2 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-fg)]/20 flex flex-wrap items-center justify-between gap-2"
							role="alert"
							data-testid="clinic-license-cert-error"
						>
							<span className="flex-1 min-w-0">{certError}</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => void handleActivate()}
								data-testid="clinic-license-cert-retry-btn"
							>
								Повторить
							</DenteButton>
						</div>
					) : null}

					<div className="flex flex-wrap items-center justify-end gap-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleCollapse}
							data-testid="clinic-license-cert-cancel-btn"
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							clinicalAutonomy
							loading={isSubmitting}
							leftIcon={<KeyRound className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
							onClick={() => void handleActivate()}
							data-testid="clinic-license-cert-submit-btn"
						>
							Активировать сертификат
						</DenteButton>
					</div>
				</div>
			) : null}
		</div>
	);
};

export default ClinicOfflineLicenseSection;
