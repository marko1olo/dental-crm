/**
 * DicomClippingControls.tsx — Элементы управления плоскостью, ориентиром и направлением обрезки области интереса.
 * Mandate 8d/8am: строго без сырых <button> и зашитых цветов — DenteSegmented + токены дизайна.
 */

import React from "react";
import { isStringUnionValue } from "../../../utils/typeGuards.js";
import { DenteSegmented, DenteSelect } from "../../ui";
import type { ClippingDir, ClippingPlane, ClippingRef } from "./types.js";

const CLIPPING_PLANES: readonly ClippingPlane[] = ["sagittal", "coronal", "axial", "custom"];
const CLIPPING_REFS: readonly ClippingRef[] = ["user", "arch_center", "symphysis"];

interface Props {
	clippingPlane: ClippingPlane;
	onChangeClippingPlane: (plane: ClippingPlane) => void;
	clippingRef: ClippingRef;
	onChangeClippingRef: (ref: ClippingRef) => void;
	clippingDir: ClippingDir;
	onChangeClippingDir: (dir: ClippingDir) => void;
}

export const DicomClippingControls: React.FC<Props> = ({
	clippingPlane,
	onChangeClippingPlane,
	clippingRef,
	onChangeClippingRef,
	clippingDir,
	onChangeClippingDir,
}) => {
	return (
		<div className="space-y-2.5 text-xs">
			<DenteSelect
				id="dicom-clip-plane"
				label="Плоскость среза"
				value={clippingPlane}
				onChange={(val) => {
					if (isStringUnionValue(val, CLIPPING_PLANES)) {
						onChangeClippingPlane(val);
					}
				}}
				options={[
					{ value: "sagittal", label: "Сагиттальная" },
					{ value: "coronal", label: "Фронтальная" },
					{ value: "axial", label: "Аксиальная" },
					{ value: "custom", label: "По наклонной плоскости" },
				]}
			/>

			<DenteSelect
				id="dicom-clip-ref"
				label="Анатомический ориентир"
				value={clippingRef}
				onChange={(val) => {
					if (isStringUnionValue(val, CLIPPING_REFS)) {
						onChangeClippingRef(val);
					}
				}}
				options={[
					{ value: "user", label: "Текущая позиция" },
					{ value: "arch_center", label: "Центр зубной дуги" },
					{ value: "symphysis", label: "Подбородочный симфиз" },
				]}
			/>

			<div>
				<span className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1">
					Направление отсечения
				</span>
				<DenteSegmented
					size="sm"
					value={clippingDir}
					onChange={(val) => {
						if (val === "right" || val === "left") {
							onChangeClippingDir(val);
						}
					}}
					options={[
						{ value: "right", label: "Справа" },
						{ value: "left", label: "Слева" },
					]}
					className="w-full"
				/>
			</div>
		</div>
	);
};
