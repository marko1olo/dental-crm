/**
 * DENTE Dental CRM — Quickstart Engine & Interactive Terminal Tabs
 * Local Dev / macOS / Windows / CLI / Docker Tabs • Copy Snippet Feedback
 * Safe DOM Rendering (Zero innerHTML)
 */

(function () {
  'use strict';

  var CLI_OUTPUTS = {
    'doctor': [
      { text: '# Пример вывода команды npm run dente:doctor' },
      { text: '========================================================================' },
      { text: '  DENTE Dental CRM — Environment Diagnostic Doctor' },
      { text: '========================================================================' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    OS Platform             : Linux / macOS / Windows (x64/arm64)' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    Node.js Engine          : Node.js >= 22 required (CI: Node 24)' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    Port 4100 (Fastify API) : Available (Ready to bind)' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    Port 5173 (Vite Dev UI) : Available (Ready to bind)' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    PostgreSQL 18           : 127.0.0.1:5432 listening' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    LAN Warm Standby        : dente.local:4443 TLS ready' },
      { text: '------------------------------------------------------------------------' },
      { badge: 'Пример вывода — фактические проверки зависят от локальной машины.', badgeClass: 'out-cyan' }
    ],

    'preflight': [
      { text: '# Пример вывода команды npm run dente:preflight' },
      { text: '========================================================================' },
      { text: '  DENTE Dental CRM — Preflight & Database Integrity Check' },
      { text: '========================================================================' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    Crash Recovery (PID)    : Чистый старт (без блокировки postmaster.pid)' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    PostgreSQL 18 Role      : NOSUPERUSER NOBYPASSRLS (FORCE RLS активен)' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    Schema Migrations       : 349 SQL-миграций (0000..0364: 47 активных + 302 в архиве), 0 drift' },
      { prefix: '  ', badge: '[OK]', badgeClass: 'out-ok', text: '    OpenAPI 3.1 Contract    : 1 598 операций / 1 389 путей' },
      { text: '------------------------------------------------------------------------' },
      { prefix: '  ', badge: '[OK] Пример префлайт-проверки. Реальный статус читается из диска и PG18.', badgeClass: 'out-cyan' }
    ],

    'info': [
      { text: '# Пример вывода команды npm run dente:info' },
      { text: '========================================================================' },
      { text: '  DENTE Dental CRM — Tablet & Local Network Access' },
      { text: '========================================================================' },
      { text: '  Local Server   : http://127.0.0.1:4100 (API) / http://127.0.0.1:5173 (Web)' },
      { text: '  Clinic LAN     : https://dente.local:4443 (TLS Warm Standby)' },
      { text: '  Product Site   : http://127.0.0.1:4321 (@dental/website, 93 SSG HTML / 47 маршрутов)' },
      { text: '------------------------------------------------------------------------' },
      { text: '  Реальная команда печатает QR-код с LAN-адресом для планшетов в кабинетах.' }
    ]
  };

  function renderCliOutput(container, lines) {
    if (!container || !Array.isArray(lines)) return;
    var frag = document.createDocumentFragment();
    lines.forEach(function (line, idx) {
      if (idx > 0) frag.appendChild(document.createTextNode('\n'));
      if (line.prefix) frag.appendChild(document.createTextNode(line.prefix));
      if (line.badge) {
        var span = document.createElement('span');
        if (line.badgeClass) span.className = line.badgeClass;
        span.textContent = line.badge;
        frag.appendChild(span);
      }
      if (line.text) frag.appendChild(document.createTextNode(line.text));
    });
    container.replaceChildren(frag);
  }

  function activateModuleTab(targetId) {
    var tabs = document.querySelectorAll('.mod-tab-btn');
    var panels = document.querySelectorAll('.module-panel');

    tabs.forEach(function (t) {
      var isTarget = t.getAttribute('data-tab') === targetId;
      t.classList.toggle('active', isTarget);
      t.setAttribute('aria-selected', isTarget ? 'true' : 'false');
    });
    panels.forEach(function (p) {
      p.classList.toggle('active', p.id === targetId);
    });
  }

  window.activateDenteModuleTab = activateModuleTab;

  function initModuleTabs() {
    var tabs = document.querySelectorAll('.mod-tab-btn');
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        activateModuleTab(tab.getAttribute('data-tab'));
      });
    });
  }

  function initInstallTabs() {
    var tabs = document.querySelectorAll('.install-tab-btn');
    var panes = document.querySelectorAll('.install-pane');

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var targetId = tab.getAttribute('data-target');
        tabs.forEach(function (t) {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        panes.forEach(function (p) { p.classList.remove('active'); });

        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');
        var targetPane = document.getElementById(targetId);
        if (targetPane) targetPane.classList.add('active');
      });
    });
  }

  function initCliButtons() {
    var cliBtns = document.querySelectorAll('.cli-sub-btn');
    var termOutput = document.getElementById('cliTerminalOutput');
    var termCmd = document.getElementById('cliTerminalCmd');

    cliBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cmd = btn.getAttribute('data-cmd');
        cliBtns.forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');

        if (termCmd) termCmd.textContent = 'npm run dente:' + cmd;
        if (termOutput && CLI_OUTPUTS[cmd]) {
          renderCliOutput(termOutput, CLI_OUTPUTS[cmd]);
        }
      });
    });
  }

  function initCopyButtons() {
    var copyBtns = document.querySelectorAll('.cmd-copy-btn');
    copyBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var codeEl = btn.closest('.cmd-line')?.querySelector('.cmd-code');
        if (!codeEl) return;

        var text = codeEl.textContent.trim();
        var original = btn.textContent;
        function showCopied() {
          btn.textContent = 'Скопировано';
          btn.classList.remove('copy-error');
          btn.classList.add('copied');
          setTimeout(function () {
            btn.textContent = original;
            btn.classList.remove('copied');
          }, 2000);
        }
        function showCopyError() {
          btn.textContent = 'Выделите вручную';
          btn.classList.remove('copied');
          btn.classList.add('copy-error');
          setTimeout(function () {
            btn.textContent = original;
            btn.classList.remove('copy-error');
          }, 2500);
        }

        if (!navigator.clipboard || !navigator.clipboard.writeText) {
          showCopyError();
          return;
        }

        navigator.clipboard.writeText(text).then(showCopied).catch(function (err) {
          console.warn('Clipboard copy failed:', err);
          showCopyError();
        });
      });
    });
  }

  function initQuickstart() {
    initModuleTabs();
    initInstallTabs();
    initCliButtons();
    initCopyButtons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initQuickstart);
  } else {
    initQuickstart();
  }
})();
