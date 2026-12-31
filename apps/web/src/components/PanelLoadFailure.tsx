import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { type PanelSubject, panelStateText } from "../lib/panelStateText";
import { DenteButton } from "./ui/DenteButton";

/**
 * Панель не смогла прочитать свои данные.
 *
 * ЗАЧЕМ ОТДЕЛЬНЫЙ КОМПОНЕНТ. Три виджета карточки пациента показывали при
 * отказе сервера свою честную пустоту («Рекламации и осложнения отсутствуют»,
 * «Нет активных задач по пациенту») — то есть выдавали непрочитанное за
 * прочитанное и пустое. Правка в трёх местах разойдётся; здесь она одна.
 *
 * ОФОРМЛЕНИЕ. Одна строка и одна кнопка, без карточки, иконок статуса и рамок
 * поверх рамок: пустое и сломанное состояние не должны весить больше данных.
 * Тон предупреждения взят такой же, как у соседних виджетов карточки, чтобы на
 * одном экране не появилось второго языка ошибок.
 */
export const PanelLoadFailure: React.FC<{
	subject: PanelSubject;
	/** Код ответа сервера; null — до сервера не дошли вовсе. */
	status: number | null;
	/**
	 * Как перечитать данные. ОБЯЗАТЕЛЬНЫЙ, и это не строгость ради строгости.
	 *
	 * БЫЛО `onRetry?`, и решение «показывать ли кнопку повтора» принималось
	 * ДВАЖДЫ: один раз в panelRetryLabel по коду ответа, второй раз здесь — по
	 * тому, передал ли вызывающий обработчик. Два владельца одного решения
	 * расходятся в обе стороны. Панель, забывшая передать onRetry, печатала
	 * «повторите» без кнопки, которой можно повторить; панель, передавшая его,
	 * рисовала «Повторить» рядом с «сервер не знает такого раздела». Теперь
	 * обработчик — это данные (чем повторять), а решение (повторять ли вообще)
	 * принимает panelRetryLabel и только он.
	 *
	 * Все семь мест вызова передавали его и раньше, так что обязательность
	 * ничего не сломала — она закрыла первую из двух расходимостей.
	 */
	onRetry: () => void;
	className?: string;
}> = ({ subject, status, onRetry, className = "" }) => {
	const text = panelStateText(subject, { phase: "failed", status });
	return (
		<div
			role="alert"
			style={{ gridColumn: "1 / -1", width: "100%" }}
			className={`flex flex-col sm:flex-row items-start gap-3 p-3.5 rounded-lg border text-xs leading-relaxed bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)] ${className}`.trim()}
		>
			<div className="flex items-start gap-2.5 flex-1 min-w-0 w-full">
				<AlertTriangle size={15} className="mt-0.5 text-current shrink-0" aria-hidden="true" />
				{/* min-w-0 + break-words: причина отказа длиннее строки и обязана переноситься, а не обрезаться. */}
				<div className="flex-1 min-w-0 break-words">
					<div className="font-semibold text-[var(--warn-fg)]">{text.title}</div>
					<div className="mt-0.5 text-[var(--ink)]">{text.hint}</div>
				</div>
			</div>
			{/*
				ОДНО решение, и принимает его `panelRetryLabel` по коду ответа: есть
				подпись — есть кнопка, нет подписи — нет и кнопки.
			*/}
			{text.retryLabel && (
				<DenteButton
					variant="secondary"
					size="sm"
					className="shrink-0 self-start sm:self-auto"
					onClick={onRetry}
					leftIcon={<RefreshCw size={13} className="text-current shrink-0" aria-hidden="true" />}
				>
					{text.retryLabel}
				</DenteButton>
			)}
		</div>
	);
};

export default PanelLoadFailure;
