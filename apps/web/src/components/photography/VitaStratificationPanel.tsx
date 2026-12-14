import React from 'react';
import { Layers } from 'lucide-react';
import { STUMP_NATURAL_DIE_SHADES, SHADE_SWATCH_MAP } from '../lab/labShadesData';
import { DenteInput } from '../ui/DenteInput';
import { DenteSelect } from '../ui/DenteSelect';
import type { VitaStratificationState } from './VitaShadeSelector';

export interface VitaStratificationPanelProps {
	strat: VitaStratificationState;
	onChange: (updates: Partial<VitaStratificationState>) => void;
}

export const VitaStratificationPanel: React.FC<VitaStratificationPanelProps> = ({ strat, onChange }) => {
	const zones: { key: keyof VitaStratificationState; label: string; desc: string }[] = [
		{ key: 'cervical', label: 'Пришеечная зона', desc: 'Теплый, опаковый' },
		{ key: 'body', label: 'Тело зуба', desc: 'Основной оттенок дентина' },
		{ key: 'incisal', label: 'Режущий край', desc: 'Прозрачный, светлый' },
	];

	return (
		<div className="vita-stratification-panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', background: 'var(--surface, #f8fafc)', borderRadius: '10px', border: '1px solid var(--line, #e2e8f0)' }}>
			<div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700 }}>
				<Layers size={14} style={{ color: 'var(--primary, #0d9488)' }} /> 3-Зонная стратификация коронки (ЗТЛ):
			</div>
			<div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '8px' }}>
				{zones.map((z) => (
					<div key={z.key} className="flex flex-col gap-0.5">
						<span className="text-[11px] font-bold text-[var(--ink)]">{z.label}:</span>
						<span className="text-[10px] text-[var(--muted)]">{z.desc}</span>
						<DenteInput
							value={strat[z.key] || ''}
							onChange={(e) => onChange({ [z.key]: e.target.value.toUpperCase() })}
							className="font-bold"
						/>
					</div>
				))}
				<div className="flex flex-col gap-0.5">
					<span className="text-[11px] font-bold text-[var(--ink)]">Цвет культи (ND):</span>
					<span className="text-[10px] text-[var(--muted)]">Культевая шкала</span>
					<DenteSelect
						ariaLabel="Цвет культи (ND)"
						value={strat.stump || ''}
						onChange={(value) => onChange({ stump: value })}
						options={[
							{ value: '', label: 'Не выбрано' },
							...STUMP_NATURAL_DIE_SHADES.map((nd) => ({
								value: nd.id,
								label: nd.name,
							})),
						]}
					/>
				</div>
			</div>
		</div>
	);
};

export default VitaStratificationPanel;
