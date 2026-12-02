(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C = root.MOF_ST8C || {});

  const COND_BITS = { AL: 0, EV: 1, PO: 2, NE: 3, ZE: 4, NZ: 5, CA: 6, NC: 7 };
  const ALU2_TYPE_BITS = { RSH: 0, RSA: 1, OR: 2, NOR: 3, AND: 4, NAND: 5, XOR: 6, XNOR: 7 };

  function encodeInstruction(instr) {
    switch (instr.op) {
      case 'NOP':
        return 0x0000;
      case 'JMP_REL':
      case 'CAL_REL':
        return (((instr.offset & 0xFF) << 8)
          | ((instr.isCall ? 1 : 0) << 7)
          | ((COND_BITS[instr.cond] & 0x7) << 4)
          | 0b0001) & 0xFFFF;
      case 'JMP_ABS':
      case 'CAL_ABS':
        return (((instr.high & 0xF) << 12)
          | ((instr.low & 0xF) << 8)
          | ((instr.isCall ? 1 : 0) << 7)
          | ((COND_BITS[instr.cond] & 0x7) << 4)
          | 0b0010) & 0xFFFF;
      case 'RET':
        return 0x0003;
      case 'MLD_ABS':
        return (((instr.addr & 0xFF) << 8) | ((instr.reg & 0xF) << 4) | 0b0100) & 0xFFFF;
      case 'MLD_IDX':
        return (((instr.base & 0xF) << 12) | ((instr.offset & 0xF) << 8) | ((instr.reg & 0xF) << 4) | 0b0101) & 0xFFFF;
      case 'MST_ABS':
        return (((instr.addr & 0xFF) << 8) | ((instr.reg & 0xF) << 4) | 0b0110) & 0xFFFF;
      case 'MST_IDX':
        return (((instr.base & 0xF) << 12) | ((instr.offset & 0xF) << 8) | ((instr.reg & 0xF) << 4) | 0b0111) & 0xFFFF;
      case 'PLD':
        return (((instr.port & 0xF) << 8) | ((instr.reg & 0xF) << 4) | 0b1000) & 0xFFFF;
      case 'PST':
        return (((instr.port & 0xF) << 8) | ((instr.reg & 0xF) << 4) | 0b1001) & 0xFFFF;
      case 'LDI':
        return (((instr.imm & 0xFF) << 8) | ((instr.dest & 0xF) << 4) | 0b1010) & 0xFFFF;
      case 'ADI':
        return (((instr.imm & 0xFF) << 8) | ((instr.dest & 0xF) << 4) | 0b1011) & 0xFFFF;
      case 'ADD':
        return (((instr.srcA & 0xF) << 12) | ((instr.srcB & 0xF) << 8) | ((instr.dest & 0xF) << 4) | 0b1100) & 0xFFFF;
      case 'SUB':
        return (((instr.srcA & 0xF) << 12) | ((instr.srcB & 0xF) << 8) | ((instr.dest & 0xF) << 4) | 0b1101) & 0xFFFF;
      case 'ALU2':
        return (((ALU2_TYPE_BITS[instr.subtype] & 0x7) << 12)
          | ((instr.src & 0xF) << 8)
          | ((instr.dest & 0xF) << 4)
          | 0b1110) & 0xFFFF;
      case 'HLT':
        return 0x000F;
      default:
        throw new Error(`未対応の命令エンコード: ${instr.op}`);
    }
  }

  function getFieldSegments(word, op) {
    const b = NS.bin16(word);
    switch (op) {
      case 'NOP':
      case 'RET':
      case 'HLT':
        return [
          { bits: b.slice(0, 12), cls: 'bit-zero', name: 'unused' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'JMP_REL':
      case 'CAL_REL':
        return [
          { bits: b.slice(0, 8), cls: 'bit-imm', name: 'OFFSET' },
          { bits: b.slice(8, 9), cls: 'bit-cond', name: 'C?' },
          { bits: b.slice(9, 12), cls: 'bit-cond', name: 'COND' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'JMP_ABS':
      case 'CAL_ABS':
        return [
          { bits: b.slice(0, 4), cls: 'bit-reg', name: '$HIGH' },
          { bits: b.slice(4, 8), cls: 'bit-reg', name: '$LOW' },
          { bits: b.slice(8, 9), cls: 'bit-cond', name: 'C?' },
          { bits: b.slice(9, 12), cls: 'bit-cond', name: 'COND' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'MLD_ABS':
      case 'MST_ABS':
      case 'LDI':
      case 'ADI':
        return [
          { bits: b.slice(0, 8), cls: 'bit-imm', name: op.startsWith('M') ? 'ADDR' : 'IMM' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: op === 'MST_ABS' ? '$SRC' : '$DEST' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'MLD_IDX':
      case 'MST_IDX':
        return [
          { bits: b.slice(0, 4), cls: 'bit-reg', name: '$BASE' },
          { bits: b.slice(4, 8), cls: 'bit-imm', name: 'OFF' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: op === 'MST_IDX' ? '$SRC' : '$DEST' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'PLD':
      case 'PST':
        return [
          { bits: b.slice(0, 4), cls: 'bit-zero', name: 'unused' },
          { bits: b.slice(4, 8), cls: 'bit-imm', name: 'PORT' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: op === 'PST' ? '$SRC' : '$DEST' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'ADD':
      case 'SUB':
        return [
          { bits: b.slice(0, 4), cls: 'bit-reg', name: '$SRC-A' },
          { bits: b.slice(4, 8), cls: 'bit-reg', name: '$SRC-B' },
          { bits: b.slice(8, 12), cls: 'bit-reg', name: '$DEST' },
          { bits: b.slice(12, 16), cls: 'bit-op', name: 'OP' }
        ];
      case 'ALU2':
        return [
          { bits: b.slice(0, 1), cls: 'bit-zero', name: '0' },
          { bits: b.slice(1, 4), cls: 'bit-cond', name: 'TYPE' },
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

  function formatBinaryWord(word, op, sepMode) {
    const b = NS.bin16(word);
    if (sepMode === 'none') return b;
    if (sepMode === 'nibble') {
      return `${b.slice(0, 4)} ${b.slice(4, 8)} ${b.slice(8, 12)} ${b.slice(12, 16)}`;
    }
    return getFieldSegments(word, op).map((s) => s.bits).join(' ');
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

    const instrCount = asm.instrCount;
    const clampedPadTarget = Math.max(1, Math.min(65536, Math.floor(Number(padWords) || 1)));
    const totalWords = padEnabled ? Math.max(instrCount, clampedPadTarget) : instrCount;
    const padCount = Math.max(0, totalWords - instrCount);
    const fillWord = padFill & 0xFFFF;
    const fillOp = fillWord === 0x000F ? 'HLT' : 'NOP';
    const fillLabel = fillWord === 0x000F ? 'HLT (PADDING)' : 'NOP (PADDING)';

    const words = new Uint16Array(totalWords);
    const entries = [];

    for (let pc = 0; pc < instrCount; pc++) {
      const instr = asm.program.get(pc);
      const word = instr ? encodeInstruction(instr) : 0x0000;
      words[pc] = word;
      entries.push({
        pc,
        word,
        op: instr ? instr.op : 'NOP',
        text: instr ? instr.text : 'NOP',
        isPadding: false
      });
    }
    for (let pc = instrCount; pc < totalWords; pc++) {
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
        const isPad = pc >= instrCount;
        const op = isPad ? fillOp : entries[pc].op;
        const text = isPad ? fillLabel : entries[pc].text;
        const binStr = formatBinaryWord(words[pc], op, bitSep);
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
      if (totalBytes === 0) return '(出力データなし: 命令が0件です)';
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
      instrCount,
      totalWords,
      padCount,
      padWarn: padEnabled && clampedPadTarget < instrCount
        ? `指定ワード数 (${clampedPadTarget}) が命令数 (${instrCount}) 未満のためパディングされません`
        : '',
      fillWord,
      fillOp,
      fillLabel,
      buildText,
      buildHexDump
    };
  }

  Object.assign(NS, {
    COND_BITS,
    ALU2_TYPE_BITS,
    encodeInstruction,
    getFieldSegments,
    formatBinaryWord,
    buildBinaryExport
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
