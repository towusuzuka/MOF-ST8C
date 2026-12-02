(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C = root.MOF_ST8C || {});

  const BINARY_OPS = new Set(['RSH', 'RSA', 'OR', 'NOR', 'AND', 'NAND', 'XOR', 'XNOR']);
  const ALL_MNEMONICS = new Set([
    'NOP', 'JMP', 'CAL', 'RET', 'MLD', 'MST', 'PLD', 'PST',
    'LDI', 'ADI', 'ADD', 'SUB', 'HLT', ...BINARY_OPS
  ]);
  const COND_CODES = new Set(['AL', 'EV', 'PO', 'NE', 'ZE', 'NZ', 'CA', 'NC']);
  const REG_REGEX = /^R(1[0-5]|[0-9])$/i;

  const INSTRUCTION_DOCS = [
    { name: 'NOP',  sig: 'NOP', desc: '何もしない' },
    { name: 'JMP',  sig: 'JMP OFFSET [COND] / JMP $HI $LO [COND]', desc: '相対/絶対ジャンプ' },
    { name: 'CAL',  sig: 'CAL OFFSET [COND] / CAL $HI $LO [COND]', desc: 'サブルーチンコール (PCをプッシュ)' },
    { name: 'RET',  sig: 'RET', desc: 'サブルーチンから帰還 (PC=pop()+1)' },
    { name: 'MLD',  sig: 'MLD ADDR $DST / MLD $BASE OFF $DST', desc: 'データメモリから読み込み' },
    { name: 'MST',  sig: 'MST ADDR $SRC / MST $BASE OFF $SRC', desc: 'データメモリへ書き込み' },
    { name: 'PLD',  sig: 'PLD PORT $DST', desc: '入力ポートから読み込み' },
    { name: 'PST',  sig: 'PST PORT $SRC', desc: '出力ポートへ書き込み' },
    { name: 'LDI',  sig: 'LDI IMM $DST', desc: '即値代入 (Z,C=0,S,E更新)' },
    { name: 'ADI',  sig: 'ADI IMM $DST', desc: '即値加算 (Z,C,S,E更新)' },
    { name: 'ADD',  sig: 'ADD $A $B $DST', desc: 'レジスタ間加算 (Z,C,S,E更新)' },
    { name: 'SUB',  sig: 'SUB $A $B $DST', desc: 'レジスタ間減算 $A-$B (Z,C,S,E更新)' },
    { name: 'RSH',  sig: 'RSH $SRC $DST', desc: '論理右シフト1bit (Z,C=0,S,E更新)' },
    { name: 'RSA',  sig: 'RSA $SRC $DST', desc: '算術右シフト1bit (Z,C=0,S,E更新)' },
    { name: 'OR',   sig: 'OR $SRC $DST', desc: '論理和 $DST |= $SRC (Z,C=0,S,E)' },
    { name: 'NOR',  sig: 'NOR $SRC $DST', desc: '否定論理和 (Z,C=0,S,E)' },
    { name: 'AND',  sig: 'AND $SRC $DST', desc: '論理積 $DST &= $SRC (Z,C=0,S,E)' },
    { name: 'NAND', sig: 'NAND $SRC $DST', desc: '否定論理積 (Z,C=0,S,E)' },
    { name: 'XOR',  sig: 'XOR $SRC $DST', desc: '排他的論理和 (Z,C=0,S,E)' },
    { name: 'XNOR', sig: 'XNOR $SRC $DST', desc: '否定排他的論理和 (Z,C=0,S,E)' },
    { name: 'HLT',  sig: 'HLT', desc: 'プログラム停止' }
  ];

  const COND_DOCS = [
    { name: 'AL', desc: '無条件 (省略可)' },
    { name: 'EV', desc: '偶数 (E=1)' },
    { name: 'PO', desc: '正または0 (S=0)' },
    { name: 'NE', desc: '負 (S=1)' },
    { name: 'ZE', desc: 'ゼロ (Z=1)' },
    { name: 'NZ', desc: '非ゼロ (Z=0)' },
    { name: 'CA', desc: 'キャリー/ボロー有 (C=1)' },
    { name: 'NC', desc: 'キャリー/ボロー無 (C=0)' }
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
    return ALL_MNEMONICS.has(up) || COND_CODES.has(up) || REG_REGEX.test(up);
  }

  function parseRegister(tok) {
    const m = REG_REGEX.exec(tok);
    return m ? parseInt(m[1], 10) : null;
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
      while (i < len && !/\s/.test(str[i]) && str[i] !== ',') i++;
      tokens.push(str.slice(start, i));
      expectTokenAfterComma = false;
    }

    if (expectTokenAfterComma) {
      return { ok: false, error: '末尾に不要なカンマがあります' };
    }
    return { ok: true, tokens };
  }

  Object.assign(NS, {
    BINARY_OPS,
    ALL_MNEMONICS,
    COND_CODES,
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
    parseNumber,
    tokenizeOperands
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
