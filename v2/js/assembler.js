(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C_V2 = root.MOF_ST8C_V2 || {});

  function assemble(source) {
    const {
      SYS_MNEMONICS,
      ALU2_OPS,
      ALL_MNEMONICS,
      DATA_DIRECTIVES,
      isValidIdent,
      isReservedLabel,
      isReservedMacro,
      parseRegister,
      normalizeCond,
      parseNumber,
      tokenizeOperands,
      encodeInstruction,
      hex4
    } = NS;

    const rawLines = source.replace(/\r\n?/g, '\n').split('\n');
    const errors = [];
    const macros = new Map();
    const labels = new Map();
    const pendingItems = []; // instructions and data directives
    const lineToPc = new Map();
    const pcToLine = new Map();

    const addError = (line, message) => {
      errors.push({ line, message });
    };

    const expandMacros = (text, lineNum) => {
      if (macros.size === 0) return text;
      let current = text;
      for (let depth = 0; depth < 16; depth++) {
        let changed = false;
        current = current.replace(/(^|[\s,(])([A-Za-z_][A-Za-z0-9_]*)(?=$|[\s,)])/g, (full, prefix, id) => {
          if (macros.has(id)) {
            changed = true;
            return prefix + macros.get(id);
          }
          return full;
        });
        if (!changed) break;
        if (depth === 15) {
          addError(lineNum, '#define マクロの展開が循環しています');
        }
      }
      return current;
    };

    // PASS 1: comments, #define, labels, calculate PCs for instructions & .dw/.db
    let pc = 0;
    for (let idx = 0; idx < rawLines.length; idx++) {
      const lineNum = idx + 1;
      const rawLine = rawLines[idx];
      const commentIdx = rawLine.indexOf(';');
      let code = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
      if (!code) continue;

      if (code.startsWith('#')) {
        const defMatch = /^#define\b(.*)$/i.exec(code);
        if (!defMatch) {
          addError(lineNum, `不明なプリプロセッサ指令です: "${code.split(/\s+/)[0]}" (使用可能: #define)`);
          continue;
        }
        const rest = defMatch[1].trim();
        const m = /^(\S+)\s+(.+)$/.exec(rest);
        if (!m) {
          addError(lineNum, '#define の書式が不正です ("#define 識別子 値" の形式で記述してください)');
          continue;
        }
        const [, name, valRaw] = m;
        if (!isValidIdent(name)) {
          addError(lineNum, `マクロ名 "${name}" は無効な識別子です`);
          continue;
        }
        if (isReservedMacro(name)) {
          addError(lineNum, `予約語 "${name}" はマクロ名として使用できません`);
          continue;
        }
        if (macros.has(name)) {
          addError(lineNum, `マクロ "${name}" はすでに定義されています`);
          continue;
        }
        macros.set(name, expandMacros(valRaw.trim(), lineNum));
        continue;
      }

      while (true) {
        const lblMatch = /^([^\s:,]+):(?:\s*(.*))?$/.exec(code);
        if (!lblMatch) break;
        const lblName = lblMatch[1];
        const afterLbl = (lblMatch[2] || '').trim();
        if (!isValidIdent(lblName)) {
          addError(lineNum, `ラベル名 "${lblName}" は無効な識別子です`);
        } else if (isReservedLabel(lblName)) {
          addError(lineNum, `レジスタ名・条件コード "${lblName}" はラベル名として使用できません`);
        } else if (labels.has(lblName)) {
          addError(lineNum, `ラベル "${lblName}" が重複定義されています`);
        } else {
          labels.set(lblName, pc);
        }
        code = afterLbl;
        if (!code) break;
      }

      if (!code) continue;

      const expanded = expandMacros(code, lineNum).trim();
      const firstSpace = expanded.search(/[\s,]/);
      const headRaw = firstSpace === -1 ? expanded : expanded.slice(0, firstSpace);
      const operandStr = firstSpace === -1 ? '' : expanded.slice(firstSpace);

      if (firstSpace !== -1 && expanded[firstSpace] === ',') {
        addError(lineNum, `"${headRaw}" の直後にカンマは使用できません`);
        continue;
      }

      const headUp = headRaw.toUpperCase();

      // ROM data directives: .dw / .db
      if (DATA_DIRECTIVES.has(headUp)) {
        const tokRes = tokenizeOperands(operandStr.trim());
        if (!tokRes.ok) {
          addError(lineNum, tokRes.error);
          continue;
        }
        if (tokRes.tokens.length === 0) {
          addError(lineNum, `${headUp} には1個以上の値を指定してください`);
          continue;
        }
        const wordsNeeded = headUp === '.DW' ? tokRes.tokens.length : Math.ceil(tokRes.tokens.length / 2);
        if (pc + wordsNeeded > 65536) {
          addError(lineNum, 'プログラムメモリ容量 (65536ワード) を超過しました');
          break;
        }
        lineToPc.set(lineNum, pc);
        pendingItems.push({
          kind: headUp,
          pc,
          line: lineNum,
          tokens: tokRes.tokens,
          displayText: code
        });
        pc += wordsNeeded;
        continue;
      }

      if (pc >= 65536) {
        addError(lineNum, 'プログラムメモリ容量 (65536ワード) を超過しました');
        break;
      }

      lineToPc.set(lineNum, pc);
      pcToLine.set(pc, lineNum);
      pendingItems.push({
        kind: 'INSTR',
        pc,
        line: lineNum,
        mnemonic: headUp,
        mnemonicRaw: headRaw,
        operandStr: operandStr.trim(),
        displayText: code
      });
      pc++;
    }

    // PASS 2: Decode instructions and ROM data words
    const program = new Map();
    const romWords = new Map();
    const wordMeta = new Map();

    // Resolve numeric expression including HI(label) and LO(label)
    const resolveExpr = (tok, min, max, labelText, lineNum, allowBareLabel = false) => {
      const hilo = /^(HI|LO)\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)$/i.exec(tok);
      if (hilo) {
        const fn = hilo[1].toUpperCase();
        const lbl = hilo[2];
        if (!labels.has(lbl)) {
          addError(lineNum, `${labelText}: 未定義のラベル "${lbl}" が ${fn}() に指定されました`);
          return null;
        }
        const addr = labels.get(lbl);
        const val = fn === 'HI' ? ((addr >>> 8) & 0xFF) : (addr & 0xFF);
        if (val < min || val > max) {
          addError(lineNum, `${labelText} (${tok} = ${val}) が範囲外です (${min}〜${max})`);
          return null;
        }
        return val;
      }
      if (allowBareLabel && labels.has(tok)) {
        const val = labels.get(tok);
        if (val < min || val > max) {
          addError(lineNum, `${labelText} (${tok} = ${val}) が範囲外です (${min}〜${max})`);
          return null;
        }
        return val;
      }
      const p = parseNumber(tok);
      if (!p.ok) {
        addError(lineNum, `${labelText}: ${p.error}`);
        return null;
      }
      if (p.value < min || p.value > max) {
        addError(lineNum, `${labelText} (${tok} = ${p.value}) が範囲外です (${min}〜${max})`);
        return null;
      }
      return p.value;
    };

    const checkReg = (tok, labelText, lineNum) => {
      const r = parseRegister(tok);
      if (r === null) {
        addError(lineNum, `${labelText}にはレジスタ (R0〜R15) を指定してください (指定値: "${tok}")`);
        return null;
      }
      return r;
    };

    const checkCond = (tok, lineNum) => {
      const norm = normalizeCond(tok);
      if (!norm) {
        addError(lineNum, `無効な条件コード "${tok}" です (AL, NV, ZE/EQ, NZ/NEQ, CA/LO, NC/HS, NE/MI, PO/PL, EV, OD, VS, VC, LT, GE, LE, GT)`);
        return null;
      }
      return norm;
    };

    const emitInstr = (addr, instrObj) => {
      program.set(addr, instrObj);
      const word = encodeInstruction(instrObj);
      romWords.set(addr, word);
      wordMeta.set(addr, { op: instrObj.op, subop: instrObj.subop, text: instrObj.text });
    };

    for (const item of pendingItems) {
      if (item.kind === '.DW') {
        let curPc = item.pc;
        for (const tok of item.tokens) {
          const v = resolveExpr(tok, -32768, 65535, '.dw 定数', item.line, true);
          if (v === null) { curPc++; continue; }
          const w = v & 0xFFFF;
          romWords.set(curPc, w);
          wordMeta.set(curPc, { op: 'DATA_WORD', text: `.dw 0x${hex4(w)} (${tok})` });
          curPc++;
        }
        continue;
      }
      if (item.kind === '.DB') {
        const bytes = [];
        let ok = true;
        for (const tok of item.tokens) {
          const v = resolveExpr(tok, -128, 255, '.db バイト値', item.line, false);
          if (v === null) { ok = false; break; }
          bytes.push(v & 0xFF);
        }
        if (!ok) continue;
        let curPc = item.pc;
        for (let i = 0; i < bytes.length; i += 2) {
          const lo = bytes[i];
          const hi = i + 1 < bytes.length ? bytes[i + 1] : 0x00;
          const w = ((hi << 8) | lo) & 0xFFFF;
          romWords.set(curPc, w);
          wordMeta.set(curPc, { op: 'DATA_WORD', text: `.db LO=0x${lo.toString(16).toUpperCase().padStart(2, '0')} HI=0x${hi.toString(16).toUpperCase().padStart(2, '0')}` });
          curPc++;
        }
        continue;
      }

      const { pc: addr, line, mnemonic, mnemonicRaw, operandStr, displayText } = item;

      if (!ALL_MNEMONICS.has(mnemonic)) {
        addError(line, `不明な命令です: "${mnemonicRaw}"`);
        continue;
      }

      const tokRes = tokenizeOperands(operandStr);
      if (!tokRes.ok) {
        addError(line, tokRes.error);
        continue;
      }
      const ops = tokRes.tokens;

      // SYS (0000) sub-instructions
      if (SYS_MNEMONICS.has(mnemonic)) {
        if (mnemonic === 'NOP' || mnemonic === 'RET' || mnemonic === 'HLT') {
          if (ops.length !== 0) {
            addError(line, `${mnemonic} 命令はオペランドを取りません`);
            continue;
          }
          emitInstr(addr, { op: 'SYS', subop: mnemonic, pc: addr, line, text: displayText });
        } else if (mnemonic === 'SKP') {
          if (ops.length !== 1) {
            addError(line, 'SKP 命令は1個の条件コード (COND) が必要です');
            continue;
          }
          const cond = checkCond(ops[0], line);
          if (!cond) continue;
          emitInstr(addr, { op: 'SYS', subop: 'SKP', cond, pc: addr, line, text: displayText });
        } else if (mnemonic === 'LDPI') {
          if (ops.length !== 1) {
            addError(line, 'LDPI 命令は1個のデータページ即値 (0〜255) が必要です');
            continue;
          }
          const imm = resolveExpr(ops[0], 0, 255, 'データページ番号(IMM8)', line, false);
          if (imm === null) continue;
          emitInstr(addr, { op: 'SYS', subop: 'LDPI', imm: imm & 0xFF, pc: addr, line, text: displayText });
        } else {
          // PUSH, POP, SETDP, GETDP, SETSP, GETSP
          if (ops.length !== 1) {
            addError(line, `${mnemonic} 命令は1個のレジスタ (R0〜R15) が必要です`);
            continue;
          }
          const reg = checkReg(ops[0], 'レジスタ', line);
          if (reg === null) continue;
          emitInstr(addr, { op: 'SYS', subop: mnemonic, reg, pc: addr, line, text: displayText });
        }
      }
      else if (mnemonic === 'BR') {
        if (ops.length < 1 || ops.length > 2) {
          addError(line, 'BR 命令は "BR OFFSET_OR_LABEL, COND" の形式で記述してください');
          continue;
        }
        let offset = null;
        if (labels.has(ops[0])) {
          offset = labels.get(ops[0]) - addr;
          if (offset < -128 || offset > 127) {
            addError(line, `BR のラベル "${ops[0]}" への相対オフセット (${offset}) が範囲外です (-128〜+127)。長距離分岐には SKP + JMP を使用してください`);
            continue;
          }
        } else {
          const p = parseNumber(ops[0]);
          if (p.ok) {
            if (p.value < -128 || p.value > 127) {
              addError(line, `BR のオフセット (${ops[0]} = ${p.value}) が範囲外です (-128〜+127)`);
              continue;
            }
            offset = p.value;
          } else if (ops[0].startsWith('#')) {
            addError(line, p.error);
            continue;
          } else {
            addError(line, `未定義のラベルまたは無効なオフセットです: "${ops[0]}"`);
            continue;
          }
        }
        let cond = 'AL';
        if (ops.length === 2) {
          cond = checkCond(ops[1], line);
          if (!cond) continue;
        }
        emitInstr(addr, { op: 'BR', offset, cond, pc: addr, line, text: displayText });
      }
      else if (mnemonic === 'JMP' || mnemonic === 'CAL') {
        if (ops.length === 1) {
          // Long unconditional relative (-1024..+1023)
          if (parseRegister(ops[0]) !== null) {
            addError(line, `${mnemonic} の間接絶対分岐には2つのレジスタ ($HIGH, $LOW) が必要です`);
            continue;
          }
          let offset = null;
          if (labels.has(ops[0])) {
            offset = labels.get(ops[0]) - addr;
            if (offset < -1024 || offset > 1023) {
              addError(line, `${mnemonic} のラベル "${ops[0]}" への相対オフセット (${offset}) が範囲外です (-1024〜+1023)。間接分岐 (${mnemonic} $HI, $LO) を使用してください`);
              continue;
            }
          } else {
            const p = parseNumber(ops[0]);
            if (p.ok) {
              if (p.value < -1024 || p.value > 1023) {
                addError(line, `${mnemonic} の相対オフセット (${ops[0]} = ${p.value}) が範囲外です (-1024〜+1023)`);
                continue;
              }
              offset = p.value;
            } else if (ops[0].startsWith('#')) {
              addError(line, p.error);
              continue;
            } else {
              addError(line, `未定義のラベルまたは無効なオフセットです: "${ops[0]}"`);
              continue;
            }
          }
          emitInstr(addr, {
            op: mnemonic + '_REL11',
            isCall: mnemonic === 'CAL',
            offset,
            pc: addr,
            line,
            text: displayText
          });
        } else if (ops.length === 2) {
          // Indirect absolute: JMP/CAL $HIGH, $LOW
          const hi = checkReg(ops[0], '上位アドレスレジスタ($HIGH)', line);
          const lo = checkReg(ops[1], '下位アドレスレジスタ($LOW)', line);
          if (hi === null || lo === null) continue;
          emitInstr(addr, {
            op: mnemonic + '_ABS',
            isCall: mnemonic === 'CAL',
            high: hi,
            low: lo,
            pc: addr,
            line,
            text: displayText
          });
        } else {
          addError(line, `${mnemonic} 命令は1個(長距離相対 OFF11/Label)または2個(間接絶対 $HI, $LO)のオペランドが必要です (条件分岐は BR または SKP+${mnemonic} を使用)`);
          continue;
        }
      }
      else if (mnemonic === 'MLD' || mnemonic === 'MST') {
        const isLoad = mnemonic === 'MLD';
        const regRole = isLoad ? '格納先レジスタ($DEST)' : '転送元レジスタ($SRC)';
        if (ops.length === 2) {
          const memAddr = resolveExpr(ops[0], 0, 255, 'Page 0 アドレス(ADDR8)', line, false);
          const reg = checkReg(ops[1], regRole, line);
          if (memAddr === null || reg === null) continue;
          emitInstr(addr, { op: mnemonic + '_ABS', addr: memAddr & 0xFF, reg, pc: addr, line, text: displayText });
        } else if (ops.length === 3) {
          const base = checkReg(ops[0], 'ベースレジスタ($BASE)', line);
          const off = resolveExpr(ops[1], 0, 15, '相対オフセット(OFF4)', line, false);
          const reg = checkReg(ops[2], regRole, line);
          if (base === null || off === null || reg === null) continue;
          emitInstr(addr, { op: mnemonic + '_IDX', base, offset: off & 0xF, reg, pc: addr, line, text: displayText });
        } else {
          addError(line, `${mnemonic} 命令は2個(Page0絶対)または3個(DPインデックス付き)のオペランドが必要です`);
          continue;
        }
      }
      else if (mnemonic === 'LPM' || mnemonic === 'LPMH') {
        if (ops.length !== 3) {
          addError(line, `${mnemonic} 命令は3個のレジスタ ($HIGH, $LOW, $DEST) が必要です`);
          continue;
        }
        const high = checkReg(ops[0], '上位ROMアドレス($HIGH)', line);
        const low = checkReg(ops[1], '下位ROMアドレス($LOW)', line);
        const dest = checkReg(ops[2], '格納先レジスタ($DEST)', line);
        if (high === null || low === null || dest === null) continue;
        emitInstr(addr, { op: mnemonic, high, low, dest, pc: addr, line, text: displayText });
      }
      else if (mnemonic === 'LDI' || mnemonic === 'ADI') {
        if (ops.length !== 2) {
          addError(line, `${mnemonic} 命令は2個のオペランド (IMMEDIATE, $DEST) が必要です`);
          continue;
        }
        const imm = resolveExpr(ops[0], -128, 255, '即値(IMM8)', line, false);
        const dest = checkReg(ops[1], '格納先レジスタ($DEST)', line);
        if (imm === null || dest === null) continue;
        emitInstr(addr, { op: mnemonic, imm: imm & 0xFF, dest, pc: addr, line, text: displayText });
      }
      else if (mnemonic === 'CMPI') {
        if (ops.length !== 2) {
          addError(line, 'CMPI 命令は2個のオペランド (IMMEDIATE, $SRC) が必要です');
          continue;
        }
        const imm = resolveExpr(ops[0], -128, 255, '即値(IMM8)', line, false);
        const src = checkReg(ops[1], '比較対象レジスタ($SRC)', line);
        if (imm === null || src === null) continue;
        emitInstr(addr, { op: 'CMPI', imm: imm & 0xFF, src, pc: addr, line, text: displayText });
      }
      else if (mnemonic === 'ADD' || mnemonic === 'SUB') {
        if (ops.length !== 3) {
          addError(line, `${mnemonic} 命令は3個のオペランド ($SRC_A, $SRC_B, $DEST) が必要です`);
          continue;
        }
        const srcA = checkReg(ops[0], '第1オペランド($SRC_A)', line);
        const srcB = checkReg(ops[1], '第2オペランド($SRC_B)', line);
        const dest = checkReg(ops[2], '格納先レジスタ($DEST)', line);
        if (srcA === null || srcB === null || dest === null) continue;
        emitInstr(addr, { op: mnemonic, srcA, srcB, dest, pc: addr, line, text: displayText });
      }
      else if (ALU2_OPS.has(mnemonic)) {
        if (ops.length !== 2) {
          addError(line, `${mnemonic} 命令は2個のオペランド ($SRC, $DEST) が必要です`);
          continue;
        }
        const src = checkReg(ops[0], '第1オペランド($SRC)', line);
        const dest = checkReg(ops[1], '第2オペランド($DEST)', line);
        if (src === null || dest === null) continue;
        emitInstr(addr, { op: 'ALU2', subtype: mnemonic, src, dest, pc: addr, line, text: displayText });
      }
    }

    const errorsByLine = new Map();
    for (const err of errors) {
      if (!errorsByLine.has(err.line)) errorsByLine.set(err.line, []);
      errorsByLine.get(err.line).push(err.message);
    }

    return {
      program,
      romWords,
      wordMeta,
      errors,
      errorsByLine,
      labels,
      macros,
      lineToPc,
      pcToLine,
      wordCount: pc,
      instrCount: program.size
    };
  }

  NS.assemble = assemble;
})(typeof globalThis !== 'undefined' ? globalThis : window);
