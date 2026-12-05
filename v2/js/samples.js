(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C_V2 = root.MOF_ST8C_V2 || {});

  const SAMPLE_CATALOG = [
    { id: 'v2_features',     file: 'samples/v2_features.asm',     title: '1. v2 拡張機能総合テスト (DP/ROM/符号付き比較/ALU2)', usesDisplay: false },
    { id: 'stack_recursion', file: 'samples/stack_recursion.asm', title: '2. 統一スタック (PUSH/POP) & 再帰総和',               usesDisplay: false },
    { id: 'mmio_io',         file: 'samples/mmio_io.asm',         title: '3. MMIO 入出力ポート加算カウンタ',                     usesDisplay: false },
    { id: 'display_demo',    file: 'samples/display_demo.asm',    title: '4. 16色カラーディスプレイ描画デモ (MMIO)',             usesDisplay: true, displaySize: 32 },
    { id: 'othello',         file: 'samples/othello.asm',         title: '5. オセロ (3手読みαβ AI対戦 / 64×64 / コントローラー)', usesDisplay: true, displaySize: 64, preferMaxSpeed: true }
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
