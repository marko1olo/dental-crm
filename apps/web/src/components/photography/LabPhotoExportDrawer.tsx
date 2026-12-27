import React, { useState } from 'react';
import { Download, Printer, Send } from 'lucide-react';
import { PhotoProtocolPreset, PhotoSlotRecord } from './photoGridPresets';
import { showToast } from '../GlobalToast';
import { exportCollageAsPng, exportCollageAsPdf } from './photoProtocolEngine';
import { DenteButton } from '../ui/DenteButton';
import { DenteTextarea } from '../ui/DenteTextarea';
import { VitaShadeSelector } from './VitaShadeSelector';
import { clientLogger } from '../../services/logging/clientLogger';
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { setPendingLabShadePreset } from "../lab/labStorageKeys";

export interface LabPhotoExportDrawerProps {
	preset: PhotoProtocolPreset;
	slotsData: Record<string, PhotoSlotRecord>;
	clinicName?: string;
	patientName?: string;
	patientCardNumber?: string;
	doctorName?: string;
	onClose?: () => void;
}

export const LabPhotoExportDrawer: React.FC<LabPhotoExportDrawerProps> = ({
	preset,
	slotsData,
	clinicName = 'DENTE CLINIC',
	patientName = '',
	patientCardNumber = 'Медкарта',
	doctorName = '',
}) => {
	const initialDetectedShade =
		Object.values(slotsData).find((rec) => Boolean(rec?.detectedVitaShade?.trim()))?.detectedVitaShade?.trim() ?? '';
	const [selectedShade, setSelectedShade] = useState(initialDetectedShade);
	const [labComment, setLabComment] = useState('Фронтальная реставрация. Воспроизвести микрорельеф и прозрачный режущий край.');

	const handleTransferToLab = () => {
		const payload = { shade: selectedShade, comment: labComment, date: new Date().toISOString() };
		setPendingLabShadePreset(payload);
		emitClinicEvent("lab:apply-shade", payload);
		showToast(
			selectedShade
				? `Оттенок VITA ${selectedShade} передан в заказ-наряд ЗТЛ`
				: 'Задание передано в заказ-наряд ЗТЛ (оттенок не выбран)',
			'success',
			3000,
		);
	};

	const getCollagePayload = () => ({
		clinicName,
		patientName,
		patientCardNumber,
		doctorName,
		beforeTitle: preset.slots[0]?.shortLabelRu || 'До',
		afterTitle: preset.slots[1]?.shortLabelRu || 'После',
		beforeImageUrl: slotsData[preset.slots[0]?.id || '']?.previewUrl || slotsData[preset.slots[0]?.id || '']?.imageUrl,
		afterImageUrl: slotsData[preset.slots[1]?.id || '']?.previewUrl || slotsData[preset.slots[1]?.id || '']?.imageUrl,
		beforeShade: selectedShade,
		afterShade: selectedShade,
	});

	const handleExportPng = async () => {
		let exportedUrl: string | null = null;
		const link = document.createElement('a');
		try {
			exportedUrl = await exportCollageAsPng(getCollagePayload());
			link.href = exportedUrl;
			link.download = `dente-collage-${selectedShade || 'no-shade'}-${Date.now()}.png`;
			document.body.appendChild(link);
			link.click();
			showToast('Коллаж сохранён в PNG', 'success');
		} catch (err) {
			clientLogger.warn('[LabPhotoExportDrawer] Failed to export collage PNG', err, {
				module: 'Photography',
			});
			showToast('Ошибка экспорта коллажа', 'error');
		} finally {
			if (link.parentNode) {
				link.parentNode.removeChild(link);
			}
			if (exportedUrl && exportedUrl.startsWith('blob:')) {
				URL.revokeObjectURL(exportedUrl);
			}
		}
	};

	return (
		<div className="lab-export-drawer" style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', maxWidth: '960px', margin: '0 auto' }}>
			<div style={{ background: 'var(--surface, #f8fafc)', border: '1px solid var(--line, #e2e8f0)', borderRadius: '12px', padding: '12px' }}>
				<VitaShadeSelector
					afterShadeCode={selectedShade}
					onAfterShadeChange={(c) => setSelectedShade(c)}
					onBeforeShadeChange={() => {}}
				/>
			</div>

			<div className="flex flex-col gap-1">
				<DenteTextarea
					label="Техническое задание и комментарий технику (ЗТЛ):"
					rows={2}
					value={labComment}
					onChange={(e) => setLabComment(e.target.value)}
					placeholder="Укажите особенности прозрачности, мамелонов, анатомии..."
				/>
			</div>

			<div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '8px', maxHeight: '180px', overflowY: 'auto' }}>
				{preset.slots.map((slot) => {
					const rec = slotsData[slot.id];
					return (
						<div key={slot.id} className="border border-[var(--line)] rounded-md overflow-hidden bg-[var(--paper)]">
							<div className="h-[70px] bg-[var(--paper-soft)] flex items-center justify-center">
								{(rec?.previewUrl || rec?.imageUrl) ? <img src={rec.previewUrl || rec.imageUrl} alt={slot.shortLabelRu} className="w-full h-full object-cover" /> : <span className="text-[10px] text-[var(--muted)]">Нет фото</span>}
							</div>
							<div style={{ padding: '3px', fontSize: '10px', fontWeight: 600, textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{slot.shortLabelRu}</div>
						</div>
					);
				})}
			</div>

			<div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap', paddingTop: '8px', borderTop: '1px solid var(--line, #e2e8f0)' }}>
				<DenteButton type="button" variant="secondary" size="lg" className="photo-touch-btn text-xs font-bold" data-testid="btn-transfer-vita-to-lab" onClick={handleTransferToLab} leftIcon={<Send size={15} />}>
					Передать в заказ ЗТЛ
				</DenteButton>
				<DenteButton type="button" variant="secondary" size="lg" className="photo-touch-btn text-xs font-bold" data-testid="btn-export-lab-png" onClick={handleExportPng} leftIcon={<Download size={15} />}>
					Экспорт PNG
				</DenteButton>
				<DenteButton type="button" variant="primary" size="lg" className="photo-touch-btn primary text-xs font-bold" data-testid="btn-export-lab-pdf" onClick={() => exportCollageAsPdf(getCollagePayload())} leftIcon={<Printer size={15} />}>
					Печать PDF
				</DenteButton>
			</div>
		</div>
	);
};

export default LabPhotoExportDrawer;
