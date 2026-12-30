import React, { useMemo } from 'react';
import { VitaShade, normalizeVitaShadeCode } from './vitaShadesCatalog';
import { DenteButton } from '../ui/DenteButton';

export interface VitaShadeSwatchesProps {
	shades: VitaShade[];
	selectedCode: string;
	onSelect: (code: string) => void;
	searchQuery: string;
}

export const VitaShadeSwatches: React.FC<VitaShadeSwatchesProps> = ({ shades, selectedCode, onSelect, searchQuery }) => {
	const filtered = useMemo(() => {
		if (!searchQuery.trim()) return shades;
		const normQ = normalizeVitaShadeCode(searchQuery).toLowerCase();
		return shades.filter((s) => s.code.toLowerCase().includes(normQ) || s.nameRu.toLowerCase().includes(normQ));
	}, [shades, searchQuery]);

	return (
		<div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(48px, 1fr))', gap: '4px', maxHeight: '160px', overflowY: 'auto', padding: '2px' }}>
			{filtered.map((s) => {
				const isSel = s.code.toUpperCase() === selectedCode.toUpperCase();
				return (
					<DenteButton
						key={s.code}
						type="button"
						variant="secondary"
						size="md"
						className={`photo-touch-btn min-h-[44px] min-w-[44px] px-0.5 py-1 flex-col gap-0.5 ${
							isSel ? 'border-2 border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)]' : 'bg-[var(--paper-soft)]'
						}`}
						onClick={() => onSelect(s.code)}
						title={`${s.code} (${s.nameRu})`}
					>
						<span style={{ width: '18px', height: '10px', borderRadius: '2px', background: `rgb(${s.rgb.r},${s.rgb.g},${s.rgb.b})`, border: '1px solid rgba(0,0,0,0.15)', marginBottom: '2px' }} />
						<span style={{ fontSize: '10px', fontWeight: 700, lineHeight: 1 }}>{s.code}</span>
					</DenteButton>
				);
			})}
		</div>
	);
};

export default VitaShadeSwatches;
