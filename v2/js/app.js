(function (root) {
  'use strict';

  const NS = root.MOF_ST8C_V2;
  const {
    ALL_MNEMONICS,
    COND_CODES,
    DATA_DIRECTIVES,
    REG_REGEX,
    INSTRUCTION_DOCS,
    COND_DOCS,
    hex2,
    hex4,
    escapeHtml,
    assemble,
    MofSt8cV2Cpu,
    encodeInstruction,
    getFieldSegments,
    buildBinaryExport,
    DISPLAY_PALETTE_PRESETS,
    ColorDisplayDevice,
    GAMEPAD_BITS,
    KEY_TO_BIT,
    VirtualGamepad,
    SAMPLE_CATALOG,
    getSampleMeta,
    loadSampleSource
  } = NS;

  /* ========================================================================
     1. SYNTAX HIGHLIGHTING RENDERER (v2)
     ======================================================================== */
  function highlightLine(rawLine, labels, macros, hasError) {
    const commentIdx = rawLine.indexOf(';');
    const codePart = commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine;
    const commentPart = commentIdx >= 0 ? rawLine.slice(commentIdx) : '';

    let html = '';
    const tokenRe = /([ \t]+)|(,)|([A-Za-z_][A-Za-z0-9_]*:)|(#[^\s,]*)|(\.[A-Za-z]+)|((?:HI|LO)\(\s*[A-Za-z_][A-Za-z0-9_]*\s*\))|([+-]?(?:0[xX][0-9a-fA-F]+|0[bB][01]+|[0-9]+)(?=$|[\s,]))|([^\s,]+)/gi;
    let match;
    let isFirstCodeToken = true;

    while ((match = tokenRe.exec(codePart)) !== null) {
      const [, ws, comma, labelDef, hashTok, dotDir, hiloTok, numTok, wordTok] = match;
      if (ws) {
        html += ws;
      } else if (comma) {
        html += '<span class="tok-punct">,</span>';
      } else if (labelDef) {
        html += `<span class="tok-label">${escapeHtml(labelDef)}</span>`;
      } else if (hashTok) {
        const cls = hashTok.toLowerCase() === '#define' ? 'tok-directive' : 'tok-text';
        html += `<span class="${cls}">${escapeHtml(hashTok)}</span>`;
        isFirstCodeToken = false;
      } else if (dotDir) {
        const cls = DATA_DIRECTIVES.has(dotDir.toUpperCase()) ? 'tok-directive' : 'tok-text';
        html += `<span class="${cls}">${escapeHtml(dotDir)}</span>`;
        isFirstCodeToken = false;
      } else if (hiloTok) {
        html += `<span class="tok-macro">${escapeHtml(hiloTok)}</span>`;
        isFirstCodeToken = false;
      } else if (numTok) {
        html += `<span class="tok-num">${escapeHtml(numTok)}</span>`;
        isFirstCodeToken = false;
      } else if (wordTok) {
        const up = wordTok.toUpperCase();
        let cls = 'tok-text';
        if (isFirstCodeToken && ALL_MNEMONICS.has(up)) {
          cls = 'tok-mnemonic';
        } else if (REG_REGEX.test(wordTok)) {
          cls = 'tok-reg';
        } else if (COND_CODES.has(up)) {
          cls = 'tok-cond';
        } else if (macros.has(wordTok)) {
          cls = 'tok-macro';
        } else if (labels.has(wordTok)) {
          cls = 'tok-label';
        } else if (ALL_MNEMONICS.has(up)) {
          cls = 'tok-mnemonic';
        }
        html += `<span class="${cls}">${escapeHtml(wordTok)}</span>`;
        isFirstCodeToken = false;
      }
    }

    if (hasError && codePart.trim().length > 0) {
      html = `<span class="syn-err-span">${html}</span>`;
    }
    if (commentPart) {
      html += `<span class="tok-comment">${escapeHtml(commentPart)}</span>`;
    }
    return html || ' ';
  }

  /* ========================================================================
     2. APPLICATION STATE & DOM REFERENCES
     ======================================================================== */
  const cpu = new MofSt8cV2Cpu();
  const display = new ColorDisplayDevice();
  const gamepad = new VirtualGamepad();
  cpu.onOutPortWrite = (port, val, outPorts) => display.onOutPortWrite(port, val, outPorts);
  let asmResult = assemble('');
  let runState = 'ready';
  let rafId = null;
  let lastFrameTime = 0;
  let cycleBudget = 0;
  let clockHz = 10;
  let maxSpeed = false;
  let currentFileName = 'v2_features.asm';
  let perfSampleTime = 0;
  let perfSampleCycles = 0;
  let measuredHz = 0;
  let viewMemPage = 0;
  let followDP = false;

  const $ = (id) => document.getElementById(id);
  const editorTextarea = $('editorTextarea');
  const editorBackdrop = $('editorBackdrop');
  const editorGutter = $('editorGutter');
  const problemsList = $('problemsList');
  const cursorStatus = $('cursorStatus');
  const asmStatus = $('asmStatus');
  const acPopup = $('acPopup');
  const errorTooltip = $('errorTooltip');
  const errorTooltipTitle = $('errorTooltipTitle');
  const errorTooltipMsg = $('errorTooltipMsg');

  const btnRun = $('btnRun');
  const btnPause = $('btnPause');
  const btnStep = $('btnStep');
  const btnStop = $('btnStop');
  const btnReset = $('btnReset');
  const speedSlider = $('speedSlider');
  const speedInput = $('speedInput');
  const chkMaxSpeed = $('chkMaxSpeed');
  const statusPill = $('statusPill');
  const statusText = $('statusText');
  const perfInfo = $('perfInfo');

  const monPC = $('monPC');
  const monSP = $('monSP');
  const monDP = $('monDP');
  const monNextInstr = $('monNextInstr');
  const flagEls = {
    Z: $('flagZ'),
    C: $('flagC'),
    S: $('flagS'),
    V: $('flagV'),
    E: $('flagE')
  };
  const regGrid = $('regGrid');
  const inPortGrid = $('inPortGrid');
  const outPortGrid = $('outPortGrid');
  const memTable = $('memTable');
  const memAccessInfo = $('memAccessInfo');
  const inputMemPage = $('inputMemPage');
  const chkFollowDP = $('chkFollowDP');
  const stackList = $('stackList');
  const stackCountInfo = $('stackCountInfo');

  const errorModalOverlay = $('errorModalOverlay');
  const errorModalTitle = $('errorModalTitle');
  const errorModalBody = $('errorModalBody');
  const isaModalOverlay = $('isaModalOverlay');
  const exportModalOverlay = $('exportModalOverlay');
  const displaySettingsOverlay = $('displaySettingsOverlay');
  const workspaceEl = $('workspace');
  const displayCanvas = $('displayCanvas');
  const displayCtx = displayCanvas.getContext('2d', { alpha: false });
  let displayImageData = null;
  let displayImgU32 = null;
  let displayShowGrid = false;

  const exportState = {
    format: 'bin',
    endian: 'big',
    bitSep: 'field',
    includeComments: true,
    padEnabled: false,
    padWords: 256,
    padFill: 0x0000,
    activeTab: 'output',
    lastExport: null
  };

  const regCells = [];
  const inPortInputs = [];
  const outPortCells = [];
  const memCells = [];
  const memRowHeaders = [];

  /* ========================================================================
     3. INITIALIZE DOM GRIDS
     ======================================================================== */
  function buildSampleSelect() {
    const sel = $('sampleSelect');
    sel.innerHTML = '<option value="">サンプルを選択...</option>';
    for (const item of SAMPLE_CATALOG) {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.title;
      sel.appendChild(opt);
    }
  }

  function buildMonitorDOM() {
    regGrid.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const div = document.createElement('div');
      div.className = 'reg-cell' + (i === 0 ? ' zero-reg' : '');
      div.title = i === 0 ? 'R0: ゼロレジスタ (書き込み無効・常時00)' : `R${i}`;
      div.innerHTML = `<span class="reg-name">R${i}${i === 0 ? ' (0)' : ''}</span><span class="reg-val">00</span>`;
      regGrid.appendChild(div);
      regCells.push(div);
    }

    inPortGrid.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const div = document.createElement('div');
      div.className = 'port-cell';
      const mmioAddr = hex2(0xE0 + i);
      div.innerHTML = `<span class="port-id">0x${mmioAddr}</span>`;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.maxLength = 2;
      inp.value = '00';
      inp.className = 'port-input';
      inp.setAttribute('aria-label', `入力ポート IN[${i}] (0x${mmioAddr})`);
      inp.title = `MMIO 入力ポート IN[0x${i.toString(16).toUpperCase()}] (Page 0: 0x${mmioAddr})`;

      inp.addEventListener('input', () => {
        const clean = inp.value.trim();
        if (/^[0-9a-fA-F]{1,2}$/.test(clean)) {
          inp.classList.remove('invalid');
          cpu.setInPort(i, parseInt(clean, 16));
          if (viewMemPage === 0) renderMemoryPage();
        } else if (clean === '') {
          inp.classList.remove('invalid');
          cpu.setInPort(i, 0);
          if (viewMemPage === 0) renderMemoryPage();
        } else {
          inp.classList.add('invalid');
        }
      });
      inp.addEventListener('blur', () => {
        inp.classList.remove('invalid');
        inp.value = hex2(cpu.inPorts[i]);
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          cpu.setInPort(i, (cpu.inPorts[i] + 1) & 0xFF);
          inp.value = hex2(cpu.inPorts[i]);
          if (viewMemPage === 0) renderMemoryPage();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          cpu.setInPort(i, (cpu.inPorts[i] - 1) & 0xFF);
          inp.value = hex2(cpu.inPorts[i]);
          if (viewMemPage === 0) renderMemoryPage();
        } else if (e.key === 'Enter') {
          inp.blur();
        }
      });

      div.appendChild(inp);
      inPortGrid.appendChild(div);
      inPortInputs.push(inp);
    }

    outPortGrid.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const div = document.createElement('div');
      div.className = 'port-cell';
      const mmioAddr = hex2(0xF0 + i);
      div.title = `MMIO 出力ポート OUT[0x${i.toString(16).toUpperCase()}] (Page 0: 0x${mmioAddr})`;
      div.innerHTML = `<span class="port-id">0x${mmioAddr}</span><span class="port-val">00</span>`;
      outPortGrid.appendChild(div);
      outPortCells.push(div);
    }

    let thead = '<thead><tr><th>ADDR</th>';
    for (let c = 0; c < 16; c++) thead += `<th>+${c.toString(16).toUpperCase()}</th>`;
    thead += '</tr></thead>';
    let tbody = '<tbody>';
    for (let r = 0; r < 16; r++) {
      tbody += `<tr><td class="row-hdr" id="memRowHdr_${r}">0x00${(r * 16).toString(16).toUpperCase().padStart(2, '0')}</td>`;
      for (let c = 0; c < 16; c++) {
        const off = r * 16 + c;
        tbody += `<td id="memCell_${off}" class="dim">00</td>`;
      }
      tbody += '</tr>';
    }
    tbody += '</tbody>';
    memTable.innerHTML = thead + tbody;
    for (let r = 0; r < 16; r++) memRowHeaders.push($(`memRowHdr_${r}`));
    for (let o = 0; o < 256; o++) memCells.push($(`memCell_${o}`));
  }

  /* ========================================================================
     4. RENDERING: EDITOR, GUTTER, MONITORS
     ======================================================================== */
  function renderEditor() {
    const text = editorTextarea.value;
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const activeLine = asmResult.pcToLine.get(cpu.pc) || -1;

    const codeHtml = new Array(lines.length);
    const gutterHtml = new Array(lines.length);

    for (let i = 0; i < lines.length; i++) {
      const ln = i + 1;
      const pcAddr = asmResult.lineToPc.get(ln);
      const isExec = pcAddr !== undefined && asmResult.program.has(pcAddr);
      const hasAddr = pcAddr !== undefined;
      const isPc = ln === activeLine;
      const errs = asmResult.errorsByLine.get(ln);
      const hasErr = !!errs;

      let lineCls = 'code-line';
      if (isPc) lineCls += ' is-pc';
      if (hasErr) lineCls += ' has-error';

      codeHtml[i] = `<span class="${lineCls}">${highlightLine(lines[i], asmResult.labels, asmResult.macros, hasErr)}</span>`;

      let gCls = 'gutter-row';
      if (isExec) gCls += ' has-pc';
      if (isPc) gCls += ' is-pc';
      if (hasErr) gCls += ' has-error';

      const leftIcon = hasErr
        ? '<span class="gutter-err-dot" title="エラーあり">!</span>'
        : `<span class="gutter-pc-arrow">${isPc ? '▶' : ''}</span>`;
      const addrStr = hasAddr ? hex4(pcAddr) : '';
      const titleAttr = hasErr
        ? ''
        : (isExec ? `title="クリックでPCを 0x${hex4(pcAddr)} に設定"` : '');

      gutterHtml[i] = `<div class="${gCls}" data-line="${ln}" ${isExec ? `data-pc="${pcAddr}"` : ''} ${titleAttr}>${leftIcon}<span class="gutter-addr">${addrStr}</span><span class="gutter-ln">${ln}</span></div>`;
    }

    editorBackdrop.innerHTML = codeHtml.join('');
    editorGutter.innerHTML = gutterHtml.join('');
    syncEditorScroll();
    renderProblems();
  }

  function renderProblems() {
    const errs = asmResult.errors;
    asmStatus.textContent = `ワード数: ${asmResult.wordCount} (命令: ${asmResult.instrCount}) | エラー: ${errs.length}`;
    asmStatus.style.color = errs.length > 0 ? 'var(--danger)' : 'var(--text-muted)';

    if (errs.length === 0) {
      problemsList.classList.remove('has-items');
      problemsList.innerHTML = '';
      return;
    }

    problemsList.classList.add('has-items');
    problemsList.innerHTML = errs.map((e) =>
      `<div class="problem-row" data-jump-line="${e.line}">
        <span class="problem-ln">Ln ${e.line}</span>
        <span>${escapeHtml(e.message)}</span>
      </div>`
    ).join('');
  }

  function updatePcHighlightOnly() {
    const activeLine = asmResult.pcToLine.get(cpu.pc) || -1;
    const gRows = editorGutter.children;
    const cRows = editorBackdrop.children;
    for (let i = 0; i < gRows.length; i++) {
      const ln = i + 1;
      const isPc = ln === activeLine;
      const gRow = gRows[i];
      if (gRow.classList.contains('is-pc') !== isPc) {
        gRow.classList.toggle('is-pc', isPc);
        const arrow = gRow.querySelector('.gutter-pc-arrow');
        if (arrow) arrow.textContent = isPc ? '▶' : '';
      }
      if (cRows[i] && cRows[i].classList.contains('is-pc') !== isPc) {
        cRows[i].classList.toggle('is-pc', isPc);
      }
    }
  }

  function setViewMemPage(page) {
    viewMemPage = Math.max(0, Math.min(255, page & 0xFF));
    if (document.activeElement !== inputMemPage) {
      inputMemPage.value = hex2(viewMemPage);
    }
    document.querySelectorAll('[data-mem-page]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.memPage) === viewMemPage);
    });
    renderMemoryPage();
  }

  function renderMemoryPage() {
    const base = viewMemPage << 8;
    const pageHex = hex2(viewMemPage);
    for (let r = 0; r < 16; r++) {
      memRowHeaders[r].textContent = `0x${pageHex}${hex2(r * 16)}`;
    }
    for (let off = 0; off < 256; off++) {
      const addr = base | off;
      const val = (addr >= 0x00E0 && addr <= 0x00EF)
        ? cpu.inPorts[addr - 0x00E0]
        : (addr >= 0x00F0 && addr <= 0x00FF)
          ? cpu.outPorts[addr - 0x00F0]
          : cpu.mem[addr];
      const td = memCells[off];
      const txt = hex2(val);
      if (td.textContent !== txt) td.textContent = txt;
      const isW = addr === cpu.lastMemWrite;
      const isR = addr === cpu.lastMemRead;
      td.className = isW ? 'mem-written' : isR ? 'mem-read' : (val !== 0 ? 'nonzero' : 'dim');
      td.title = `MEM[0x${hex4(addr)}]`;
    }
  }

  function renderMonitors() {
    if (followDP && viewMemPage !== cpu.dp) {
      viewMemPage = cpu.dp;
      if (document.activeElement !== inputMemPage) inputMemPage.value = hex2(viewMemPage);
      document.querySelectorAll('[data-mem-page]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.memPage) === viewMemPage);
      });
    }

    monPC.textContent = `0x${hex4(cpu.pc)}`;
    monSP.textContent = `0x${cpu.sp.toString(16).toUpperCase().padStart(2, '0')}`;
    monDP.textContent = `0x${hex2(cpu.dp)}`;

    const nextInstr = asmResult.program.get(cpu.pc);
    monNextInstr.textContent = nextInstr ? nextInstr.text : '(HALT / 末尾)';

    for (const key of ['Z', 'C', 'S', 'V', 'E']) {
      const on = cpu.flags[key] === 1;
      const el = flagEls[key];
      el.classList.toggle('on', on);
      el.querySelector('.flag-val').textContent = on ? '1' : '0';
    }

    for (let i = 0; i < 16; i++) {
      const cell = regCells[i];
      cell.querySelector('.reg-val').textContent = hex2(cpu.regs[i]);
      cell.classList.toggle('changed', i === cpu.lastChangedReg);
    }

    for (let i = 0; i < 16; i++) {
      const cell = outPortCells[i];
      cell.querySelector('.port-val').textContent = hex2(cpu.outPorts[i]);
      cell.classList.toggle('changed', i === cpu.lastOutPort);
    }

    renderMemoryPage();

    if (cpu.lastMemWrite >= 0) {
      memAccessInfo.textContent = `書込: 0x${hex4(cpu.lastMemWrite)} = 0x${hex2(cpu.mem[cpu.lastMemWrite])}`;
    } else if (cpu.lastMemRead >= 0) {
      memAccessInfo.textContent = `読込: 0x${hex4(cpu.lastMemRead)} = 0x${hex2(cpu.mem[cpu.lastMemRead])}`;
    } else {
      memAccessInfo.textContent = '16進固定';
    }

    // Unified Stack (Page 01: 0x0100..0x01FF)
    const spHex = cpu.sp.toString(16).toUpperCase().padStart(2, '0');
    stackCountInfo.textContent = `0x${spHex} / 0x100`;
    if (cpu.sp === 0) {
      stackList.innerHTML = '<div class="stack-empty">統一スタックは空です (SP = 0x00)</div>';
    } else {
      let html = '';
      for (let idx = cpu.sp - 1; idx >= 0; idx--) {
        const isTop = idx === cpu.sp - 1;
        const addr = 0x0100 + idx;
        html += `<div class="stack-row${isTop ? ' top-frame' : ''}">
          <span class="stack-idx">[0x${hex4(addr)}]</span>
          <span class="stack-val">0x${hex2(cpu.mem[addr])}</span>
          ${isTop ? '<span class="stack-tag">TOP</span>' : ''}
        </div>`;
      }
      stackList.innerHTML = html;
    }

    if (runState === 'running' && maxSpeed && measuredHz > 0) {
      const rateStr = measuredHz >= 1000
        ? `${(measuredHz / 1000).toFixed(1)} kHz`
        : `${Math.round(measuredHz)} Hz`;
      perfInfo.textContent = `Cycles: ${cpu.cycles.toLocaleString()} (${rateStr})`;
    } else {
      perfInfo.textContent = `Cycles: ${cpu.cycles.toLocaleString()}`;
    }

    updatePcHighlightOnly();
    renderDisplay();
  }

  /* ========================================================================
     4B. 16-COLOR DISPLAY RENDERER & SETTINGS SYNC (v2 MMIO)
     ======================================================================== */
  const DISPLAY_CFG_KEY = 'mof_st8c_v2_display_cfg';

  function loadDisplaySettings() {
    try {
      const raw = localStorage.getItem(DISPLAY_CFG_KEY);
      if (!raw) return;
      const cfg = JSON.parse(raw);
      if (cfg.width && cfg.height) display.setSize(cfg.width, cfg.height);
      if ('portX' in cfg && 'portY' in cfg && 'portColor' in cfg) {
        display.setPorts(cfg.portX, cfg.portY, cfg.portColor);
      }
      if (Array.isArray(cfg.palette) && cfg.palette.length === 16) {
        display.setPalette(cfg.palette);
      }
      if (typeof cfg.open === 'boolean') {
        workspaceEl.classList.toggle('display-open', cfg.open);
        $('btnToggleDisplay').classList.toggle('toggle-active', cfg.open);
      }
    } catch { /* ignore invalid saved settings */ }
  }

  function saveDisplaySettings() {
    try {
      localStorage.setItem(DISPLAY_CFG_KEY, JSON.stringify({
        width: display.width,
        height: display.height,
        portX: display.portX,
        portY: display.portY,
        portColor: display.portColor,
        palette: display.palette,
        open: workspaceEl.classList.contains('display-open')
      }));
    } catch { /* ignore storage errors */ }
  }

  function buildDisplayDOM() {
    const portSelectIds = ['selDispPortX', 'selDispPortY', 'selDispPortC'];
    for (const id of portSelectIds) {
      const sel = $(id);
      let opts = '<option value="-1">未接続 (OFF)</option>';
      for (let p = 0; p < 16; p++) {
        opts += `<option value="${p}">MMIO 0x${hex2(0xF0 + p)} (OUT 0x${p.toString(16).toUpperCase()})</option>`;
      }
      sel.innerHTML = opts;
    }

    const palGrid = $('paletteEditorGrid');
    palGrid.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const hexId = i.toString(16).toUpperCase();
      const cell = document.createElement('div');
      cell.className = 'pal-edit-cell';
      cell.innerHTML = `
        <span class="pal-edit-idx">0x${hexId}</span>
        <input type="color" class="pal-edit-picker" data-pal-idx="${i}" value="${display.palette[i]}" aria-label="色コード 0x${hexId} カラーピッカー">
        <input type="text" class="pal-edit-hex" data-pal-hex="${i}" maxlength="7" value="${display.palette[i]}" aria-label="色コード 0x${hexId} HEX">
      `;
      palGrid.appendChild(cell);
    }

    const strip = $('displayPaletteStrip');
    strip.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const hexId = i.toString(16).toUpperCase();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-mini';
      btn.dataset.swatchIdx = String(i);
      btn.title = `色コード 0x${hexId}: ${display.palette[i]} (クリックで設定を開く)`;
      btn.innerHTML = `<span class="swatch-color" style="background:${display.palette[i]}"></span><span>0x${hexId}</span>`;
      strip.appendChild(btn);
    }

    syncDisplaySettingsUI();
  }

  function syncDisplaySettingsUI() {
    $('selDispPortX').value = String(display.portX);
    $('selDispPortY').value = String(display.portY);
    $('selDispPortC').value = String(display.portColor);
    $('inputDispWidth').value = String(display.width);
    $('inputDispHeight').value = String(display.height);

    const activePorts = [display.portX, display.portY, display.portColor].filter((p) => p >= 0);
    const hasDup = new Set(activePorts).size !== activePorts.length;
    $('dsetPortWarn').textContent = hasDup ? '⚠ 複数のピンに同じポート番号が割り当てられています' : '';

    for (let i = 0; i < 16; i++) {
      const col = display.palette[i];
      const picker = $('paletteEditorGrid').querySelector(`[data-pal-idx="${i}"]`);
      const hexInp = $('paletteEditorGrid').querySelector(`[data-pal-hex="${i}"]`);
      if (picker && picker.value.toUpperCase() !== col) picker.value = col;
      if (hexInp && document.activeElement !== hexInp) hexInp.value = col;
      const swatch = $('displayPaletteStrip').querySelector(`[data-swatch-idx="${i}"]`);
      if (swatch) {
        swatch.title = `色コード 0x${i.toString(16).toUpperCase()}: ${col} (クリックで設定を開く)`;
        swatch.querySelector('.swatch-color').style.background = col;
      }
    }

    const fmtPort = (p) => (p >= 0 ? `0x${hex2(0xF0 + p)}` : 'OFF');
    $('pinLabelX').textContent = `X ← ${fmtPort(display.portX)}`;
    $('pinLabelY').textContent = `Y ← ${fmtPort(display.portY)}`;
    $('pinLabelC').textContent = `C ← ${fmtPort(display.portColor)}`;
    $('displaySizeInfo').textContent = `${display.width}×${display.height}`;

    updateDisplayCanvasSizing();
  }

  function updateDisplayCanvasSizing() {
    const maxW = 268;
    const maxH = 268;
    const scale = Math.min(maxW / display.width, maxH / display.height);
    const cssW = Math.max(16, Math.round(display.width * scale));
    const cssH = Math.max(16, Math.round(display.height * scale));
    displayCanvas.style.width = `${cssW}px`;
    displayCanvas.style.height = `${cssH}px`;

    const gridEl = $('displayGridOverlay');
    if (displayShowGrid && display.width <= 64 && display.height <= 64) {
      gridEl.style.display = 'block';
      gridEl.style.backgroundSize = `${cssW / display.width}px ${cssH / display.height}px`;
      gridEl.style.backgroundImage =
        'linear-gradient(to right, rgba(255,255,255,0.18) 1px, transparent 1px), ' +
        'linear-gradient(to bottom, rgba(255,255,255,0.18) 1px, transparent 1px)';
    } else {
      gridEl.style.display = 'none';
    }
  }

  function renderDisplay() {
    const vx = display.portX >= 0 ? hex2(cpu.outPorts[display.portX]) : '--';
    const vy = display.portY >= 0 ? hex2(cpu.outPorts[display.portY]) : '--';
    const vc = display.portColor >= 0 ? hex2(cpu.outPorts[display.portColor]) : '--';
    $('pinValX').textContent = vx;
    $('pinValY').textContent = vy;
    $('pinValC').textContent = vc;

    $('pinChipX').classList.toggle('pulse', display.portX >= 0 && cpu.lastOutPort === display.portX);
    $('pinChipY').classList.toggle('pulse', display.portY >= 0 && cpu.lastOutPort === display.portY);
    $('pinChipC').classList.toggle('pulse', display.portColor >= 0 && cpu.lastOutPort === display.portColor);
    $('displayLastAction').textContent = display.lastAction;

    if (displayCanvas.width !== display.width || displayCanvas.height !== display.height) {
      displayCanvas.width = display.width;
      displayCanvas.height = display.height;
      displayImageData = displayCtx.createImageData(display.width, display.height);
      displayImgU32 = new Uint32Array(displayImageData.data.buffer);
      display.dirty = true;
      updateDisplayCanvasSizing();
    } else if (!displayImageData) {
      displayImageData = displayCtx.createImageData(display.width, display.height);
      displayImgU32 = new Uint32Array(displayImageData.data.buffer);
      display.dirty = true;
    }

    if (!display.dirty) return;
    display.dirty = false;

    const w = display.width;
    const h = display.height;
    const lut = display.paletteAbgr;
    const pix = display.frontPixels;
    let dst = 0;
    for (let y = 0; y < h; y++) {
      const row = y << 8;
      for (let x = 0; x < w; x++) {
        displayImgU32[dst++] = lut[pix[row | x] & 0x0F];
      }
    }
    displayCtx.putImageData(displayImageData, 0, 0);
  }

  /* ========================================================================
     5. EXECUTION LOOP & CONTROLS
     ======================================================================== */
  function setRunState(newState, labelOverride) {
    runState = newState;
    statusPill.className = 'status-pill ' + newState;
    const labels = {
      ready: 'READY',
      running: maxSpeed ? 'RUNNING (MAX)' : `RUNNING (${clockHz} Hz)`,
      paused: 'PAUSED',
      halted: 'HALTED',
      error: 'ERROR'
    };
    statusText.textContent = labelOverride || labels[newState] || newState.toUpperCase();

    const isRunning = newState === 'running';
    btnRun.disabled = isRunning;
    btnPause.disabled = !isRunning;
    btnStep.disabled = isRunning;
  }

  function stopAnimationLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function showErrorModal(title, items) {
    errorModalTitle.textContent = title;
    if (Array.isArray(items)) {
      errorModalBody.innerHTML = `<p style="margin:0 0 6px;">実行前に以下の記法エラーを修正してください（クリックで該当行へ移動）:</p>
        <ul class="err-popup-list">
          ${items.map((e) => `<li class="err-popup-item" data-jump-line="${e.line}"><strong>Ln ${e.line}:</strong> ${escapeHtml(e.message)}</li>`).join('')}
        </ul>`;
    } else {
      errorModalBody.innerHTML = `<div class="err-popup-item" style="cursor:default;">${escapeHtml(String(items))}</div>`;
    }
    errorModalOverlay.classList.add('open');
  }

  function closeErrorModal() {
    errorModalOverlay.classList.remove('open');
  }

  function ensureAssembledValid() {
    asmResult = assemble(editorTextarea.value);
    renderEditor();
    if (asmResult.errors.length > 0) {
      setRunState('error', `SYNTAX ERROR (${asmResult.errors.length})`);
      showErrorModal(`記法エラー (${asmResult.errors.length}件)`, asmResult.errors);
      return false;
    }
    return true;
  }

  function startExecution() {
    if (!ensureAssembledValid()) return;
    if (asmResult.instrCount === 0) {
      setRunState('halted', 'EMPTY PROGRAM');
      return;
    }
    cpu.halted = false;
    cpu.error = null;
    setRunState('running');

    const firstRes = cpu.step(asmResult);
    if (firstRes === 'halted') {
      setRunState('halted');
      renderMonitors();
      return;
    }
    if (firstRes === 'error') {
      setRunState('error', 'RUNTIME ERROR');
      renderMonitors();
      showErrorModal('実行時エラー', cpu.error);
      return;
    }
    renderMonitors();

    lastFrameTime = performance.now();
    perfSampleTime = lastFrameTime;
    perfSampleCycles = cpu.cycles;
    cycleBudget = 0;

    const tick = (now) => {
      if (runState !== 'running') return;
      const dt = Math.min(now - lastFrameTime, 100);
      lastFrameTime = now;

      let outcome = 'ok';
      if (maxSpeed) {
        const deadline = performance.now() + 12;
        while (performance.now() < deadline) {
          for (let batch = 0; batch < 1024; batch++) {
            outcome = cpu.step(asmResult);
            if (outcome !== 'ok') break;
          }
          if (outcome !== 'ok') break;
        }
        if (now - perfSampleTime >= 250) {
          measuredHz = ((cpu.cycles - perfSampleCycles) * 1000) / (now - perfSampleTime);
          perfSampleTime = now;
          perfSampleCycles = cpu.cycles;
        }
      } else {
        cycleBudget += (dt * clockHz) / 1000;
        const steps = Math.floor(cycleBudget);
        if (steps > 0) {
          cycleBudget -= steps;
          const cappedSteps = Math.min(steps, 5000);
          for (let i = 0; i < cappedSteps; i++) {
            outcome = cpu.step(asmResult);
            if (outcome !== 'ok') break;
          }
        }
      }

      if (outcome === 'halted') {
        stopAnimationLoop();
        setRunState('halted');
        renderMonitors();
        return;
      }
      if (outcome === 'error') {
        stopAnimationLoop();
        setRunState('error', 'RUNTIME ERROR');
        renderMonitors();
        showErrorModal('実行時エラー', cpu.error);
        return;
      }

      renderMonitors();
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  }

  function pauseExecution() {
    stopAnimationLoop();
    if (runState === 'running') {
      setRunState('paused');
      renderMonitors();
    }
  }

  function stepExecution() {
    stopAnimationLoop();
    if (!ensureAssembledValid()) return;
    cpu.halted = false;
    cpu.error = null;
    const outcome = cpu.step(asmResult);
    if (outcome === 'halted') {
      setRunState('halted');
    } else if (outcome === 'error') {
      setRunState('error', 'RUNTIME ERROR');
      showErrorModal('実行時エラー', cpu.error);
    } else {
      setRunState('paused');
    }
    renderMonitors();
    scrollActiveLineIntoView();
  }

  function stopExecution() {
    stopAnimationLoop();
    cpu.resetPC();
    setRunState('ready');
    renderMonitors();
  }

  function resetProcessor() {
    stopAnimationLoop();
    cpu.resetProcessor();
    display.clear(0);
    setRunState('ready');
    renderMonitors();
  }

  /* ========================================================================
     6. SPEED CONTROL
     ======================================================================== */
  const MIN_HZ = 0.5;
  const MAX_HZ = 10000;
  const LOG_MIN = Math.log(MIN_HZ);
  const LOG_MAX = Math.log(MAX_HZ);

  function sliderToHz(val) {
    const t = Number(val) / 1000;
    const raw = Math.exp(LOG_MIN + t * (LOG_MAX - LOG_MIN));
    if (raw < 10) return Math.round(raw * 2) / 2;
    if (raw < 100) return Math.round(raw);
    if (raw < 1000) return Math.round(raw / 10) * 10;
    return Math.round(raw / 100) * 100;
  }

  function hzToSlider(hz) {
    const clamped = Math.max(MIN_HZ, Math.min(MAX_HZ, hz));
    return Math.round(((Math.log(clamped) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 1000);
  }

  function setClockHz(hz) {
    const clamped = Math.max(MIN_HZ, Math.min(MAX_HZ, Number(hz) || MIN_HZ));
    clockHz = clamped;
    speedInput.value = String(clamped);
    speedSlider.value = String(hzToSlider(clamped));
    if (runState === 'running' && !maxSpeed) {
      statusText.textContent = `RUNNING (${clockHz} Hz)`;
    }
  }

  /* ========================================================================
     7. VSCODE-LIKE AUTOCOMPLETE & EDITOR INTERACTIONS
     ======================================================================== */
  let acItems = [];
  let acIndex = 0;
  let acReplaceStart = 0;
  let acReplaceEnd = 0;

  function syncEditorScroll() {
    editorBackdrop.scrollTop = editorTextarea.scrollTop;
    editorBackdrop.scrollLeft = editorTextarea.scrollLeft;
    editorGutter.scrollTop = editorTextarea.scrollTop;
  }

  function updateCursorStatus() {
    const pos = editorTextarea.selectionStart;
    const before = editorTextarea.value.slice(0, pos);
    const lines = before.split('\n');
    cursorStatus.textContent = `Ln ${lines.length}, Col ${lines[lines.length - 1].length + 1}`;
  }

  function jumpToLine(lineNum) {
    const lines = editorTextarea.value.split('\n');
    const target = Math.max(1, Math.min(lines.length, lineNum));
    let offset = 0;
    for (let i = 0; i < target - 1; i++) offset += lines[i].length + 1;
    editorTextarea.focus();
    editorTextarea.setSelectionRange(offset, offset);
    editorTextarea.scrollTop = Math.max(0, (target - 5) * 21);
    syncEditorScroll();
    updateCursorStatus();
  }

  function scrollActiveLineIntoView() {
    const activeLine = asmResult.pcToLine.get(cpu.pc);
    if (!activeLine) return;
    const top = (activeLine - 1) * 21;
    const viewTop = editorTextarea.scrollTop;
    const viewBottom = viewTop + editorTextarea.clientHeight - 42;
    if (top < viewTop || top > viewBottom) {
      editorTextarea.scrollTop = Math.max(0, top - editorTextarea.clientHeight / 3);
      syncEditorScroll();
    }
  }

  function getCaretScreenCoords() {
    const pos = editorTextarea.selectionStart;
    const before = editorTextarea.value.slice(0, pos);
    const lines = before.split('\n');
    const lineIdx = lines.length - 1;
    const colText = lines[lineIdx];

    const style = getComputedStyle(editorTextarea);
    const canvas = getCaretScreenCoords._canvas || (getCaretScreenCoords._canvas = document.createElement('canvas'));
    const ctx = canvas.getContext('2d');
    ctx.font = `${style.fontSize} ${style.fontFamily}`;
    const textWidth = ctx.measureText(colText.replace(/\t/g, '    ')).width;

    const rect = editorTextarea.getBoundingClientRect();
    return {
      x: rect.left + 12 + textWidth - editorTextarea.scrollLeft,
      y: rect.top + 8 + (lineIdx + 1) * 21 - editorTextarea.scrollTop
    };
  }

  function buildCompletions(forceShow) {
    const pos = editorTextarea.selectionStart;
    if (pos !== editorTextarea.selectionEnd) { closeAutocomplete(); return; }

    const val = editorTextarea.value;
    const lineStart = val.lastIndexOf('\n', pos - 1) + 1;
    const linePrefix = val.slice(lineStart, pos);
    if (linePrefix.includes(';')) { closeAutocomplete(); return; }

    const m = /([#.A-Za-z0-9_]*)$/.exec(linePrefix);
    const word = m ? m[1] : '';
    if (!forceShow && word.length === 0) { closeAutocomplete(); return; }

    const beforeWord = linePrefix.slice(0, linePrefix.length - word.length).replace(/^\s*([A-Za-z_][A-Za-z0-9_]*:\s*)*/, '').trim();
    const isStartOfInstr = beforeWord.length === 0;
    const firstTok = beforeWord.split(/[\s,]+/)[0]?.toUpperCase() || '';

    const candidates = [];
    if (isStartOfInstr) {
      candidates.push({ label: '#define', insert: '#define ', kind: 'DIR', detail: 'プリプロセスマクロ定義' });
      candidates.push({ label: '.dw', insert: '.dw ', kind: 'DIR', detail: '16bit ROM定数ワード定義' });
      candidates.push({ label: '.db', insert: '.db ', kind: 'DIR', detail: '8bit ROM定数バイト定義 (2Bパック)' });
      for (const d of INSTRUCTION_DOCS) {
        candidates.push({
          label: d.name,
          insert: d.name + (d.name === 'NOP' || d.name === 'RET' || d.name === 'HLT' ? '' : ' '),
          kind: 'OP',
          detail: `${d.sig} — ${d.desc}`
        });
      }
    } else {
      if (firstTok === 'BR' || firstTok === 'SKP') {
        for (const c of COND_DOCS) {
          candidates.push({ label: c.name, insert: c.name, kind: 'CND', detail: c.desc });
        }
      }
      if (firstTok === 'BR' || firstTok === 'JMP' || firstTok === 'CAL') {
        for (const lbl of asmResult.labels.keys()) {
          candidates.push({ label: lbl, insert: lbl, kind: 'LBL', detail: `ラベル (PC=0x${hex4(asmResult.labels.get(lbl))})` });
        }
      }
      if (firstTok === 'LDI') {
        for (const lbl of asmResult.labels.keys()) {
          candidates.push({ label: `HI(${lbl})`, insert: `HI(${lbl})`, kind: 'ADR', detail: `上位8bit (0x${hex2((asmResult.labels.get(lbl) >>> 8) & 0xFF)})` });
          candidates.push({ label: `LO(${lbl})`, insert: `LO(${lbl})`, kind: 'ADR', detail: `下位8bit (0x${hex2(asmResult.labels.get(lbl) & 0xFF)})` });
        }
      }
      for (const [mName, mVal] of asmResult.macros.entries()) {
        candidates.push({ label: mName, insert: mName, kind: 'MAC', detail: `= ${mVal}` });
      }
      for (let i = 0; i < 16; i++) {
        candidates.push({
          label: `R${i}`,
          insert: `R${i}`,
          kind: 'REG',
          detail: i === 0 ? 'ゼロレジスタ (常時 0x00)' : `汎用レジスタ ${i}`
        });
      }
    }

    const q = word.toLowerCase();
    const filtered = candidates.filter((c) => !q || (c.label.toLowerCase().startsWith(q) && c.label.toLowerCase() !== q));
    if (filtered.length === 0) { closeAutocomplete(); return; }

    acItems = filtered.slice(0, 14);
    acIndex = 0;
    acReplaceStart = pos - word.length;
    acReplaceEnd = pos;
    renderAutocomplete();
  }

  function renderAutocomplete() {
    acPopup.innerHTML = acItems.map((item, i) =>
      `<div class="ac-item${i === acIndex ? ' selected' : ''}" data-ac-idx="${i}" role="option">
        <span class="ac-left">
          <span class="ac-kind">${item.kind}</span>
          <span class="ac-label">${escapeHtml(item.label)}</span>
        </span>
        <span class="ac-detail">${escapeHtml(item.detail)}</span>
      </div>`
    ).join('');

    const coords = getCaretScreenCoords();
    acPopup.classList.add('open');
    const popW = acPopup.offsetWidth || 300;
    const popH = acPopup.offsetHeight || 200;
    const left = Math.min(coords.x, window.innerWidth - popW - 12);
    const top = (coords.y + popH > window.innerHeight - 12) ? Math.max(8, coords.y - popH - 22) : coords.y;
    acPopup.style.left = `${Math.max(8, left)}px`;
    acPopup.style.top = `${top}px`;
  }

  function closeAutocomplete() {
    acPopup.classList.remove('open');
    acItems = [];
    acIndex = 0;
  }

  function acceptAutocomplete(index) {
    const item = acItems[index];
    if (!item) return;
    const val = editorTextarea.value;
    const nextVal = val.slice(0, acReplaceStart) + item.insert + val.slice(acReplaceEnd);
    const nextCaret = acReplaceStart + item.insert.length;
    editorTextarea.value = nextVal;
    editorTextarea.setSelectionRange(nextCaret, nextCaret);
    closeAutocomplete();
    handleCodeChanged();
  }

  let reassembleTimer = null;
  function handleCodeChanged() {
    if (runState === 'running') pauseExecution();
    updateCursorStatus();
    clearTimeout(reassembleTimer);
    reassembleTimer = setTimeout(() => {
      asmResult = assemble(editorTextarea.value);
      renderEditor();
      renderMonitors();
    }, 60);
  }

  function showHoverErrorTooltip(lineNum, clientX, clientY) {
    const errs = asmResult.errorsByLine.get(lineNum);
    if (!errs || errs.length === 0) {
      errorTooltip.classList.remove('open');
      return;
    }
    errorTooltipTitle.textContent = `記法エラー (Ln ${lineNum})`;
    errorTooltipMsg.innerHTML = errs.map((m) => `<div>• ${escapeHtml(m)}</div>`).join('');
    errorTooltip.classList.add('open');
    const w = errorTooltip.offsetWidth || 280;
    const h = errorTooltip.offsetHeight || 60;
    errorTooltip.style.left = `${Math.max(8, Math.min(clientX + 14, window.innerWidth - w - 12))}px`;
    errorTooltip.style.top = `${Math.max(8, Math.min(clientY + 14, window.innerHeight - h - 12))}px`;
  }

  /* ========================================================================
     8. SAMPLE LOADER
     ======================================================================== */
  async function loadSampleIntoEditor(sampleId, shouldReset = true) {
    const meta = getSampleMeta(sampleId);
    if (!meta) return;
    try {
      const code = await loadSampleSource(sampleId);
      if (shouldReset) resetProcessor();
      editorTextarea.value = code;
      currentFileName = meta.file.split('/').pop();
      if (meta.usesDisplay) {
        workspaceEl.classList.add('display-open');
        $('btnToggleDisplay').classList.add('toggle-active');
        if (meta.displaySize) {
          display.setSize(meta.displaySize, meta.displaySize);
          syncDisplaySettingsUI();
        }
        saveDisplaySettings();
      }
      if (meta.preferMaxSpeed) {
        maxSpeed = true;
        chkMaxSpeed.checked = true;
        speedSlider.disabled = true;
        speedInput.disabled = true;
      }
      asmResult = assemble(editorTextarea.value);
      renderEditor();
      renderMonitors();
      updateCursorStatus();
    } catch (err) {
      showErrorModal(
        'サンプル読み込みエラー',
        `${err.message}\nローカルHTTPサーバー経由またはGitHub Pagesから開くか、「📂 開く」ボタンで v2/samples/ 内の .asm ファイルを読み込んでください。`
      );
    }
  }

  /* ========================================================================
     9. EVENT WIRING
     ======================================================================== */
  function wireEvents() {
    editorTextarea.addEventListener('input', () => { handleCodeChanged(); buildCompletions(false); });
    editorTextarea.addEventListener('scroll', () => { syncEditorScroll(); closeAutocomplete(); });
    editorTextarea.addEventListener('click', () => { updateCursorStatus(); closeAutocomplete(); });
    editorTextarea.addEventListener('keyup', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { updateCursorStatus(); closeAutocomplete(); }
    });
    editorTextarea.addEventListener('blur', () => setTimeout(closeAutocomplete, 150));

    editorTextarea.addEventListener('keydown', (e) => {
      const acOpen = acPopup.classList.contains('open') && acItems.length > 0;
      if (acOpen) {
        if (e.key === 'ArrowDown') { e.preventDefault(); acIndex = (acIndex + 1) % acItems.length; renderAutocomplete(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); acIndex = (acIndex - 1 + acItems.length) % acItems.length; renderAutocomplete(); return; }
        if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); acceptAutocomplete(acIndex); return; }
        if (e.key === 'Escape') { e.preventDefault(); closeAutocomplete(); return; }
      }
      if (e.ctrlKey && e.code === 'Space') { e.preventDefault(); buildCompletions(true); return; }
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = editorTextarea.selectionStart;
        const end = editorTextarea.selectionEnd;
        const val = editorTextarea.value;
        editorTextarea.value = val.slice(0, start) + '    ' + val.slice(end);
        editorTextarea.setSelectionRange(start + 4, start + 4);
        handleCodeChanged();
      }
    });

    acPopup.addEventListener('mousedown', (e) => {
      const itemEl = e.target.closest('.ac-item');
      if (!itemEl) return;
      e.preventDefault();
      acceptAutocomplete(Number(itemEl.dataset.acIdx));
    });

    editorGutter.addEventListener('click', (e) => {
      const row = e.target.closest('.gutter-row');
      if (!row || row.dataset.pc === undefined) return;
      const targetPc = Number(row.dataset.pc);
      if (runState === 'running') pauseExecution();
      cpu.pc = targetPc & 0xFFFF;
      cpu.halted = false;
      cpu.error = null;
      if (runState === 'halted' || runState === 'error') setRunState('paused');
      renderMonitors();
    });

    editorGutter.addEventListener('mousemove', (e) => {
      const row = e.target.closest('.gutter-row');
      if (row && row.dataset.line) showHoverErrorTooltip(Number(row.dataset.line), e.clientX, e.clientY);
      else errorTooltip.classList.remove('open');
    });
    editorGutter.addEventListener('mouseleave', () => errorTooltip.classList.remove('open'));

    editorTextarea.addEventListener('mousemove', (e) => {
      const rect = editorTextarea.getBoundingClientRect();
      const ln = Math.floor((e.clientY - rect.top - 8 + editorTextarea.scrollTop) / 21) + 1;
      showHoverErrorTooltip(ln, e.clientX, e.clientY);
    });
    editorTextarea.addEventListener('mouseleave', () => errorTooltip.classList.remove('open'));

    problemsList.addEventListener('click', (e) => {
      const row = e.target.closest('[data-jump-line]');
      if (row) jumpToLine(Number(row.dataset.jumpLine));
    });
    errorModalBody.addEventListener('click', (e) => {
      const row = e.target.closest('[data-jump-line]');
      if (row) { closeErrorModal(); jumpToLine(Number(row.dataset.jumpLine)); }
    });

    // Data Memory page navigation
    inputMemPage.addEventListener('input', () => {
      const clean = inputMemPage.value.trim();
      if (/^[0-9a-fA-F]{1,2}$/.test(clean)) {
        followDP = false;
        chkFollowDP.checked = false;
        setViewMemPage(parseInt(clean, 16));
      }
    });
    inputMemPage.addEventListener('blur', () => {
      inputMemPage.value = hex2(viewMemPage);
    });
    document.querySelectorAll('[data-mem-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        followDP = false;
        chkFollowDP.checked = false;
        setViewMemPage(Number(btn.dataset.memPage));
      });
    });
    chkFollowDP.addEventListener('change', (e) => {
      followDP = e.target.checked;
      if (followDP) setViewMemPage(cpu.dp);
    });

    btnRun.addEventListener('click', startExecution);
    btnPause.addEventListener('click', pauseExecution);
    btnStep.addEventListener('click', stepExecution);
    btnStop.addEventListener('click', stopExecution);
    btnReset.addEventListener('click', resetProcessor);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'F5') { e.preventDefault(); if (runState !== 'running') startExecution(); }
      else if (e.key === 'F6') { e.preventDefault(); pauseExecution(); }
      else if (e.key === 'F10') { e.preventDefault(); if (runState !== 'running') stepExecution(); }
      else if (e.key === 'Escape') {
        closeErrorModal();
        isaModalOverlay.classList.remove('open');
        exportModalOverlay.classList.remove('open');
        displaySettingsOverlay.classList.remove('open');
      }
    });

    speedSlider.addEventListener('input', () => setClockHz(sliderToHz(speedSlider.value)));
    speedInput.addEventListener('change', () => setClockHz(speedInput.value));
    speedInput.addEventListener('input', () => {
      const v = Number(speedInput.value);
      if (!Number.isNaN(v) && v >= MIN_HZ && v <= MAX_HZ) {
        clockHz = v;
        speedSlider.value = String(hzToSlider(v));
        if (runState === 'running' && !maxSpeed) statusText.textContent = `RUNNING (${clockHz} Hz)`;
      }
    });
    chkMaxSpeed.addEventListener('change', () => {
      maxSpeed = chkMaxSpeed.checked;
      speedSlider.disabled = maxSpeed;
      speedInput.disabled = maxSpeed;
      if (runState === 'running') statusText.textContent = maxSpeed ? 'RUNNING (MAX)' : `RUNNING (${clockHz} Hz)`;
    });

    $('btnClearInPorts').addEventListener('click', () => {
      for (let i = 0; i < 16; i++) {
        cpu.setInPort(i, 0);
        inPortInputs[i].value = '00';
      }
      if (viewMemPage === 0) renderMemoryPage();
    });

    $('btnLoad').addEventListener('click', () => $('fileInput').click());
    $('fileInput').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      currentFileName = file.name;
      const reader = new FileReader();
      reader.onload = () => {
        stopExecution();
        editorTextarea.value = String(reader.result || '');
        asmResult = assemble(editorTextarea.value);
        renderEditor();
        renderMonitors();
        updateCursorStatus();
      };
      reader.readAsText(file, 'UTF-8');
      e.target.value = '';
    });

    $('btnSave').addEventListener('click', () => {
      const blob = new Blob([editorTextarea.value], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = currentFileName.endsWith('.asm') ? currentFileName : `${currentFileName}.asm`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    $('sampleSelect').addEventListener('change', (e) => {
      const key = e.target.value;
      e.target.value = '';
      e.target.blur();
      if (!key) return;
      loadSampleIntoEditor(key, true);
    });

    const themeSelect = $('themeSelect');
    const savedTheme = localStorage.getItem('mof_st8c_theme');
    if (savedTheme) {
      document.documentElement.setAttribute('data-theme', savedTheme);
      themeSelect.value = savedTheme;
    }
    themeSelect.addEventListener('change', () => {
      const th = themeSelect.value;
      document.documentElement.classList.add('theme-switching');
      document.documentElement.setAttribute('data-theme', th);
      localStorage.setItem('mof_st8c_theme', th);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.documentElement.classList.remove('theme-switching');
      }));
    });

    // Modals
    $('btnCloseErrorModal').addEventListener('click', closeErrorModal);
    $('btnOkErrorModal').addEventListener('click', closeErrorModal);
    errorModalOverlay.addEventListener('click', (e) => { if (e.target === errorModalOverlay) closeErrorModal(); });

    $('btnIsaRef').addEventListener('click', () => isaModalOverlay.classList.add('open'));
    $('btnCloseIsaModal').addEventListener('click', () => isaModalOverlay.classList.remove('open'));
    $('btnOkIsaModal').addEventListener('click', () => isaModalOverlay.classList.remove('open'));
    isaModalOverlay.addEventListener('click', (e) => { if (e.target === isaModalOverlay) isaModalOverlay.classList.remove('open'); });

    // Binary Export Dialog (v2)
    const getExportBaseName = () => currentFileName.replace(/\.(asm|s|txt|mof)$/i, '') || 'program_v2';
    const getExportFileName = () => exportState.format === 'bin'
      ? `${getExportBaseName()}.bin`
      : `${getExportBaseName()}_bin.txt`;

    const refreshExportModal = () => {
      const exp = buildBinaryExport(asmResult, exportState);
      exportState.lastExport = exp;

      $('optBinRow').style.display = exportState.format === 'bin' ? 'flex' : 'none';
      $('optTxtRow').style.display = exportState.format === 'bintxt' ? 'flex' : 'none';

      const padCtrl = $('padControls');
      padCtrl.style.opacity = exportState.padEnabled ? '1' : '0.45';
      padCtrl.style.pointerEvents = exportState.padEnabled ? 'auto' : 'none';

      const padDesc = exp.padCount > 0
        ? `パディング: +${exp.padCount.toLocaleString()} ワード (0x${hex4(exp.fillWord)})`
        : 'パディング: なし';
      $('exportSummaryText').innerHTML =
        `ワード数: <strong>${exp.wordCount.toLocaleString()}</strong> ／ 出力サイズ: <strong>${exp.totalWords.toLocaleString()}</strong> ワード (<strong>${exp.bytes.length.toLocaleString()}</strong> バイト) ／ ${padDesc}`;
      $('exportWarnText').textContent = exp.padWarn;
      $('exportFileNameLabel').textContent = `出力ファイル: ${getExportFileName()}`;

      $('btnCopyExport').textContent = exportState.format === 'bin' ? '📋 16進ダンプをコピー' : '📋 2進テキストをコピー';
      $('btnDownloadExport').disabled = exp.totalWords === 0;
      $('btnCopyExport').disabled = exp.totalWords === 0;

      $('exportOutputPreview').textContent = exportState.format === 'bin'
        ? exp.buildHexDump(512)
        : (exp.totalWords === 0 ? '(出力データなし: ワード数が0件です)' : exp.buildText(256));

      const tbody = $('exportFieldsBody');
      const maxRows = Math.min(exp.totalWords, 256);
      let rowsHtml = '';
      for (let pc = 0; pc < maxRows; pc++) {
        const isPad = pc >= exp.wordCount;
        const w = exp.words[pc];
        const op = isPad ? 'SYS' : exp.entries[pc].op;
        const subop = isPad ? exp.fillSubop : exp.entries[pc].subop;
        const txt = isPad ? exp.fillLabel : exp.entries[pc].text;
        const segs = getFieldSegments(w, op, subop)
          .map((s) => `<span class="bit-seg ${s.cls}" title="${s.name}">${s.bits}</span>`)
          .join('');
        rowsHtml += `<tr>
          <td>0x${hex4(pc)}</td>
          <td>${segs}</td>
          <td>0x${hex4(w)}</td>
          <td style="color:${isPad ? 'var(--text-muted)' : 'var(--text-main)'};">${escapeHtml(txt)}</td>
        </tr>`;
      }
      if (exp.totalWords > maxRows) {
        rowsHtml += `<tr><td colspan="4" style="color:var(--text-muted);text-align:center;">... 残り ${(exp.totalWords - maxRows).toLocaleString()} ワード省略</td></tr>`;
      }
      if (exp.totalWords === 0) {
        rowsHtml = '<tr><td colspan="4" style="color:var(--text-muted);text-align:center;">命令・データがありません</td></tr>';
      }
      tbody.innerHTML = rowsHtml;

      $('exportOutputPreview').style.display = exportState.activeTab === 'output' ? 'block' : 'none';
      $('exportFieldsPreview').style.display = exportState.activeTab === 'fields' ? 'block' : 'none';
    };

    const closeExportModal = () => exportModalOverlay.classList.remove('open');
    $('btnExportBin').addEventListener('click', () => {
      if (!ensureAssembledValid()) return;
      refreshExportModal();
      exportModalOverlay.classList.add('open');
    });
    $('btnCloseExportModal').addEventListener('click', closeExportModal);
    $('btnOkExportModal').addEventListener('click', closeExportModal);
    exportModalOverlay.addEventListener('click', (e) => { if (e.target === exportModalOverlay) closeExportModal(); });

    $('exportFormatGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-format]');
      if (!btn) return;
      exportState.format = btn.dataset.format;
      for (const b of $('exportFormatGroup').children) b.classList.toggle('active', b === btn);
      refreshExportModal();
    });
    $('exportEndianGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-endian]');
      if (!btn) return;
      exportState.endian = btn.dataset.endian;
      for (const b of $('exportEndianGroup').children) b.classList.toggle('active', b === btn);
      refreshExportModal();
    });
    $('exportBitSepGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sep]');
      if (!btn) return;
      exportState.bitSep = btn.dataset.sep;
      for (const b of $('exportBitSepGroup').children) b.classList.toggle('active', b === btn);
      refreshExportModal();
    });
    $('chkExportComments').addEventListener('change', (e) => { exportState.includeComments = e.target.checked; refreshExportModal(); });
    $('chkExportPad').addEventListener('change', (e) => { exportState.padEnabled = e.target.checked; refreshExportModal(); });
    $('inputPadWords').addEventListener('input', (e) => {
      const v = parseInt(e.target.value, 10);
      if (!Number.isNaN(v) && v >= 1) { exportState.padWords = Math.min(65536, v); refreshExportModal(); }
    });
    $('inputPadWords').addEventListener('blur', (e) => {
      const v = Math.max(1, Math.min(65536, parseInt(e.target.value, 10) || 256));
      exportState.padWords = v;
      e.target.value = String(v);
      refreshExportModal();
    });
    $('padControls').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pad-preset]');
      if (!btn) return;
      exportState.padWords = Number(btn.dataset.padPreset);
      $('inputPadWords').value = String(exportState.padWords);
      refreshExportModal();
    });
    $('selectPadFill').addEventListener('change', (e) => {
      exportState.padFill = parseInt(e.target.value, 16) & 0xFFFF;
      refreshExportModal();
    });
    $('exportTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tab]');
      if (!btn) return;
      exportState.activeTab = btn.dataset.tab;
      for (const b of $('exportTabs').children) b.classList.toggle('active', b === btn);
      refreshExportModal();
    });
    $('btnCopyExport').addEventListener('click', async () => {
      const exp = exportState.lastExport;
      if (!exp || exp.totalWords === 0) return;
      const textToCopy = exportState.format === 'bin' ? exp.buildHexDump() : exp.buildText();
      try { await navigator.clipboard.writeText(textToCopy); } catch {
        const ta = document.createElement('textarea');
        ta.value = textToCopy;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      const btn = $('btnCopyExport');
      const prev = btn.textContent;
      btn.textContent = '✓ コピーしました';
      setTimeout(() => { btn.textContent = prev; }, 1400);
    });
    $('btnDownloadExport').addEventListener('click', () => {
      const exp = exportState.lastExport;
      if (!exp || exp.totalWords === 0) return;
      const blob = exportState.format === 'bin'
        ? new Blob([exp.bytes], { type: 'application/octet-stream' })
        : new Blob([exp.buildText() + '\n'], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = getExportFileName();
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    // 16-Color Display Module & Settings Dialog (v2 MMIO)
    const setDisplayOpen = (open) => {
      workspaceEl.classList.toggle('display-open', open);
      $('btnToggleDisplay').classList.toggle('toggle-active', open);
      saveDisplaySettings();
      if (open) {
        updateDisplayCanvasSizing();
        renderDisplay();
      }
    };

    $('btnToggleDisplay').addEventListener('click', () => {
      setDisplayOpen(!workspaceEl.classList.contains('display-open'));
    });
    $('btnDisplayHide').addEventListener('click', () => setDisplayOpen(false));
    $('btnDisplayClear').addEventListener('click', () => {
      display.clear(0);
      renderDisplay();
    });

    const openDisplaySettings = () => {
      syncDisplaySettingsUI();
      displaySettingsOverlay.classList.add('open');
    };
    const closeDisplaySettings = () => displaySettingsOverlay.classList.remove('open');

    $('btnDisplaySettings').addEventListener('click', openDisplaySettings);
    $('btnCloseDisplaySettings').addEventListener('click', closeDisplaySettings);
    $('btnOkDisplaySettings').addEventListener('click', closeDisplaySettings);
    displaySettingsOverlay.addEventListener('click', (e) => {
      if (e.target === displaySettingsOverlay) closeDisplaySettings();
    });

    $('displayPaletteStrip').addEventListener('click', (e) => {
      if (e.target.closest('.swatch-mini')) openDisplaySettings();
    });

    $('chkDisplayGrid').addEventListener('change', (e) => {
      displayShowGrid = e.target.checked;
      updateDisplayCanvasSizing();
    });

    displayCanvas.addEventListener('mousemove', (e) => {
      const rect = displayCanvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = Math.min(display.width - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * display.width)));
      const y = Math.min(display.height - 1, Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * display.height)));
      const c = display.getPixel(x, y);
      $('displayHoverInfo').textContent = `(${hex2(x)},${hex2(y)}) C:0x${c.toString(16).toUpperCase()}`;
    });
    displayCanvas.addEventListener('mouseleave', () => {
      $('displayHoverInfo').textContent = 'Hover: ---';
    });

    const handlePortChange = () => {
      display.setPorts(
        Number($('selDispPortX').value),
        Number($('selDispPortY').value),
        Number($('selDispPortC').value)
      );
      syncDisplaySettingsUI();
      saveDisplaySettings();
      renderDisplay();
    };
    $('selDispPortX').addEventListener('change', handlePortChange);
    $('selDispPortY').addEventListener('change', handlePortChange);
    $('selDispPortC').addEventListener('change', handlePortChange);

    const handleSizeChange = (clampInput) => {
      const wRaw = parseInt($('inputDispWidth').value, 10);
      const hRaw = parseInt($('inputDispHeight').value, 10);
      if (!Number.isNaN(wRaw) && !Number.isNaN(hRaw)) {
        display.setSize(wRaw, hRaw);
        if (clampInput) {
          $('inputDispWidth').value = String(display.width);
          $('inputDispHeight').value = String(display.height);
        }
        syncDisplaySettingsUI();
        saveDisplaySettings();
        renderDisplay();
      }
    };
    $('inputDispWidth').addEventListener('input', () => handleSizeChange(false));
    $('inputDispHeight').addEventListener('input', () => handleSizeChange(false));
    $('inputDispWidth').addEventListener('blur', () => handleSizeChange(true));
    $('inputDispHeight').addEventListener('blur', () => handleSizeChange(true));

    displaySettingsOverlay.addEventListener('click', (e) => {
      const sizeBtn = e.target.closest('[data-dsize]');
      if (sizeBtn) {
        const s = Number(sizeBtn.dataset.dsize);
        display.setSize(s, s);
        syncDisplaySettingsUI();
        saveDisplaySettings();
        renderDisplay();
        return;
      }
      const palBtn = e.target.closest('[data-pal-preset]');
      if (palBtn) {
        const preset = DISPLAY_PALETTE_PRESETS[palBtn.dataset.palPreset];
        if (preset) {
          display.setPalette(preset);
          syncDisplaySettingsUI();
          saveDisplaySettings();
          renderDisplay();
        }
      }
    });

    $('paletteEditorGrid').addEventListener('input', (e) => {
      const picker = e.target.closest('[data-pal-idx]');
      if (picker) {
        const idx = Number(picker.dataset.palIdx);
        if (display.setPaletteColor(idx, picker.value)) {
          syncDisplaySettingsUI();
          saveDisplaySettings();
          renderDisplay();
        }
        return;
      }
      const hexInp = e.target.closest('[data-pal-hex]');
      if (hexInp) {
        const idx = Number(hexInp.dataset.palHex);
        let val = hexInp.value.trim();
        if (/^[0-9a-fA-F]{6}$/.test(val)) val = '#' + val;
        if (display.setPaletteColor(idx, val)) {
          hexInp.classList.remove('invalid');
          syncDisplaySettingsUI();
          saveDisplaySettings();
          renderDisplay();
        }
      }
    });
    $('paletteEditorGrid').addEventListener('blur', (e) => {
      const hexInp = e.target.closest('[data-pal-hex]');
      if (hexInp) {
        const idx = Number(hexInp.dataset.palHex);
        hexInp.value = display.palette[idx];
      }
    }, true);

    // Virtual NES-style Controller
    const selGpPort = $('selGamepadPort');
    let gpOpts = '<option value="-1">OFF</option>';
    for (let p = 0; p < 16; p++) {
      gpOpts += `<option value="${p}">IN 0x${hex2(0xE0 + p)}</option>`;
    }
    selGpPort.innerHTML = gpOpts;
    selGpPort.value = String(gamepad.port);

    const renderGamepadUI = () => {
      $('gamepadStateHex').textContent = `0x${hex2(gamepad.state)}`;
      document.querySelectorAll('[data-gp-bit]').forEach((btn) => {
        const bit = Number(btn.dataset.gpBit);
        btn.classList.toggle('pressed', (gamepad.state & bit) !== 0);
      });
    };

    gamepad.onChange = (port, state) => {
      if (port >= 0 && port <= 15) {
        cpu.setInPort(port, state);
        if (inPortInputs[port] && document.activeElement !== inPortInputs[port]) {
          inPortInputs[port].value = hex2(state);
        }
        if (viewMemPage === 0) renderMemoryPage();
      }
      renderGamepadUI();
    };

    selGpPort.addEventListener('change', () => {
      gamepad.setPort(Number(selGpPort.value));
      selGpPort.blur();
    });
    $('chkGamepadKeys').addEventListener('change', (e) => {
      gamepad.keyboardEnabled = e.target.checked;
      if (!gamepad.keyboardEnabled) gamepad.releaseAll();
    });

    // Pointer / Touch controls on virtual controller buttons
    document.querySelectorAll('[data-gp-bit]').forEach((btn) => {
      const bit = Number(btn.dataset.gpBit);
      const down = (e) => {
        e.preventDefault();
        btn.setPointerCapture?.(e.pointerId);
        gamepad.setPointerBit(bit, true);
      };
      const up = () => gamepad.setPointerBit(bit, false);
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
    });

    // Keyboard bindings (Arrow keys + Z/X) when not typing inside editor/inputs
    const isTypingElement = (el) => {
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || el.isContentEditable;
    };

    // Clicking display canvas or Run button blurs text inputs so arrow/Z/X work immediately
    displayCanvas.addEventListener('click', () => {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });
    btnRun.addEventListener('click', () => btnRun.blur());

    window.addEventListener('keydown', (e) => {
      if (!gamepad.keyboardEnabled) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingElement(document.activeElement)) return;
      const bit = KEY_TO_BIT[e.code] || KEY_TO_BIT[e.key];
      if (!bit) return;
      e.preventDefault();
      gamepad.setKeyBit(bit, true);
    });

    window.addEventListener('keyup', (e) => {
      const bit = KEY_TO_BIT[e.code] || KEY_TO_BIT[e.key];
      if (!bit) return;
      gamepad.setKeyBit(bit, false);
    });

    window.addEventListener('blur', () => gamepad.releaseAll());
    renderGamepadUI();
  }

  /* ========================================================================
     10. BOOTSTRAP
     ======================================================================== */
  buildSampleSelect();
  buildMonitorDOM();
  loadDisplaySettings();
  buildDisplayDOM();
  wireEvents();
  setViewMemPage(0);
  setClockHz(10);
  renderEditor();
  renderMonitors();
  updateCursorStatus();

  loadSampleIntoEditor('v2_features', false);

  root.__MOF_ST8C_V2__ = {
    assemble,
    MofSt8cV2Cpu,
    cpu,
    encodeInstruction,
    buildBinaryExport,
    ColorDisplayDevice,
    DISPLAY_PALETTE_PRESETS,
    display,
    GAMEPAD_BITS,
    VirtualGamepad,
    gamepad,
    SAMPLE_CATALOG,
    loadSampleSource
  };
})(window);
