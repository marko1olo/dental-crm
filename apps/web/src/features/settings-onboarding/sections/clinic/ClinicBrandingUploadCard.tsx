import React, { useEffect, useState } from "react";
import { ImagePlus, Stamp, Trash2 } from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteFileDropzone,
	DenteInput,
} from "../../../../components/ui/index.js";
import { hasAuthenticatedSession } from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	fetchClinicBrandingSettingsApi,
	fetchResolvedSettingsMapApi,
	readSettingsErrorMessage,
	saveClinicBrandingSettingsApi,
	saveSettingsBatchItemsApi,
} from "../../../../services/settingsApi";

export interface ClinicBrandingUploadCardProps {
	readonly clinicProfileDraft?: Record<string, unknown> | undefined;
	readonly updateClinicProfileDraft?:
		| ((field: string, value: unknown) => void)
		| undefined;
}

export const MAX_DATA_URL_LENGTH = 1950;
export const BRANDING_API_MAX_URL_LENGTH = 2000;
const ALLOWED_RASTER_MIME_TYPES = new Set([
	"image/png",
	"image/jpeg",
	"image/jpg",
	"image/webp",
]);

export function validateBrandingImageFile(file: {
	readonly name: string;
	readonly type: string;
}): string | null {
	const mime = file.type.trim().toLowerCase();
	const lowerName = file.name.trim().toLowerCase();
	if (mime === "image/svg+xml" || lowerName.endsWith(".svg")) {
		return "Формат SVG не поддерживается. Сохраните изображение в PNG, WebP или JPEG и загрузите снова.";
	}
	if (mime && !ALLOWED_RASTER_MIME_TYPES.has(mime)) {
		return "Поддерживаются только изображения PNG, WebP и JPEG.";
	}
	return null;
}

export function validateBrandingAssetUrl(label: string, rawValue: string): string | null {
	const trimmed = rawValue.trim();
	if (!trimmed) return null;
	if (/^data:image\/svg\+xml/i.test(trimmed)) {
		return `${label}: формат SVG не поддерживается. Загрузите PNG, WebP или JPEG или укажите HTTPS-ссылку на растровое изображение.`;
	}
	if (/^(blob:|javascript:|vbscript:)/i.test(trimmed)) {
		return `${label}: укажите постоянную HTTPS-ссылку или загрузите файл изображения.`;
	}
	if (trimmed.length > BRANDING_API_MAX_URL_LENGTH) {
		return `${label}: длина ссылки или встроенного изображения (${trimmed.length}) превышает предел ${BRANDING_API_MAX_URL_LENGTH} символов. Загрузите файл меньшего размера или укажите HTTPS-ссылку.`;
	}
	const isAllowedUrl =
		trimmed.startsWith("/") ||
		trimmed.startsWith("https://") ||
		trimmed.startsWith("http://") ||
		/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed);
	if (!isAllowedUrl) {
		return `${label}: допустимы только HTTPS-ссылка, относительный путь или изображение PNG, WebP, JPEG.`;
	}
	return null;
}

function readFileAsImageElement(file: File): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(new Error("Не удалось прочитать файл изображения"));
		reader.onload = () => {
			const src = typeof reader.result === "string" ? reader.result : "";
			if (!src) {
				reject(new Error("Пустое содержимое изображения"));
				return;
			}
			const img = new Image();
			img.onerror = () => reject(new Error("Файл не является корректным изображением"));
			img.onload = () => resolve(img);
			img.src = src;
		};
		reader.readAsDataURL(file);
	});
}

async function compressImageToSafeDataUrl(file: File): Promise<string> {
	const img = await readFileAsImageElement(file);
	const dimensions = [140, 108, 84, 64, 48];
	const qualities = [0.82, 0.65, 0.48];
	const mimeTypes: Array<"image/webp" | "image/jpeg" | "image/png"> = [
		"image/webp",
		"image/jpeg",
		"image/png",
	];

	const srcW = Math.max(1, img.naturalWidth || img.width || 128);
	const srcH = Math.max(1, img.naturalHeight || img.height || 128);

	for (const maxSide of dimensions) {
		const ratio = Math.min(1, maxSide / Math.max(srcW, srcH));
		const width = Math.max(1, Math.round(srcW * ratio));
		const height = Math.max(1, Math.round(srcH * ratio));
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d");
		if (!ctx) continue;
		ctx.clearRect(0, 0, width, height);
		ctx.drawImage(img, 0, 0, width, height);

		for (const mime of mimeTypes) {
			for (const q of qualities) {
				const candidate =
					mime === "image/png"
						? canvas.toDataURL(mime)
						: canvas.toDataURL(mime, q);
				if (
					candidate.length <= MAX_DATA_URL_LENGTH &&
					/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(candidate)
				) {
					return candidate;
				}
			}
		}
	}

	throw new Error(
		"Изображение слишком детализировано для компактного оттиска. Укажите ссылку HTTPS или загрузите файл меньшего размера.",
	);
}

