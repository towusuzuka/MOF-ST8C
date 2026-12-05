(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C_V2 = root.MOF_ST8C_V2 || {});

  const COND_BITS = {
    AL: 0x0, NV: 0x1,
    ZE: 0x2, NZ: 0x3,
    CA: 0x4, NC: 0x5,
    NE: 0x6, PO: 0x7,
    EV: 0x8, OD: 0x9,
    VS: 0xA, VC: 0xB,
    LT: 0xC, GE: 0xD,
    LE: 0xE, GT: 0xF
  };

  const SYS_SUBOP_BITS = {
    NOP:   0x0,
    RET:   0x1,
    PUSH:  0x2,
    POP:   0x3,
    SKP:   0x4,
    SETDP: 0x5,
    GETDP: 0x6,
    SETSP: 0x7,
    GETSP: 0x8,
    LDPI:  0x9,
    HLT:   0xF
  };

  const ALU2_TYPE_BITS = {
    RSH:  0x0, RSA:  0x1, OR:   0x2, NOR:  0x3,
    AND:  0x4, NAND: 0x5, XOR:  0x6, XNOR: 0x7,
    LSH:  0x8, ROL:  0x9, ROR:  0xA, NOT:  0xB,
    NEG:  0xC, MOV:  0xD, ADC:  0xE, SBC:  0xF
  };

  function encodeInstruction(instr) {
    switch (instr.op) {
      case 'DATA_WORD':
        return instr.word & 0xFFFF;
      case 'SYS': {
        const sub = SYS_SUBOP_BITS[instr.subop] & 0xF;
        if (instr.subop === 'LDPI') {
          return ((sub << 12) | ((instr.imm & 0xFF) << 4) | 0x0) & 0xFFFF;
        }
        if (instr.subop === 'SKP') {
          return ((sub << 12) | ((COND_BITS[instr.cond] & 0xF) << 4) | 0x0) & 0xFFFF;
        }
        if (instr.reg !== undefined) {
          return ((sub << 12) | ((instr.reg & 0xF) << 4) | 0x0) & 0xFFFF;
        }
        return (sub << 12) & 0xFFFF;
      }
      case 'BR':
        return (((instr.offset & 0xFF) << 8) | ((COND_BITS[instr.cond] & 0xF) << 4) | 0x1) & 0xFFFF;
      case 'JMP_REL11':
      case 'CAL_REL11':
        return (((instr.offset & 0x7FF) << 5) | ((instr.isCall ? 1 : 0) << 4) | 0x2) & 0xFFFF;
      case 'JMP_ABS':
      case 'CAL_ABS':
        return (((instr.high & 0xF) << 12) | ((instr.low & 0xF) << 8) | ((instr.isCall ? 1 : 0) << 4) | 0x3) & 0xFFFF;
      case 'MLD_ABS':
        return (((instr.addr & 0xFF) << 8) | ((instr.reg & 0xF) << 4) | 0x4) & 0xFFFF;
      case 'MLD_IDX':
        return (((instr.base & 0xF) << 12) | ((instr.offset & 0xF) << 8) | ((instr.reg & 0xF) << 4) | 0x5) & 0xFFFF;
      case 'MST_ABS':
        return (((instr.addr & 0xFF) << 8) | ((instr.reg & 0xF) << 4) | 0x6) & 0xFFFF;
      case 'MST_IDX':
        return (((instr.base & 0xF) << 12) | ((instr.offset & 0xF) << 8) | ((instr.reg & 0xF) << 4) | 0x7) & 0xFFFF;
      case 'LPM':
        return (((instr.high & 0xF) << 12) | ((instr.low & 0xF) << 8) | ((instr.dest & 0xF) << 4) | 0x8) & 0xFFFF;
      case 'LPMH':
        return (((instr.high & 0xF) << 12) | ((instr.low & 0xF) << 8) | ((instr.dest & 0xF) << 4) | 0x9) & 0xFFFF;
      case 'LDI':
        return (((instr.imm & 0xFF) << 8) | ((instr.dest & 0xF) << 4) | 0xA) & 0xFFFF;
      case 'ADI':
        return (((instr.imm & 0xFF) << 8) | ((instr.dest & 0xF) << 4) | 0xB) & 0xFFFF;
      case 'ADD':
        return (((instr.srcA & 0xF) << 12) | ((instr.srcB & 0xF) << 8) | ((instr.dest & 0xF) << 4) | 0xC) & 0xFFFF;
      case 'SUB':
        return (((instr.srcA & 0xF) << 12) | ((instr.srcB & 0xF) << 8) | ((instr.dest & 0xF) << 4) | 0xD) & 0xFFFF;
      case 'ALU2':
        return (((ALU2_TYPE_BITS[instr.subtype] & 0xF) << 12) | ((instr.src & 0xF) << 8) | ((instr.dest & 0xF) << 4) | 0xE) & 0xFFFF;
      case 'CMPI':
        return (((instr.imm & 0xFF) << 8) | ((instr.src & 0xF) << 4) | 0xF) & 0xFFFF;
      default:
        throw new Error(`未対応の命令エンコード: ${instr.op}`);
    }
  }

  function getFieldSegments(word, op, subop) {
    const b = NS.bin16(word);
    switch (op) {
      case 'DATA_WORD':
        return [
          { bits: b.slice(0, 8), cls: 'bit-imm', name: 'HI' },
          { bits: b.slice(8, 16), cls: 'bit-imm', name: 'LO' }
        ];
      case 'SYS':
        if (subop === 'LDPI') {
          return [
            { bits: b.slice(0, 4), cls: 'bit-cond', name: 'SUBOP' },
            { bits: b.slice(4, 12), cls: 'bit-imm', name: 'IMM8' },
            { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
          ];
        }
        if (subop === 'SKP') {
          return [
            { bits: b.slice(0, 4), cls: 'bit-cond', name: 'SUBOP' },
            { bits: b.slice(4, 8), cls: 'bit-zero', name: '0000' },
            { bits: b.slice(8, 12), cls: 'bit-cond', name: 'COND' },
            { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
          ];
        }
        if (subop === 'NOP' || subop === 'RET' || subop === 'HLT') {
          return [
            { bits: b.slice(0, 4), cls: 'bit-cond', name: 'SUBOP' },
            { bits: b.slice(4, 12), cls: 'bit-zero', name: 'unused' },
            { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
          ];
        }
        return [
          { bits: b.slice(0, 4), cls: 'bit-cond', name: 'SUBOP' },
          { bits: b.slice(4, 8), cls: 'bit-zero', name: '0000' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: '$REG' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'BR':
        return [
          { bits: b.slice(0, 8), cls: 'bit-imm', name: 'OFFSET8' },
          { bits: b.slice(8, 12), cls: 'bit-cond', name: 'COND' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'JMP_REL11':
      case 'CAL_REL11':
        return [
          { bits: b.slice(0, 11), cls: 'bit-imm', name: 'OFFSET11' },
          { bits: b.slice(11, 12), cls: 'bit-cond', name: 'C?' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'JMP_ABS':
      case 'CAL_ABS':
        return [
          { bits: b.slice(0, 4), cls: 'bit-reg', name: '$HIGH' },
          { bits: b.slice(4, 8), cls: 'bit-reg', name: '$LOW' },
          { bits: b.slice(8, 11), cls: 'bit-zero', name: '000' },
          { bits: b.slice(11, 12), cls: 'bit-cond', name: 'C?' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'MLD_ABS':
      case 'MST_ABS':
      case 'LDI':
      case 'ADI':
      case 'CMPI':
        return [
          { bits: b.slice(0, 8), cls: 'bit-imm', name: op.startsWith('M') ? 'ADDR8' : 'IMM8' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: '$REG' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'MLD_IDX':
      case 'MST_IDX':
        return [
          { bits: b.slice(0, 4), cls: 'bit-reg', name: '$BASE' },
          { bits: b.slice(4, 8), cls: 'bit-imm', name: 'OFF4' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: '$REG' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'LPM':
      case 'LPMH':
      case 'ADD':
      case 'SUB':
        return [
          { bits: b.slice(0, 4), cls: 'bit-reg', name: 'R_A' },
          { bits: b.slice(4, 8), cls: 'bit-reg', name: 'R_B' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: '$DEST' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'ALU2':
        return [
          { bits: b.slice(0, 4), cls: 'bit-cond', name: 'TYPE' },
          { bits: b.slice(4, 8), cls: 'bit-reg', name: '$SRC' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: '$DEST' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      default:
        return [
          { bits: b.slice(0, 4), cls: 'bit-zero', name: '15..12' },
          { bits: b.slice(4, 8), cls: 'bit-zero', name: '11..8' },
          { bits: b.slice(8, 12), cls: 'bit-zero', name: '7..4' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: '3..0' }
        ];
    }
  }

  function formatBinaryWord(word, op, subop, sepMode) {
    const b = NS.bin16(word);
    if (sepMode === 'none') return b;
    if (sepMode === 'nibble') {
      return `${b.slice(0, 4)} ${b.slice(4, 8)} ${b.slice(8, 12)} ${b.slice(12, 16)}`;
    }
    return getFieldSegments(word, op, subop).map((s) => s.bits).join(' ');
  }

  function buildBinaryExport(asm, opts = {}) {
    const { hex2, hex4 } = NS;
    const {
      endian = 'big',
      bitSep = 'field',
      includeComments = true,
      padEnabled = false,
      padWords = 256,
      padFill = 0x0000
    } = opts;

    const wordCount = asm.wordCount;
    const clampedPadTarget = Math.max(1, Math.min(65536, Math.floor(Number(padWords) || 1)));
    const totalWords = padEnabled ? Math.max(wordCount, clampedPadTarget) : wordCount;
    const padCount = Math.max(0, totalWords - wordCount);
    const fillWord = padFill & 0xFFFF;
    const fillSubop = fillWord === 0xF000 ? 'HLT' : 'NOP';
    const fillLabel = fillWord === 0xF000 ? 'HLT (PADDING)' : 'NOP (PADDING)';

    const words = new Uint16Array(totalWords);
    const entries = [];

    for (let pc = 0; pc < wordCount; pc++) {
      const meta = asm.wordMeta.get(pc);
      const word = asm.romWords.get(pc) ?? 0x0000;
      words[pc] = word;
      entries.push({
        pc,
        word,
        op: meta ? meta.op : 'SYS',
        subop: meta ? meta.subop : 'NOP',
        text: meta ? meta.text : 'NOP',
        isPadding: false
      });
    }
    for (let pc = wordCount; pc < totalWords; pc++) {
      words[pc] = fillWord;
    }

    const bytes = new Uint8Array(totalWords * 2);
    for (let i = 0; i < totalWords; i++) {
      const w = words[i];
      if (endian === 'little') {
        bytes[i * 2] = w & 0xFF;
        bytes[i * 2 + 1] = (w >>> 8) & 0xFF;
      } else {
        bytes[i * 2] = (w >>> 8) & 0xFF;
        bytes[i * 2 + 1] = w & 0xFF;
      }
    }

    const buildText = (maxLines) => {
      const limit = maxLines ? Math.min(totalWords, maxLines) : totalWords;
      const lines = new Array(limit);
      const padWidth = bitSep === 'none' ? 16 : (bitSep === 'nibble' ? 19 : 21);
      for (let pc = 0; pc < limit; pc++) {
        const isPad = pc >= wordCount;
        const op = isPad ? 'SYS' : entries[pc].op;
        const subop = isPad ? fillSubop : entries[pc].subop;
        const text = isPad ? fillLabel : entries[pc].text;
        const binStr = formatBinaryWord(words[pc], op, subop, bitSep);
        if (includeComments) {
          lines[pc] = `${binStr.padEnd(padWidth, ' ')}  ; [0x${hex4(pc)}] ${text}`;
        } else {
          lines[pc] = binStr;
        }
      }
      if (maxLines && totalWords > maxLines) {
        lines.push(`... (プレビュー省略: 残り ${(totalWords - maxLines).toLocaleString()} ワード / ダウンロード時は全 ${totalWords.toLocaleString()} ワード出力)`);
      }
      return lines.join('\n');
    };

    const buildHexDump = (maxBytes) => {
      const totalBytes = bytes.length;
      if (totalBytes === 0) return '(出力データなし: ワード数が0件です)';
      const limit = maxBytes ? Math.min(totalBytes, maxBytes) : totalBytes;
      const lines = [];
      for (let off = 0; off < limit; off += 16) {
        const end = Math.min(off + 16, limit);
        const hexParts = [];
        for (let j = off; j < end; j++) hexParts.push(hex2(bytes[j]));
        const wordsLabel = `PC 0x${hex4(off >> 1)}..0x${hex4((end - 1) >> 1)}`;
        lines.push(`0x${hex4(off)}:  ${hexParts.join(' ').padEnd(47, ' ')}  | ${wordsLabel}`);
      }
      if (maxBytes && totalBytes > maxBytes) {
        lines.push(`... (プレビュー省略: 全 ${totalBytes.toLocaleString()} バイト / ${totalWords.toLocaleString()} ワード)`);
      }
      return lines.join('\n');
    };

    return {
      words,
      bytes,
      entries,
      wordCount,
      totalWords,
      padCount,
      padWarn: padEnabled && clampedPadTarget < wordCount
        ? `指定ワード数 (${clampedPadTarget}) がワード数 (${wordCount}) 未満のためパディングされません`
        : '',
      fillWord,
      fillSubop,
      fillLabel,
      buildText,
      buildHexDump
    };
  }

  Object.assign(NS, {
    COND_BITS,
    SYS_SUBOP_BITS,
    ALU2_TYPE_BITS,
    encodeInstruction,
    getFieldSegments,
    formatBinaryWord,
    buildBinaryExport
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
