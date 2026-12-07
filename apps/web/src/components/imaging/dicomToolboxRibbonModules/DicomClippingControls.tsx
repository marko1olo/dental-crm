/**
 * DicomClippingControls.tsx — Элементы управления плоскостью, ориентиром и направлением обрезки области интереса.
 * Mandate 8d/8am: строго без сырых <button> и зашитых цветов — DenteSegmented + токены дизайна.
 */

import React from "react";
import { isStringUnionValue } from "../../../utils/typeGuards.js";
import { DenteSegmented } from "../../ui";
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
			<div>
				<label
					htmlFor="dicom-clip-plane"
					className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1"
				>
					Плоскость среза
				</label>
				<select
					id="dicom-clip-plane"
					value={clippingPlane}
					onChange={(e) => {
						if (isStringUnionValue(e.target.value, CLIPPING_PLANES)) {
							onChangeClippingPlane(e.target.value);
						}
					}}
					className="w-full h-9 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
				>
					<option value="sagittal">Сагиттальная</option>
					<option value="coronal">Фронтальная</option>
					<option value="axial">Аксиальная</option>
					<option value="custom">По наклонной плоскости</option>
				</select>
			</div>

			<div>
				<label
					htmlFor="dicom-clip-ref"
					className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1"
				>
					Анатомический ориентир
				</label>
				<select
					id="dicom-clip-ref"
					value={clippingRef}
					onChange={(e) => {
						if (isStringUnionValue(e.target.value, CLIPPING_REFS)) {
							onChangeClippingRef(e.target.value);
						}
					}}
					className="w-full h-9 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
				>
					<option value="user">Текущая позиция</option>
					<option value="arch_center">Центр зубной дуги</option>
					<option value="symphysis">Подбородочный симфиз</option>
				</select>
			</div>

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
