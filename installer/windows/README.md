# DENTE Dental CRM — Windows Local Deployment & Windows Service Architecture

## 📋 Обзор дистрибутива Windows

Данный пакет предназначен для автономного локального развертывания **DENTE Dental CRM** в стоматологической клинике (соло-врач, кабинет на 1-2 кресла, клиника на 1-3 кресла).

Комплект обеспечивает:
1. **Автономность в Session 0**: Fastify API и PostgreSQL 18 работают как единая системная служба Windows Service под учетной записью `LocalSystem`. Служба запускается **до входа пользователя в Windows** и не падает при выходе из учетной записи пользователя или блокировке экрана (`Win+L`).
2. **Аварийное восстановление (Blackout Crash Recovery)**: При внезапном отключении электричества, скачке напряжения или BSOD скрипт `db-preflight.ps1` проверяет наличие `postmaster.pid`. Если процесса с этим PID нет или это не `postgres.exe` (recycled PID) — мертвый lock-файл безопасно удаляется до старта сервера.
3. **Разрешение конфликта портов (1C:Enterprise / 1С:Предприятие)**: Если порт 5432 занят сторонней службой (например, сервером баз данных 1С), скрипт автоматически переключает конфигурацию DENTE на порт **5438** (`D-E-N-T-E`) и обновляет `dente.env` и `postgresql.conf`.
4. **Сетевая адаптация, брандмауэр, Trusted Root CA и Defender**: Скрипт `Setup-DenteLanNetwork.ps1` переключает профиль активных физических адаптеров клиники из `Public` в `Private`, открывает правила Windows Defender Firewall строго для `Profile = Private` для **TCP 4443** (единый HTTPS/WSS шлюз), **UDP 5353** (mDNS discovery) и **UDP 4101** (LAN beacon), жёстко блокирует входящий **TCP 5432/5438** (PostgreSQL слушает только `127.0.0.1`), идемпотентно импортирует `ca-cert.pem` в `Cert:\LocalMachine\Root` (с fallback в `CurrentUser\Root`) и добавляет исключения Windows Defender для `pgdata`, `media-vault`, `postgres.exe` и `DenteCRM`.

---

## 🗂️ Структура пакета `installer/windows/`

| Файл | Описание |
| :--- | :--- |
| `DenteSetup.iss` | Полный сценарий сборщика **Inno Setup 6** для сборки `DenteSetup.exe`. Создает папки, настраивает сеть, выполняет preflight, регистрирует и запускает службу. |
| `DenteService.xml` | Дескриптор службы **WinSW v3.0 x64** (`DenteClinicServerSvc`): Session 0, автостарт (`delayedAutoStart=false`), запуск Fastify HTTPS `:4443` под `LocalSystem`, авто-рестарт при сбоях (progressive backoff 5s / 15s / 30s), ротация журналов по 10 МБ. |
| `db-preflight.ps1` | Скрипт предстартовой проверки PostgreSQL 18: очистка мертвого `postmaster.pid` после блэкаутов, принудительный `listen_addresses = '127.0.0.1'`, обнаружение конфликта порта 5432 и переключение на 5438, инициализация кластера `initdb`. |
| `Setup-DenteLanNetwork.ps1` | Конфигурация локальной сети клиники: перевод физических адаптеров Public -> Private, Firewall правила (HTTPS `:4443`, UDP `:4101`, UDP `:5353`, блок `:5432`), импорт Root CA и исключения Windows Defender. |
| `lan-tls-bootstrap.mjs` | Чистый Node.js генератор `Local Root CA` и Auto-SAN Leaf сертификата (`lan-tls/`) для работы `https://dente.local:4443` без `openssl.exe` (копируется standalone в `{app}\scripts` через `DenteSetup.iss:97`; X.690 `derInt` + `serial > 0` — `263b1bab8b`, паритет с `installer/shared/lan-tls-bootstrap.mjs` закреплён в `crossOsInstallerParity08V.test.ts` — `c0522137a6`; открыт хвост устойчивости `:310,328,376` в работе `ac0df818`). |
| `service-bootstrap.mjs` | Node.js оркестратор службы: генерирует/обновляет TLS, выполняет preflight, запускает Fastify HTTPS `:4443`, SPA веб-клиент и watchdog авто-восстановления PG18. |
| `service-runner.cmd` | Пакетный файл прямого запуска службы для отладки и ручного запуска. |
| `open-dente.cmd` | Ярлык быстрого открытия веб-интерфейса `https://localhost:4443` в браузере по умолчанию. |
| `manage-service.cmd` | Интерактивная консоль администратора клиники (статус службы, старт, стоп, рестарт, просмотр логов). |
| `DenteTray.ps1` | Фоновый индикатор системного трея Windows: периодический опрос здоровья сервера, всплывающие уведомления, контекстное меню быстрого доступа. |
| `DenteTray.vbs` | Невидимый лаунчер трея без всплывающего окна командной строки при входе в Windows. |
| `build-installer.ps1` | Скрипт автоматизированной компиляции инсталлятора через Inno Setup 6 (`ISCC.exe`). |

---

## 🏛️ Размещение данных в ОС Windows

- **Программные бинарники**: `C:\Program Files\DenteCRM` (или `C:\Program Files (x86)\DenteCRM`)
  - `bin\node\` — портативный Node.js LTS
  - `bin\postgres\` — портативный PostgreSQL 18
  - `bin\winsw\` — `DenteService.exe` + `DenteService.xml`
  - `server\` — скомпилированный бэкенд Fastify API (`dist/`)
  - `web\` — собранный SPA интерфейс React 19 (`dist/`)
  - `scripts\` — служебные сценарии управления и восстановления
- **Медицинские и финансовые данные (Persistent Data)**: `C:\ProgramData\DenteCRM`
  - `lan-tls\` — `ca-cert.pem`, `ca-key.pem`, `leaf-cert.pem`, `leaf-key.pem` (HTTPS `:4443`)
  - `pgdata\` / `data\pg18\` — кластер базы данных PostgreSQL 18 (строго `127.0.0.1`)
  - `media-vault\` / `data\storage\` — рентген-снимки, фотопротокол, КТ DICOM, PDF документов
  - `warm-standby\` — резервная реплика для ПК-2
  - `backups\` — автоматические ежедневные резервные копии БД (`DENTETB2`)
  - `logs\` — журналы службы WinSW (`DenteClinicServerSvc`), сервера Fastify и базы данных
  - `dente.env` — файл переменных окружения клиники

> **Безопасность медицинских данных при деинсталляции**: При удалении программы через панель управления деинсталлятор Inno Setup в явном виде запрашивает подтверждение сохранения данных (`ProgramData\DenteCRM\data`), предотвращая случайную потерю медицинских карт пациентов.

---

## 🚀 Сборка дистрибутива `DenteSetup.exe`

1. Соберите артефакты проекта:
   ```powershell
   npm run build
   ```
2. Запустите скрипт сборки инсталлятора:
   ```powershell
   powershell -ExecutionPolicy Bypass -File installer\windows\build-installer.ps1
   ```
3. Готовый установщик сохраняется в:
   `dist\installer\DenteSetup.exe`
