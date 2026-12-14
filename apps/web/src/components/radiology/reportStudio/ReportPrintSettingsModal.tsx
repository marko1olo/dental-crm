/**
 * DENTE CRM — Radiology Report Print Settings Modal (Layer 4)
 * Settings for page size, orientation, legend placement, header and footer metadata.
 */

import React from "react";
import type { OrientationOption, PageSizeOption, ReportPrintSettings } from "./types";
import {
	DenteButton,
	DenteCheckbox,
	DenteRadioGroup,
	ResponsiveModalSurface,
} from "../../ui";

export interface ReportPrintSettingsModalProps {
	isOpen: boolean;
	settings: ReportPrintSettings;
	onClose: () => void;
	onUpdateSettings: React.Dispatch<React.SetStateAction<ReportPrintSettings>>;
}

const PAGE_SIZE_OPTIONS: readonly PageSizeOption[] = ["A4", "14x17_film", "A3"];
const ORIENTATION_OPTIONS: readonly OrientationOption[] = ["portrait", "landscape"];

export const ReportPrintSettingsModal: React.FC<ReportPrintSettingsModalProps> = ({
	isOpen,
	settings,
	onClose,
	onUpdateSettings,
}) => {
	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Параметры печати и страницы"
			size="sm"
			testId="print-settings-modal"
			footer={
				<div className="w-full flex justify-end gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onClose}
						data-testid="btn-cancel-print-settings"
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="sm"
						onClick={onClose}
						data-testid="btn-apply-print-settings"
					>
						OK
					</DenteButton>
				</div>
			}
		>
			<div className="flex flex-col gap-4 text-xs">
				{/* 1. Paper Size */}
				<div>
					<label className="font-bold text-[var(--ink-2)] mb-1.5 block">Размер носителя:</label>
					<div className="grid grid-cols-3 gap-2">
						{PAGE_SIZE_OPTIONS.map((size) => (
							<DenteButton
								key={size}
								variant={settings.pageSize === size ? "primary" : "secondary"}
								size="sm"
								onClick={() => onUpdateSettings((s) => ({ ...s, pageSize: size }))}
								data-testid={`btn-select-size-${size}`}
							>
								{size === "14x17_film" ? '14x17" Пленка' : size}
							</DenteButton>
						))}
					</div>
				</div>

				{/* 2. Orientation */}
				<div>
					<label className="font-bold text-[var(--ink-2)] mb-1.5 block">Ориентация:</label>
					<div className="grid grid-cols-2 gap-2">
						{ORIENTATION_OPTIONS.map((orient) => (
							<DenteButton
								key={orient}
								variant={settings.orientation === orient ? "primary" : "secondary"}
								size="sm"
								onClick={() => onUpdateSettings((s) => ({ ...s, orientation: orient }))}
								data-testid={`btn-select-orient-${orient}`}
							>
								{orient === "portrait" ? "Книжная" : "Альбомная"}
							</DenteButton>
						))}
					</div>
				</div>

				{/* 3. Image Information (Legend placement) */}
				<DenteRadioGroup
					label="Сведения об изображении"
					value={settings.legendPlacement}
					onChange={(val) =>
						onUpdateSettings((s) => ({ ...s, legendPlacement: val }))
					}
					options={[
						{
							value: "below",
							label: "Показывать сведения под изображением (рекомендовано)",
							testId: "radio-legend-below",
						},
						{
							value: "above",
							label: "Показывать сведения над изображением",
						},
						{
							value: "hidden",
							label: "Скрыть сведения об изображении",
						},
					]}
				/>

				{/* 4. Header Checkboxes */}
				<div className="border-t border-[var(--line)] pt-3">
					<div className="font-bold text-[var(--ink-2)] mb-2">Заголовок (шапка):</div>
					<div className="grid grid-cols-2 gap-2">
						<DenteCheckbox
							label="Дата"
							checked={settings.header.showDate}
							onCheckedChange={(checked) =>
								onUpdateSettings((s) => ({
									...s,
									header: { ...s.header, showDate: checked },
								}))
							}
							data-testid="cb-header-date"
						/>
						<DenteCheckbox
							label="Пациент"
							checked={settings.header.showPatientInfo}
							onCheckedChange={(checked) =>
								onUpdateSettings((s) => ({
									...s,
									header: { ...s.header, showPatientInfo: checked },
								}))
							}
							data-testid="cb-header-patient"
						/>
						<DenteCheckbox
							label="Логотип клиники"
							checked={settings.header.showClinicLogo}
							onCheckedChange={(checked) =>
								onUpdateSettings((s) => ({
									...s,
									header: { ...s.header, showClinicLogo: checked },
								}))
							}
							data-testid="cb-header-logo"
						/>
					</div>
				</div>

				{/* 5. Footer Checkboxes */}
				<div className="border-t border-[var(--line)] pt-3">
					<div className="font-bold text-[var(--ink-2)] mb-2">Нижний колонтитул:</div>
					<div className="grid grid-cols-2 gap-2">
						<DenteCheckbox
							label="Название клиники"
							checked={settings.footer.showClinicName}
							onCheckedChange={(checked) =>
								onUpdateSettings((s) => ({
									...s,
									footer: { ...s.footer, showClinicName: checked },
								}))
							}
							data-testid="cb-footer-name"
						/>
						<DenteCheckbox
							label="Телефон"
							checked={settings.footer.showPhone}
							onCheckedChange={(checked) =>
								onUpdateSettings((s) => ({
									...s,
									footer: { ...s.footer, showPhone: checked },
								}))
							}
							data-testid="cb-footer-phone"
						/>
						<DenteCheckbox
							label="Веб-сайт"
							checked={settings.footer.showWebsite}
							onCheckedChange={(checked) =>
								onUpdateSettings((s) => ({
									...s,
									footer: { ...s.footer, showWebsite: checked },
								}))
							}
							data-testid="cb-footer-web"
						/>
						<DenteCheckbox
							label="Адрес"
							checked={settings.footer.showAddress}
							onCheckedChange={(checked) =>
								onUpdateSettings((s) => ({
									...s,
									footer: { ...s.footer, showAddress: checked },
								}))
							}
							data-testid="cb-footer-address"
						/>
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
