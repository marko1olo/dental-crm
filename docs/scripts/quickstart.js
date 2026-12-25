/**
 * DENTE Dental CRM — Quickstart Engine & Interactive Terminal Tabs
 * Local Dev / macOS / Windows / CLI / Docker Tabs • Copy Snippet Feedback
 */

(function () {
  'use strict';

  var CLI_OUTPUTS = {
    'doctor': [
      '# Пример вывода команды npm run dente:doctor',
      '========================================================================',
      '  DENTE Dental CRM — Environment Diagnostic Doctor',
      '========================================================================',
      '  <span class="out-ok">[OK]</span>    OS Platform             : Linux / macOS / Windows (x64/arm64)',
      '  <span class="out-ok">[OK]</span>    Node.js Engine          : Node.js &gt;= 22 required',
      '  <span class="out-ok">[OK]</span>    Port 4000 (API/Web)     : Available (Ready to bind)',
      '  <span class="out-ok">[OK]</span>    Port 4100 (WS Broker)   : Available (Ready to bind)',
      '  <span class="out-ok">[OK]</span>    PostgreSQL Ports        : 5432 (Default PostgreSQL Listening)',
      '  <span class="out-ok">[OK]</span>    LAN Network IP          : 192.168.1.100 (example LAN address)',
      '  <span class="out-ok">[OK]</span>    Database Connection     : PostgreSQL 18 ready',
      '------------------------------------------------------------------------',
      '<span class="out-cyan">Sample output — actual checks depend on your local machine.</span>'
    ].join('\n'),

    'preflight': [
      '# Пример вывода команды npm run dente:preflight',
      '========================================================================',
      '  DENTE Dental CRM — Preflight &amp; Cluster Arbitration Engine',
      '========================================================================',
      '  <span class="out-ok">[OK]</span>    Crash Recovery (PID)    : Clean shutdown state verified (no postmaster.pid lock)',
      '  <span class="out-ok">[OK]</span>    DB Port Arbitration     : Port 5432 active and responding (PostgreSQL Default)',
      '  <span class="out-ok">[OK]</span>    Schema Migrations       : 39 SQL migrations on disk (0000..0356)',
      '------------------------------------------------------------------------',
      '  <span class="out-cyan">[OK] Sample preflight output. Actual migration state is read from disk and DB.</span>'
    ].join('\n'),

    'info': [
      '# Пример вывода команды npm run dente:info',
      '========================================================================',
      '  DENTE Dental CRM — Instant Tablet &amp; Network Access Cockpit',
      '========================================================================',
      '  Local Access   : http://localhost:4000',
      '  Tablet Access  : http://&lt;your-lan-ip&gt;:4000',
      '  Dev Frontend   : http://127.0.0.1:5173 (API proxy -&gt; 127.0.0.1:4100)',
      '------------------------------------------------------------------------',
      '  Actual command prints a scannable QR code for your clinic LAN IP.'
    ].join('\n')
  };

  function initModuleTabs() {
    var tabs = document.querySelectorAll('.mod-tab-btn');
    var panels = document.querySelectorAll('.module-panel');

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var targetId = tab.getAttribute('data-tab');
        tabs.forEach(function (t) {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        panels.forEach(function (p) { p.classList.remove('active'); });

        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');
        var targetPanel = document.getElementById(targetId);
        if (targetPanel) targetPanel.classList.add('active');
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
          termOutput.innerHTML = CLI_OUTPUTS[cmd];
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
