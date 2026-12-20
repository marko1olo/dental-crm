import React, { forwardRef } from "react";
import "./uiPrimitives.css";

export interface DenteHiddenFileInputProps {
	readonly accept?: string | undefined;
	readonly multiple?: boolean | undefined;
	readonly disabled?: boolean | undefined;
	readonly capture?: boolean | "environment" | "user" | undefined;
	/** Папка целиком (webkitdirectory) — для DICOM/КЛКТ архивов папок. */
	readonly directory?: boolean | undefined;
	readonly id?: string | undefined;
	readonly className?: string | undefined;
	readonly style?: React.CSSProperties | undefined;
	readonly onChange?: ((event: React.ChangeEvent<HTMLInputElement>) => void) | undefined;
	readonly onClick?: ((event: React.MouseEvent<HTMLInputElement>) => void) | undefined;
	readonly "aria-hidden"?: React.AriaAttributes["aria-hidden"] | undefined;
	readonly tabIndex?: number | undefined;
	readonly testId?: string | undefined;
}

/**
 * Каноничный скрытый file-инпут UI-кита: триггер — стилизованная кнопка/label
 * снаружи (ref.click() или label-обёртка), сам инпут никогда не виден.
 * Перед открытием диалога сбрасывает value, чтобы повторный выбор того же файла всегда вызывал onChange.
 * Единственное место в продукте, где рендерится raw `<input type="file">`.
 */
export const DenteHiddenFileInput = forwardRef<HTMLInputElement, DenteHiddenFileInputProps>(
	function DenteHiddenFileInput(props, ref) {
		const { directory = false, className, style, testId, onClick, ...rest } = props;
		const handleClick: React.MouseEventHandler<HTMLInputElement> = (event) => {
			// Сбрасываем value перед открытием системного пикера, не затирая event.target.files внутри onChange
			event.currentTarget.value = "";
			onClick?.(event);
		};
		return (
			<input
				{...rest}
				ref={ref}
				type="file"
				data-testid={testId}
				className={className}
				style={style ?? (className ? undefined : { display: "none" })}
				onClick={handleClick}
				{...(directory ? { webkitdirectory: "", directory: "" } : {})}
			/>
		);
	},
);
