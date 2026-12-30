import React, { useState } from "react";
import { DenteDateInput } from "../ui";
import type { ScheduleClipboardPanelProps } from "./clipboard/clipboardTypes";
import { ScheduleClipboardHeading } from "./clipboard/ScheduleClipboardHeading";
import { ScheduleClipboardNotices } from "./clipboard/ScheduleClipboardNotices";
import { ScheduleClipboardTable } from "./clipboard/ScheduleClipboardTable";
import { useScheduleClipboard } from "./clipboard/useScheduleClipboard";

export const ScheduleClipboardPanel: React.FC<ScheduleClipboardPanelProps> = ({
	onPasted,
	reloadToken,
	onClose,
}) => {
	const [isCollapsed, setIsCollapsed] = useState(false);
	const {
		items,
		error,
		loading,
		pasteStartsAt,
		setPasteStartsAt,
		busyId,
		load,
		clearItem,
		pasteItem,
	} = useScheduleClipboard(onPasted, reloadToken);

	return (
		<section
			className={[
				"panel ops-panel fixed bottom-4 max-md:bottom-[calc(76px+env(safe-area-inset-bottom))] right-4 z-50 w-[min(380px,calc(100%-32px))]",
				"rounded-xl border border-[var(--line-strong)] bg-[var(--paper)] shadow-2xl",
				"transition-[max-height] duration-300 ease-out",
				isCollapsed
					? "max-h-[60px] overflow-y-hidden"
					: "max-h-[min(500px,calc(100dvh-48px))] overflow-y-auto",
			].join(" ")}
			data-testid="schedule-clipboard-panel"
		>
			<ScheduleClipboardHeading
				isCollapsed={isCollapsed}
				onToggleCollapse={() => setIsCollapsed(!isCollapsed)}
				itemCount={items.length}
				onClose={onClose}
			/>

			<ScheduleClipboardNotices
				error={error}
				loading={loading}
				itemCount={items.length}
				onRetry={() => void load()}
			/>

			{!error && items.length > 0 ? (
				<>
					<div className="mb-3 max-w-[280px]">
						<DenteDateInput
							mode="datetime-local"
							label="Время вставки для выбранной строки"
							value={pasteStartsAt}
							onChange={setPasteStartsAt}
							data-testid="schedule-clipboard-paste-starts-at"
						/>
					</div>

					<ScheduleClipboardTable
						items={items}
						busyId={busyId}
						onPasteItem={(item) => void pasteItem(item)}
						onClearItem={(item) => void clearItem(item)}
					/>

					<p className="ops-hint">
						Вставка создаёт новый приём с тем же пациентом, врачом, креслом и
						поводом. Исходная запись не удаляется. Пересечения по времени
						проверяются так же, как при обычной записи.
					</p>
				</>
			) : null}
		</section>
	);
};

export default ScheduleClipboardPanel;
