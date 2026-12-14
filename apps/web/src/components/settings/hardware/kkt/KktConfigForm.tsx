import React from "react";
import { DenteInput, DenteSelect } from "../../../ui";

interface Props {
	protocol: "atol" | "shtrih";
	connectionType: "lan" | "com";
	host: string;
	port: number;
	comPortName: string;
	baudRate: string;
	cashier: string;
	onProtocolChange: (proto: "atol" | "shtrih") => void;
	onConnectionTypeChange: (type: "lan" | "com") => void;
	onHostChange: (host: string) => void;
	onPortChange: (port: number) => void;
	onComPortNameChange: (name: string) => void;
	onBaudRateChange: (rate: string) => void;
	onCashierChange: (cashier: string) => void;
}

export const KktConfigForm: React.FC<Props> = ({
	protocol,
	connectionType,
	host,
	port,
	comPortName,
	baudRate,
	cashier,
	onProtocolChange,
	onConnectionTypeChange,
	onHostChange,
	onPortChange,
	onComPortNameChange,
	onBaudRateChange,
	onCashierChange,
}) => {
	return (
		<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
			<div className="hw-field-group">
				<DenteSelect
					label="Протокол ККТ"
					value={protocol}
					onChange={(val) => onProtocolChange(val === "shtrih" ? "shtrih" : "atol")}
					options={[
						{ value: "atol", label: "АТОЛ (Драйвер ККТ 10 / порт 16732)" },
						{ value: "shtrih", label: "ШТРИХ-М (Протокол ФР / порт 5555)" },
					]}
				/>
			</div>

			<div className="hw-field-group">
				<DenteSelect
					label="Тип подключения"
					value={connectionType}
					onChange={(val) => onConnectionTypeChange(val === "com" ? "com" : "lan")}
					options={[
						{ value: "lan", label: "Сетевой LAN / Wi-Fi" },
						{ value: "com", label: "Последовательный COM-порт" },
					]}
				/>
			</div>

			{connectionType === "lan" ? (
				<>
					<div className="hw-field-group">
						<DenteInput
							label="IP-адрес в подсети клиники"
							type="text"
							value={host}
							onChange={(e) => onHostChange(e.target.value)}
							placeholder="192.168.1.150"
						/>
					</div>
					<div className="hw-field-group">
						<DenteInput
							label="Порт подключения"
							type="number"
							value={port}
							onChange={(e) => onPortChange(Number(e.target.value))}
							placeholder={protocol === "atol" ? "16732" : "5555"}
						/>
					</div>
				</>
			) : (
				<>
					<div className="hw-field-group">
						<DenteInput
							label="Имя COM-порта"
							type="text"
							value={comPortName}
							onChange={(e) => onComPortNameChange(e.target.value)}
							placeholder="COM3"
						/>
					</div>
					<div className="hw-field-group">
						<DenteSelect
							label="Скорость обмена"
							value={baudRate}
							onChange={onBaudRateChange}
							options={[
								{ value: "115200", label: "115200 бод (Стандарт USB-COM)" },
								{ value: "57600", label: "57600 бод" },
								{ value: "19200", label: "19200 бод" },
								{ value: "9600", label: "9600 бод (Классический)" },
							]}
						/>
					</div>
				</>
			)}

			<div className="hw-field-group">
				<DenteInput
					label="ФИО кассира по умолчанию"
					type="text"
					value={cashier}
					onChange={(e) => onCashierChange(e.target.value)}
					placeholder="Иванова А. С."
				/>
			</div>
		</div>
	);
};
