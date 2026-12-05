(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C = root.MOF_ST8C || {});

  const SAMPLE_CATALOG = [
    { id: 'counter',    group: 'basic',   file: 'samples/counter.asm',    title: '1. I/O加算 & 出力ポートデモ',           usesDisplay: false },
    { id: 'fibonacci',  group: 'basic',   file: 'samples/fibonacci.asm',  title: '2. フィボナッチ数列 (メモリ格納)',       usesDisplay: false },
    { id: 'subroutine', group: 'basic',   file: 'samples/subroutine.asm', title: '3. サブルーチン (CAL/RET) & シフト演算', usesDisplay: false },
    { id: 'multiply',   group: 'basic',   file: 'samples/multiply.asm',   title: '4. 8bit乗算 (シフト＆加算)',             usesDisplay: false },
    { id: 'bubblesort', group: 'basic',   file: 'samples/bubblesort.asm', title: '5. バブルソート (メモリ配列整列)',       usesDisplay: false },
    { id: 'bitwise',    group: 'basic',   file: 'samples/bitwise.asm',    title: '6. バイナリ演算・シフト・フラグ確認',    usesDisplay: false },
    { id: 'display',    group: 'display', file: 'samples/display.asm',    title: '7. 16色グラデーション描画',              usesDisplay: true  },
    { id: 'checker',    group: 'display', file: 'samples/checker.asm',    title: '8. 16色カラーバー & チェッカーパターン', usesDisplay: true  },
    { id: 'sierpinski', group: 'display', file: 'samples/sierpinski.asm', title: '9. シェルピンスキーのギャスケット', usesDisplay: true  },
    { id: 'bounce',     group: 'display', file: 'samples/bounce.asm',     title: '10. バウンドボール・アニメーション',    usesDisplay: true  }
  ];

  const sampleCache = new Map();

  function getSampleMeta(id) {
    return SAMPLE_CATALOG.find((s) => s.id === id) || null;
  }

  async function loadSampleSource(id) {
    const meta = getSampleMeta(id);
    if (!meta) throw new Error(`不明なサンプルID: ${id}`);
    if (sampleCache.has(id)) return sampleCache.get(id);

    const resp = await fetch(meta.file, { cache: 'no-cache' });
    if (!resp.ok) {
      throw new Error(`サンプルファイル "${meta.file}" の読み込みに失敗しました (HTTP ${resp.status})`);
    }
    const text = await resp.text();
    sampleCache.set(id, text);
    return text;
  }

  Object.assign(NS, {
    SAMPLE_CATALOG,
    getSampleMeta,
    loadSampleSource
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
