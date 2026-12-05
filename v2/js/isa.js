(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C_V2 = root.MOF_ST8C_V2 || {});

  const SYS_MNEMONICS = new Set([
    'NOP', 'RET', 'PUSH', 'POP', 'SKP',
    'SETDP', 'GETDP', 'SETSP', 'GETSP', 'LDPI', 'HLT'
  ]);

  const ALU2_OPS = new Set([
    'RSH', 'RSA', 'OR', 'NOR', 'AND', 'NAND', 'XOR', 'XNOR',
    'LSH', 'ROL', 'ROR', 'NOT', 'NEG', 'MOV', 'ADC', 'SBC'
  ]);

  const ALL_MNEMONICS = new Set([
    ...SYS_MNEMONICS,
    'BR', 'JMP', 'CAL',
    'MLD', 'MST',
    'LPM', 'LPMH',
    'LDI', 'ADI', 'ADD', 'SUB',
    ...ALU2_OPS,
    'CMPI'
  ]);

  const COND_ALIAS_MAP = {
    AL: 'AL',
    NV: 'NV',
    ZE: 'ZE', EQ: 'ZE',
    NZ: 'NZ', NEQ: 'NZ',
    CA: 'CA', LO: 'CA',
    NC: 'NC', HS: 'NC',
    NE: 'NE', MI: 'NE',
    PO: 'PO', PL: 'PO',
    EV: 'EV',
    OD: 'OD',
    VS: 'VS',
    VC: 'VC',
    LT: 'LT',
    GE: 'GE',
    LE: 'LE',
    GT: 'GT'
  };

  const COND_CODES = new Set(Object.keys(COND_ALIAS_MAP));
  const DATA_DIRECTIVES = new Set(['.DW', '.DB']);
  const REG_REGEX = /^R(1[0-5]|[0-9])$/i;

  const INSTRUCTION_DOCS = [
    { name: 'NOP',   sig: 'NOP', desc: '何もしない (SYS 0x0000)' },
    { name: 'RET',   sig: 'RET', desc: '統一スタックから2Bポップして帰還' },
    { name: 'PUSH',  sig: 'PUSH $SRC', desc: '統一スタック(Page 1)へ1Bプッシュ' },
    { name: 'POP',   sig: 'POP $DEST', desc: '統一スタック(Page 1)から1Bポップ' },
    { name: 'SKP',   sig: 'SKP COND', desc: '条件成立時に次命令をスキップ (PC+=2)' },
    { name: 'SETDP', sig: 'SETDP $SRC', desc: 'データページ DP = $SRC' },
    { name: 'GETDP', sig: 'GETDP $DEST', desc: '$DEST = DP' },
    { name: 'SETSP', sig: 'SETSP $SRC', desc: 'SP = $SRC' },
    { name: 'GETSP', sig: 'GETSP $DEST', desc: '$DEST = SP & 0xFF' },
    { name: 'LDPI',  sig: 'LDPI IMM8', desc: '即値でデータページ切替 DP = IMM8' },
    { name: 'HLT',   sig: 'HLT', desc: 'プログラム停止 (SYS 0xF000)' },
    { name: 'BR',    sig: 'BR OFF8, COND', desc: '短距離条件相対分岐 (-128..+127)' },
    { name: 'JMP',   sig: 'JMP OFF11 / JMP $HI, $LO', desc: '無条件長距離(-1024..+1023)または間接16bitジャンプ' },
    { name: 'CAL',   sig: 'CAL OFF11 / CAL $HI, $LO', desc: '長距離または間接サブルーチンコール (2Bプッシュ)' },
    { name: 'MLD',   sig: 'MLD ADDR8, $DST / MLD $BASE, OFF4, $DST', desc: 'Page0(絶対/MMIO)またはDPページ(相対)読込' },
    { name: 'MST',   sig: 'MST ADDR8, $SRC / MST $BASE, OFF4, $SRC', desc: 'Page0(絶対/MMIO)またはDPページ(相対)書込' },
    { name: 'LPM',   sig: 'LPM $HI, $LO, $DST', desc: 'プログラムROM下位8bit読込' },
    { name: 'LPMH',  sig: 'LPMH $HI, $LO, $DST', desc: 'プログラムROM上位8bit読込' },
    { name: 'LDI',   sig: 'LDI IMM8, $DST', desc: '即値代入 (Z,C=0,S,V=0,E)' },
    { name: 'ADI',   sig: 'ADI IMM8, $DST', desc: '即値加算 (Z,C,S,V,E)' },
    { name: 'ADD',   sig: 'ADD $A, $B, $DST', desc: 'レジスタ間加算 (Z,C,S,V,E)' },
    { name: 'SUB',   sig: 'SUB $A, $B, $DST', desc: 'レジスタ間減算 $A-$B (Z,C,S,V,E)' },
    { name: 'CMPI',  sig: 'CMPI IMM8, $SRC', desc: '即値比較 $SRC-IMM8 (フラグのみ更新)' },
    { name: 'RSH',   sig: 'RSH $SRC, $DST', desc: '論理右シフト1bit (LSB→C)' },
    { name: 'RSA',   sig: 'RSA $SRC, $DST', desc: '算術右シフト1bit (LSB→C)' },
    { name: 'LSH',   sig: 'LSH $SRC, $DST', desc: '論理左シフト1bit (MSB→C)' },
    { name: 'ROL',   sig: 'ROL $SRC, $DST', desc: 'C経由左ローテート (MSB→C)' },
    { name: 'ROR',   sig: 'ROR $SRC, $DST', desc: 'C経由右ローテート (LSB→C)' },
    { name: 'OR',    sig: 'OR $SRC, $DST', desc: '論理和 $DST |= $SRC' },
    { name: 'NOR',   sig: 'NOR $SRC, $DST', desc: '否定論理和' },
    { name: 'AND',   sig: 'AND $SRC, $DST', desc: '論理積 $DST &= $SRC' },
    { name: 'NAND',  sig: 'NAND $SRC, $DST', desc: '否定論理積' },
    { name: 'XOR',   sig: 'XOR $SRC, $DST', desc: '排他的論理和' },
    { name: 'XNOR',  sig: 'XNOR $SRC, $DST', desc: '否定排他的論理和' },
    { name: 'NOT',   sig: 'NOT $SRC, $DST', desc: 'ビット反転 $DST = ~$SRC' },
    { name: 'NEG',   sig: 'NEG $SRC, $DST', desc: '2の補数符号反転 $DST = -$SRC' },
    { name: 'MOV',   sig: 'MOV $SRC, $DST', desc: 'レジスタ転送 $DST = $SRC (Z,S,E更新)' },
    { name: 'ADC',   sig: 'ADC $SRC, $DST', desc: 'キャリー付き加算 $DST += $SRC + C' },
    { name: 'SBC',   sig: 'SBC $SRC, $DST', desc: 'ボロー付き減算 $DST -= $SRC + C' }
  ];

  const COND_DOCS = [
    { name: 'AL',  desc: '無条件 (常に成立)' },
    { name: 'NV',  desc: '常に不成立' },
    { name: 'ZE',  desc: 'ゼロ / 等しい (Z=1, 別名 EQ)' },
    { name: 'NZ',  desc: '非ゼロ / 不一致 (Z=0, 別名 NEQ)' },
    { name: 'CA',  desc: 'キャリー/ボロー有 / 符号なし< (C=1, 別名 LO)' },
    { name: 'NC',  desc: 'キャリー/ボロー無 / 符号なし>= (C=0, 別名 HS)' },
    { name: 'NE',  desc: '負 (S=1, 別名 MI)' },
    { name: 'PO',  desc: '正または0 (S=0, 別名 PL)' },
    { name: 'EV',  desc: '偶数 (E=1)' },
    { name: 'OD',  desc: '奇数 (E=0)' },
    { name: 'VS',  desc: '符号付きオーバーフロー有 (V=1)' },
    { name: 'VC',  desc: '符号付きオーバーフロー無 (V=0)' },
    { name: 'LT',  desc: '符号付き < (S!=V)' },
    { name: 'GE',  desc: '符号付き >= (S==V)' },
    { name: 'LE',  desc: '符号付き <= (Z=1 || S!=V)' },
    { name: 'GT',  desc: '符号付き > (Z=0 && S==V)' }
  ];

  const hex2 = (n) => ((n & 0xFF) >>> 0).toString(16).toUpperCase().padStart(2, '0');
  const hex4 = (n) => ((n & 0xFFFF) >>> 0).toString(16).toUpperCase().padStart(4, '0');
  const bin16 = (word) => ((word & 0xFFFF) >>> 0).toString(2).padStart(16, '0');

  const escapeHtml = (s) => s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  function isValidIdent(s) {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
  }

  function isReservedLabel(s) {
    const up = s.toUpperCase();
    return COND_CODES.has(up) || REG_REGEX.test(up);
  }

  function isReservedMacro(s) {
    const up = s.toUpperCase();
    return ALL_MNEMONICS.has(up) || COND_CODES.has(up) || REG_REGEX.test(up) || up === 'HI' || up === 'LO';
  }

  function parseRegister(tok) {
    const m = REG_REGEX.exec(tok);
    return m ? parseInt(m[1], 10) : null;
  }

  function normalizeCond(tok) {
    return COND_ALIAS_MAP[tok.toUpperCase()] || null;
  }

  function parseNumber(tok) {
    if (tok.startsWith('#')) {
      return { ok: false, error: `"#" プレフィックスは使用できません ("${tok.slice(1)}" のように記述してください)` };
    }
    const m = /^([+-])?(?:(0[xX])([0-9a-fA-F]+)|(0[bB])([01]+)|([0-9]+))$/.exec(tok);
    if (!m) {
      return { ok: false, error: `無効な数値表記です: "${tok}"` };
    }
    const sign = m[1] === '-' ? -1 : 1;
    let mag;
    if (m[2]) mag = parseInt(m[3], 16);
    else if (m[4]) mag = parseInt(m[5], 2);
    else mag = parseInt(m[6], 10);
    return { ok: true, value: sign * mag, hasMinus: m[1] === '-' };
  }

  function tokenizeOperands(str) {
    const tokens = [];
    let i = 0;
    const len = str.length;
    let expectTokenAfterComma = false;

    while (i < len) {
      while (i < len && /\s/.test(str[i])) i++;
      if (i >= len) break;

      if (str[i] === ',') {
        if (tokens.length === 0 || expectTokenAfterComma) {
          return { ok: false, error: '不要または連続したカンマがあります' };
        }
        expectTokenAfterComma = true;
        i++;
        continue;
      }

      const start = i;
      let depth = 0;
      while (i < len) {
        const ch = str[i];
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && (/\s/.test(ch) || ch === ',')) break;
        i++;
      }
      tokens.push(str.slice(start, i));
      expectTokenAfterComma = false;
    }

    if (expectTokenAfterComma) {
      return { ok: false, error: '末尾に不要なカンマがあります' };
    }
    return { ok: true, tokens };
  }

  Object.assign(NS, {
    SYS_MNEMONICS,
    ALU2_OPS,
    ALL_MNEMONICS,
    COND_ALIAS_MAP,
    COND_CODES,
    DATA_DIRECTIVES,
    REG_REGEX,
    INSTRUCTION_DOCS,
    COND_DOCS,
    hex2,
    hex4,
    bin16,
    escapeHtml,
    isValidIdent,
    isReservedLabel,
    isReservedMacro,
    parseRegister,
    normalizeCond,
    parseNumber,
    tokenizeOperands
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
