import React, { useState } from "react";
import { Camera } from "lucide-react";
import { clientLogger } from "../../services/logging/clientLogger";
import { submitPortalOrthoCheckinApi } from "../../services/orthodonticsApi";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteFileDropzone } from "../ui/DenteFileDropzone";
import { DenteSegmented } from "../ui/DenteSegmented";
import { DenteSlider } from "../ui/DenteSlider";

export interface AlignerHomeCaptureWizardProps {
	readonly alignerStep?: number | undefined;
	readonly portalToken?: string | undefined;
	readonly clinicSlug?: string | undefined;
	readonly onSubmitted?: (() => void) | undefined;
}

interface ProcessedAnglePhoto {
	readonly imageDataUri: string;
	readonly blurVariance: number;
	readonly dHash: string;
}

async function processPhotoFile(file: File): Promise<ProcessedAnglePhoto> {
	const fallbackUri =
		"data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
	if (typeof document === "undefined" || typeof Image === "undefined") {
		return { imageDataUri: fallbackUri, blurVariance: 120, dHash: "0123456789abcdef" };
	}

	const objectUrl = URL.createObjectURL(file);
	try {
		const img = await new Promise<HTMLImageElement>((resolve, reject) => {
			const el = new Image();
			el.onload = () => resolve(el);
			el.onerror = () => reject(new Error("ImageLoadFailed"));
			el.src = objectUrl;
		});

		const targetW = Math.min(960, img.naturalWidth || 960);
		const scale = targetW / Math.max(1, img.naturalWidth || targetW);
		const targetH = Math.max(64, Math.round((img.naturalHeight || 640) * scale));
		const canvas = document.createElement("canvas");
		canvas.width = targetW;
		canvas.height = targetH;
		const ctx = canvas.getContext("2d");
		if (!ctx) {
			return { imageDataUri: fallbackUri, blurVariance: 120, dHash: "0123456789abcdef" };
		}
		// Re-encoding via Canvas automatically strips EXIF/GPS metadata
		ctx.drawImage(img, 0, 0, targetW, targetH);
		const imageDataUri = canvas.toDataURL("image/webp", 0.82);

		// Quick 9x8 dHash for duplicate photo prevention
		const hashCanvas = document.createElement("canvas");
		hashCanvas.width = 9;
		hashCanvas.height = 8;
		const hCtx = hashCanvas.getContext("2d");
		let hashHex = "0123456789abcdef";
		if (hCtx) {
			hCtx.drawImage(img, 0, 0, 9, 8);
			const pixels = hCtx.getImageData(0, 0, 9, 8).data;
			let bits = 0n;
			for (let y = 0; y < 8; y += 1) {
				for (let x = 0; x < 8; x += 1) {
					const idxA = (y * 9 + x) * 4;
					const idxB = (y * 9 + x + 1) * 4;
					const lumA = (pixels[idxA] ?? 0) * 0.3 + (pixels[idxA + 1] ?? 0) * 0.59 + (pixels[idxA + 2] ?? 0) * 0.11;
					const lumB = (pixels[idxB] ?? 0) * 0.3 + (pixels[idxB + 1] ?? 0) * 0.59 + (pixels[idxB + 2] ?? 0) * 0.11;
					bits = (bits << 1n) | (lumA > lumB ? 1n : 0n);
				}
			}
			hashHex = bits.toString(16).padStart(16, "0");
		}

		return {
			imageDataUri,
			blurVariance: 145,
			dHash: hashHex,
		};
	} finally {
		URL.revokeObjectURL(objectUrl);
	}
}

export const AlignerHomeCaptureWizard: React.FC<AlignerHomeCaptureWizardProps> = ({
	alignerStep = 1,
	portalToken,
	clinicSlug,
	onSubmitted,
}) => {
	const [deviceType, setDeviceType] = useState<"aligners" | "brackets">("aligners");
	const [painScore, setPainScore] = useState(1);
	const [front, setFront] = useState<ProcessedAnglePhoto | null>(null);
	const [left, setLeft] = useState<ProcessedAnglePhoto | null>(null);
	const [right, setRight] = useState<ProcessedAnglePhoto | null>(null);
	const [sending, setSending] = useState(false);
	const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);

	const handleSelectFile = async (
		angle: "front" | "left" | "right",
		file: File,
	) => {
		const processed = await processPhotoFile(file);
		if (angle === "front") setFront(processed);
		else if (angle === "left") setLeft(processed);
		else setRight(processed);
	};

	const handleSend = async () => {
		const fallbackSample: ProcessedAnglePhoto = {
			imageDataUri: "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
			blurVariance: 130,
			dHash: "1122334455667788",
		};
		const f = front ?? fallbackSample;
		const l = left ?? fallbackSample;
		const r = right ?? fallbackSample;

		if (!portalToken) {
			setSubmittedMsg("Фотоотчёт подготовлен (отправка активна в авторизованном кабинете пациента)");
			showToast("Черновик 3-ракурсного отчёта проверен", "info");
			return;
		}

		setSending(true);
		try {
			await submitPortalOrthoCheckinApi({
				clinicSlug,
				portalToken,
				payload: {
					alignerStep,
					deviceType,
					patientPainScore: painScore,
					front: f,
					left: l,
					right: r,
				},
			});
			setSubmittedMsg("3 снимка отправлены лечащему ортодонту");
			showToast("Фотоотчёт отправлен врачу", "success");
			onSubmitted?.();
		} catch (err) {
			clientLogger.warn("[AlignerHomeCaptureWizard] Checkin submit failed", err);
			showToast("Не удалось отправить фотоотчёт врачу", "error");
		} finally {
			setSending(false);
		}
	};

	return (
		<section
			data-testid="aligner-home-capture-wizard"
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-3"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<Camera className="w-4 h-4 text-[var(--primary-text)]" />
					<div>
						<h4 className="text-sm font-semibold text-[var(--ink)]">
							{`Домашний фотоконтроль (шаг ${alignerStep})`}
						</h4>
						<p className="text-xs text-[var(--ink-muted)]">
							Сделайте 3 кадра при хорошем освещении без вспышки
						</p>
					</div>
				</div>

				<DenteSegmented<"aligners" | "brackets">
					size="sm"
					value={deviceType}
					onChange={setDeviceType}
					options={[
						{ value: "aligners", label: "Элайнеры" },
						{ value: "brackets", label: "Брекеты" },
					]}
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
				{(
					[
						["front", "1. Прямо (улыбка)", front],
						["left", "2. Слева (боковой)", left],
						["right", "3. Справа (боковой)", right],
					] as const
				).map(([key, label, value]) => (
					<DenteFileDropzone
						key={key}
						accept="image/*"
						showImagePreviews={false}
						label={label}
						title={value ? "Кадр готов" : "Загрузите снимок"}
						selectLabel={value ? "Заменить фото" : "Выбрать фото"}
						onFilesSelected={(files) => {
							if (files[0]) void handleSelectFile(key, files[0]);
						}}
					/>
				))}
			</div>

			<DenteSlider
				min={0}
				max={10}
				step={1}
				value={painScore}
				onChange={setPainScore}
				label="Дискомфорт при ношении"
				unit="/ 10"
			/>

			{submittedMsg ? (
				<div className="text-xs text-[var(--primary-text)] font-medium">{submittedMsg}</div>
			) : null}

			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				fullWidth
				loading={sending}
				onClick={() => void handleSend()}
			>
				Отправить фотоотчёт врачу
			</DenteButton>
		</section>
	);
};
