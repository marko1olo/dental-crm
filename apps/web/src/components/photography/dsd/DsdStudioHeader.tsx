import React, { RefObject } from 'react';
import { Sparkles, X, Upload, Image as ImageIcon } from 'lucide-react';
import { DenteButton } from '../../ui/DenteButton';
import type { DsdPatientPhotoOption } from './DsdAestheticStudioModal';

interface DsdStudioHeaderProps {
	patientName: string;
	doctorName: string;
	effectivePhotos: DsdPatientPhotoOption[];
	activePhotoUrl: string;
	setActivePhotoUrl: (url: string) => void;
	fileInputRef: RefObject<HTMLInputElement | null>;
	handleFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
	onClose: () => void;
}

export const DsdStudioHeader: React.FC<DsdStudioHeaderProps> = ({
	patientName,
	doctorName,
	effectivePhotos,
	activePhotoUrl,
	setActivePhotoUrl,
	fileInputRef,
	handleFileChange,
	onClose,
}) => {
	return (
		<header className="px-3 sm:px-6 py-2.5 sm:py-3 border-b border-[var(--line)] bg-[var(--paper)] flex flex-wrap items-center justify-between gap-2 shrink-0">
			<div className="flex items-center gap-2 sm:gap-3 min-w-0">
				<div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0 border border-[var(--primary)]/20">
					<Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
				</div>
				<div>
					<div className="flex items-center gap-2">
						<h2 className="text-sm sm:text-base font-bold text-[var(--ink)] m-0">
							Digital Smile Design (DSD)
						</h2>
						<span className="hidden sm:inline-flex text-[11px] font-bold px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/25">
							Wheeler 2.5D
						</span>
					</div>
					<div className="text-xs text-[var(--muted)] truncate">
						Пациент: <strong className="text-[var(--ink)]">{patientName}</strong> • Врач: {doctorName}
					</div>
				</div>
			</div>

			{/* Выбор снимков пациента при наличии нескольких ракурсов */}
			{effectivePhotos.length > 1 && (
				<div className="hidden md:flex items-center gap-1 bg-[var(--paper-soft)] p-1 rounded-xl border border-[var(--line)]">
					{effectivePhotos.slice(0, 3).map((photo, idx) => (
						<DenteButton
							key={photo.id || idx}
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setActivePhotoUrl(photo.url)}
							leftIcon={<ImageIcon className="w-3 h-3" />}
							className={`px-2.5 py-1 text-xs rounded-lg ${
								activePhotoUrl === photo.url
									? 'bg-[var(--paper)] text-[var(--primary)] shadow-xs font-bold'
									: 'text-[var(--muted)] hover:text-[var(--ink)] font-medium'
							}`}
						>
							{photo.label || `Снимок ${idx + 1}`}
						</DenteButton>
					))}
				</div>
			)}

			{/* Тулбар действий шапки */}
			<div className="flex items-center gap-1.5 sm:gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => fileInputRef.current?.click()}
					leftIcon={<Upload className="w-3.5 h-3.5" />}
					className="text-xs font-semibold"
					title="Загрузить другое фото"
					data-testid="btn-dsd-upload-photo"
				>
					<span className="hidden sm:inline">Загрузить фото</span>
				</DenteButton>
				<input
					ref={fileInputRef}
					type="file"
					accept="image/*"
					className="hidden"
					onChange={handleFileChange}
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onClose}
					className="px-2 min-w-[36px] text-[var(--muted)] hover:text-[var(--ink)]"
					title="Закрыть студию DSD"
					aria-label="Закрыть студию DSD"
					data-testid="btn-close-dsd-modal"
				>
					<X className="w-5 h-5" />
				</DenteButton>
			</div>
		</header>
	);
};

export default DsdStudioHeader;