interface MediaAssetSlotProps {
	readonly label: string;
	readonly hint: string;
	readonly value: string;
	readonly onChange: (next: string) => void;
	readonly inputTestId: string;
	readonly uploadTestId: string;
}

const MediaAssetSlot: React.FC<MediaAssetSlotProps> = ({
	label,
	hint,
	value,
	onChange,
	inputTestId,
	uploadTestId,
}) => {
	const [isProcessing, setIsProcessing] = useState(false);

	const handleFilePick = async (file: File | undefined) => {
		if (!file) return;
		const fileError = validateBrandingImageFile(file);
		if (fileError) {
			showToast(fileError, "error");
			return;
		}
		setIsProcessing(true);
		try {
			const dataUrl = await compressImageToSafeDataUrl(file);
			onChange(dataUrl);
			showToast(`${label}: изображение подготовлено к сохранению`, "info");
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : "Не удалось обработать изображение";
			showToast(msg, "error");
		} finally {
			setIsProcessing(false);
		}
	};

	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)]/70 space-y-3">
			<div className="flex items-start justify-between gap-2">
				<div className="min-w-0">
					<div className="text-xs font-semibold text-[var(--ink)]">{label}</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">{hint}</div>
				</div>
				{value ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onChange("")}
						leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
					>
						Очистить
					</DenteButton>
				) : null}
			</div>

			<div className="flex flex-col sm:flex-row sm:items-center gap-3">
				<div className="w-16 h-16 rounded-xl bg-[var(--paper)] flex items-center justify-center overflow-hidden shrink-0">
					{value ? (
						<img
							src={value}
							alt={label}
							className="max-w-full max-h-full object-contain"
						/>
					) : (
						<ImagePlus className="w-5 h-5 text-[var(--ink-muted)]" />
					)}
				</div>
				<div className="flex-1 min-w-0 space-y-2">
					<DenteFileDropzone
						compact
						accept="image/png,image/jpeg,image/webp"
						title={isProcessing ? "Обрабатываем изображение" : "Загрузить PNG, WebP или JPEG"}
						selectLabel={isProcessing ? "Обработка" : "Выбрать файл"}
						disabled={isProcessing}
						testId={uploadTestId}
						onFilesSelected={(selected) => {
							void handleFilePick(selected[0]);
						}}
					/>
					<DenteInput
						value={value}
						onChange={(e) => onChange(e.target.value)}
						placeholder="https://site.ru/file.png"
						data-testid={inputTestId}
					/>
				</div>
			</div>
		</div>
	);
};

