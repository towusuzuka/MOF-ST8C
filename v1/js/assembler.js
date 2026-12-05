(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C = root.MOF_ST8C || {});

  function assemble(source) {
    const {
      BINARY_OPS,
      ALL_MNEMONICS,
      COND_CODES,
      isValidIdent,
      isReservedLabel,
      isReservedMacro,
      parseRegister,
      parseNumber,
      tokenizeOperands
    } = NS;

    const rawLines = source.replace(/\r\n?/g, '\n').split('\n');
    const errors = [];
    const macros = new Map();
    const labels = new Map();
    const pendingInstrs = [];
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
        current = current.replace(/(^|[\s,])([A-Za-z_][A-Za-z0-9_]*)(?=$|[\s,])/g, (full, prefix, id) => {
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

    // PASS 1: Strip comments, process #define, collect labels & instruction stubs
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
          addError(lineNum, `マクロ名 "${name}" は無効な識別子です (英字または_で始め、英数字と_のみ使用可)`);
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
        const expandedVal = expandMacros(valRaw.trim(), lineNum);
        macros.set(name, expandedVal);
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

      if (pc >= 65536) {
        addError(lineNum, 'プログラムメモリ容量 (65536命令) を超過しました');
        break;
      }

      const expanded = expandMacros(code, lineNum).trim();
      const firstSpace = expanded.search(/[\s,]/);
      const mnemonicRaw = firstSpace === -1 ? expanded : expanded.slice(0, firstSpace);
      const operandStr = firstSpace === -1 ? '' : expanded.slice(firstSpace);

      if (expanded[firstSpace] === ',') {
        addError(lineNum, `命令 "${mnemonicRaw}" の直後にカンマは使用できません`);
        continue;
      }

      lineToPc.set(lineNum, pc);
      pcToLine.set(pc, lineNum);
      pendingInstrs.push({
        pc,
        line: lineNum,
        mnemonic: mnemonicRaw.toUpperCase(),
        mnemonicRaw,
        operandStr: operandStr.trim(),
        displayText: code
      });
      pc++;
    }

    // PASS 2: Validate and decode each instruction
    const program = new Map();

    const checkRange = (tok, min, max, labelText, lineNum) => {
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
      const up = tok.toUpperCase();
      if (!COND_CODES.has(up)) {
        addError(lineNum, `無効な条件コード "${tok}" です (有効値: AL, EV, PO, NE, ZE, NZ, CA, NC)`);
        return null;
      }
      return up;
    };

    for (const item of pendingInstrs) {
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

      if (mnemonic === 'NOP' || mnemonic === 'RET' || mnemonic === 'HLT') {
        if (ops.length !== 0) {
          addError(line, `${mnemonic} 命令はオペランドを取りません (${ops.length}個指定されました)`);
          continue;
        }
        program.set(addr, { op: mnemonic, pc: addr, line, text: displayText });
      }
      else if (mnemonic === 'JMP' || mnemonic === 'CAL') {
        if (ops.length < 1 || ops.length > 3) {
          addError(line, `${mnemonic} 命令のオペランド数が不正です (相対: OFFSET [COND] / 絶対: $HIGH $LOW [COND])`);
          continue;
        }
        const r0 = parseRegister(ops[0]);
        const r1 = ops.length >= 2 ? parseRegister(ops[1]) : null;

        if (r0 !== null && r1 !== null) {
          let cond = 'AL';
          if (ops.length === 3) {
            cond = checkCond(ops[2], line);
            if (!cond) continue;
          }
          program.set(addr, {
            op: mnemonic + '_ABS',
            isCall: mnemonic === 'CAL',
            high: r0,
            low: r1,
            cond,
            pc: addr,
            line,
            text: displayText
          });
        } else if (ops.length === 3) {
          const hi = checkReg(ops[0], '上位アドレスレジスタ($HIGH)', line);
          const lo = checkReg(ops[1], '下位アドレスレジスタ($LOW)', line);
          const cond = checkCond(ops[2], line);
          if (hi === null || lo === null || !cond) continue;
          program.set(addr, {
            op: mnemonic + '_ABS',
            isCall: mnemonic === 'CAL',
            high: hi,
            low: lo,
            cond,
            pc: addr,
            line,
            text: displayText
          });
        } else {
          if (r0 !== null) {
            addError(line, '絶対ジャンプには2つのレジスタ ($HIGH $LOW) が必要です。相対ジャンプにはオフセットまたはラベルを指定してください');
            continue;
          }
          let offset = null;
          if (labels.has(ops[0])) {
            offset = labels.get(ops[0]) - addr;
            if (offset < -128 || offset > 127) {
              addError(line, `ラベル "${ops[0]}" への相対オフセット (${offset}) が範囲外です (-128〜127)`);
              continue;
            }
          } else {
            const p = parseNumber(ops[0]);
            if (p.ok) {
              if (p.value < -128 || p.value > 127) {
                addError(line, `相対ジャンプのオフセット (${ops[0]} = ${p.value}) が範囲外です (-128〜127)`);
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
          program.set(addr, {
            op: mnemonic + '_REL',
            isCall: mnemonic === 'CAL',
            offset,
            cond,
            pc: addr,
            line,
            text: displayText
          });
        }
      }
      else if (mnemonic === 'MLD' || mnemonic === 'MST') {
        const isLoad = mnemonic === 'MLD';
        const regRole = isLoad ? '格納先レジスタ($DEST)' : '転送元レジスタ($SRC)';
        if (ops.length === 2) {
          const memAddr = checkRange(ops[0], 0, 255, 'データアドレス', line);
          const reg = checkReg(ops[1], regRole, line);
          if (memAddr === null || reg === null) continue;
          program.set(addr, { op: mnemonic + '_ABS', addr: memAddr, reg, pc: addr, line, text: displayText });
        } else if (ops.length === 3) {
          const base = checkReg(ops[0], 'ベースレジスタ($BASE)', line);
          const off = checkRange(ops[1], 0, 15, '相対オフセット', line);
          const reg = checkReg(ops[2], regRole, line);
          if (base === null || off === null || reg === null) continue;
          program.set(addr, { op: mnemonic + '_IDX', base, offset: off, reg, pc: addr, line, text: displayText });
        } else {
          addError(line, `${mnemonic} 命令は2個(絶対)または3個(インデックス付き)のオペランドが必要です`);
          continue;
        }
      }
      else if (mnemonic === 'PLD' || mnemonic === 'PST') {
        if (ops.length !== 2) {
          addError(line, `${mnemonic} 命令は2個のオペランドが必要です (PORT $REG)`);
          continue;
        }
        const port = checkRange(ops[0], 0, 15, 'ポートアドレス', line);
        const reg = checkReg(ops[1], mnemonic === 'PLD' ? '格納先レジスタ($DEST)' : '転送元レジスタ($SRC)', line);
        if (port === null || reg === null) continue;
        program.set(addr, { op: mnemonic, port, reg, pc: addr, line, text: displayText });
      }
      else if (mnemonic === 'LDI' || mnemonic === 'ADI') {
        if (ops.length !== 2) {
          addError(line, `${mnemonic} 命令は2個のオペランドが必要です (IMMEDIATE $DEST)`);
          continue;
        }
        const imm = checkRange(ops[0], -128, 255, '即値(IMMEDIATE)', line);
        const dest = checkReg(ops[1], '格納先レジスタ($DEST)', line);
        if (imm === null || dest === null) continue;
        program.set(addr, { op: mnemonic, imm: imm & 0xFF, dest, pc: addr, line, text: displayText });
      }
      else if (mnemonic === 'ADD' || mnemonic === 'SUB') {
        if (ops.length !== 3) {
          addError(line, `${mnemonic} 命令は3個のオペランドが必要です ($SRC-A $SRC-B $DEST)`);
          continue;
        }
        const srcA = checkReg(ops[0], '第1オペランド($SRC-A)', line);
        const srcB = checkReg(ops[1], '第2オペランド($SRC-B)', line);
        const dest = checkReg(ops[2], '格納先レジスタ($DEST)', line);
        if (srcA === null || srcB === null || dest === null) continue;
        program.set(addr, { op: mnemonic, srcA, srcB, dest, pc: addr, line, text: displayText });
      }
      else if (BINARY_OPS.has(mnemonic)) {
        if (ops.length !== 2) {
          addError(line, `${mnemonic} 命令は2個のオペランドが必要です ($SRC $DEST)`);
          continue;
        }
        const src = checkReg(ops[0], '第1オペランド($SRC)', line);
        const dest = checkReg(ops[1], '第2オペランド($DEST)', line);
        if (src === null || dest === null) continue;
        program.set(addr, { op: 'ALU2', subtype: mnemonic, src, dest, pc: addr, line, text: displayText });
      }
    }

    const errorsByLine = new Map();
    for (const err of errors) {
      if (!errorsByLine.has(err.line)) errorsByLine.set(err.line, []);
      errorsByLine.get(err.line).push(err.message);
    }

    return {
      program,
      errors,
      errorsByLine,
      labels,
      macros,
      lineToPc,
      pcToLine,
      instrCount: pendingInstrs.length
    };
  }

  NS.assemble = assemble;
})(typeof globalThis !== 'undefined' ? globalThis : window);