export const ClinicBrandingUploadCard: React.FC<ClinicBrandingUploadCardProps> = ({
	clinicProfileDraft,
	updateClinicProfileDraft,
}) => {
	const [logoUrl, setLogoUrl] = useState<string>(
		typeof clinicProfileDraft?.logoUrl === "string" ? clinicProfileDraft.logoUrl : "",
	);
	const [stampUrl, setStampUrl] = useState<string>(
		typeof clinicProfileDraft?.stampUrl === "string" ? clinicProfileDraft.stampUrl : "",
	);
	const [signatureUrl, setSignatureUrl] = useState<string>("");
	const [showClinicLogo, setShowClinicLogo] = useState<boolean>(true);
	const [showStamp, setShowStamp] = useState<boolean>(true);
	const [isSaving, setIsSaving] = useState<boolean>(false);

	useEffect(() => {
		if (!hasAuthenticatedSession()) return;
		const controller = new AbortController();

		const loadBranding = async () => {
			try {
				const [brandingResult, resolvedResult] = await Promise.allSettled([
					fetchClinicBrandingSettingsApi({ signal: controller.signal }),
					fetchResolvedSettingsMapApi(
						["clinic.legal.signatory_signature_url"],
						undefined,
						undefined,
						{ signal: controller.signal },
					),
				]);

				if (brandingResult.status === "fulfilled" && brandingResult.value) {
					const branding = brandingResult.value;
					const l = Reflect.get(branding, "logoUrl");
					const s = Reflect.get(branding, "stampUrl");
					const showL = Reflect.get(branding, "showClinicLogo");
					const showS = Reflect.get(branding, "showStamp");
					if (typeof l === "string") setLogoUrl(l);
					if (typeof s === "string") setStampUrl(s);
					if (typeof showL === "boolean") setShowClinicLogo(showL);
					if (typeof showS === "boolean") setShowStamp(showS);
				} else if (brandingResult.status === "rejected") {
					const err = brandingResult.reason;
					if (!(err instanceof DOMException && err.name === "AbortError")) {
						clientLogger.warn("[ClinicBranding] Failed to fetch branding", err, {
							module: "ClinicBrandingUploadCard",
						});
					}
				}

				if (resolvedResult.status === "fulfilled") {
					const entry = Reflect.get(
						resolvedResult.value,
						"clinic.legal.signatory_signature_url",
					);
					const val =
						typeof entry === "object" && entry !== null
							? Reflect.get(entry, "value")
							: null;
					if (typeof val === "string") {
						setSignatureUrl(val);
					}
				} else {
					const err = resolvedResult.reason;
					if (!(err instanceof DOMException && err.name === "AbortError")) {
						clientLogger.warn("[ClinicBranding] Failed to fetch signature setting", err, {
							module: "ClinicBrandingUploadCard",
						});
					}
				}
			} catch (err) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[ClinicBranding] Failed to hydrate branding assets", err, {
					module: "ClinicBrandingUploadCard",
				});
			}
		};

		void loadBranding();
		return () => controller.abort();
	}, []);

	const handleSaveBranding = async () => {
		const logoErr = validateBrandingAssetUrl("Логотип клиники", logoUrl);
		if (logoErr) {
			showToast(logoErr, "error");
			return;
		}
		const stampErr = validateBrandingAssetUrl("Печать организации", stampUrl);
		if (stampErr) {
			showToast(stampErr, "error");
			return;
		}
		setIsSaving(true);
		try {
			const brandingPayload = {
				logoUrl: logoUrl.trim() || null,
				stampUrl: stampUrl.trim() || null,
				showClinicLogo,
				showStamp,
			};

			const [brandingResult, sigResult] = await Promise.allSettled([
				saveClinicBrandingSettingsApi(brandingPayload),
				saveSettingsBatchItemsApi(
					[
						{
							scopeType: "org",
							key: "clinic.legal.signatory_signature_url",
							value: signatureUrl.trim(),
						},
					],
					"clinic_branding_assets",
				),
			]);

			if (brandingResult.status === "rejected") {
				showToast(
					readSettingsErrorMessage(
						brandingResult.reason,
						"Не удалось сохранить логотип и печать",
					),
					"error",
				);
				return;
			}

			if (sigResult.status === "rejected") {
				clientLogger.warn("[ClinicBranding] Signature update failed", sigResult.reason, {
					module: "ClinicBrandingUploadCard",
				});
				showToast(
					"Логотип и печать сохранены, но подпись руководителя не обновилась",
					"warning",
				);
			} else {
				showToast("Логотип, печать и подпись клиники сохранены", "success");
			}

			updateClinicProfileDraft?.("logoUrl", logoUrl.trim());
			updateClinicProfileDraft?.("stampUrl", stampUrl.trim());
		} catch (err) {
			clientLogger.error("[ClinicBranding] Save branding failed", err, {
				module: "ClinicBrandingUploadCard",
			});
			showToast("Ошибка соединения при сохранении оформления клиники", "error");
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<DenteCard className="p-4 sm:p-5 space-y-4" data-testid="clinic-branding-upload-card">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--line)] pb-3.5">
				<div className="flex items-start gap-3 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Stamp className="w-4 h-4 shrink-0" />
					</div>
					<div className="min-w-0">
						<h3 className="m-0 text-base font-semibold text-[var(--ink)]">
							Логотип, печать и факсимиле подписи
						</h3>
						<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">
							Подставляем в бланки медкарты, договоры, акты и счета.
						</p>
					</div>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					className="max-md:min-h-[44px] max-md:h-11"
					loading={isSaving}
					onClick={() => void handleSaveBranding()}
					data-testid="btn-save-branding-assets"
				>
					{isSaving ? "Сохраняем" : "Сохранить оформление"}
				</DenteButton>
			</div>

			<div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-3">
				<MediaAssetSlot
					label="Логотип клиники"
					hint="Шапка счетов, планов лечения и портала пациента"
					value={logoUrl}
					onChange={setLogoUrl}
					inputTestId="input-branding-logo-url"
					uploadTestId="file-branding-logo"
				/>
				<MediaAssetSlot
					label="Печать организации"
					hint="Оттиск круглой печати для справок и договоров"
					value={stampUrl}
					onChange={setStampUrl}
					inputTestId="input-branding-stamp-url"
					uploadTestId="file-branding-stamp"
				/>
				<MediaAssetSlot
					label="Подпись руководителя"
					hint="Изображение подписи для справок, договоров и актов"
					value={signatureUrl}
					onChange={setSignatureUrl}
					inputTestId="input-branding-signature-url"
					uploadTestId="file-branding-signature"
				/>
			</div>

			<div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[var(--ink)]">
				<DenteCheckbox
					checked={showClinicLogo}
					onCheckedChange={setShowClinicLogo}
					label="Показывать логотип на печатных формах"
				/>
				<DenteCheckbox
					checked={showStamp}
					onCheckedChange={setShowStamp}
					label="Ставить печать клиники в документах"
				/>
			</div>
		</DenteCard>
	);
};
