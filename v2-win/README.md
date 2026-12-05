# MOF-ST8C v2 Windows ネイティブシミュレーター (`v2-win`)

C# / .NET 9 + WPF で実装した **MOF-ST8C v2** の高速 Windows デスクトップシミュレーターです。

## 起動方法

ビルド済み実行ファイルをそのままダブルクリック、または PowerShell から起動できます：

```powershell
# 直接起動 (ビルド済み Release 版)
.\v2-win\MofSt8cV2.App\bin\Release\net9.0-windows\MofSt8cV2.App.exe

# ソースからビルド＆起動
dotnet run --project .\v2-win\MofSt8cV2.App\MofSt8cV2.App.csproj -c Release

# 自動テスト＆速度ベンチマーク実行
dotnet run --project .\v2-win\MofSt8cV2.Tests\MofSt8cV2.Tests.csproj -c Release
```

## 主な機能

- **超高速 CPU 実行エンジン (`MofSt8cV2.Core`)**:
  - 事前デコード配列 (`DecodedInstr[]`)＋GC ゼロのホットループにより **200 MHz 超** のスループットを実現。
  - 3手読み α-β AI オセロの 60 手フル対局（約 1,255 万クロック）が約 0.25 秒で完走。
- **Minecraft 実機モード（可変物理メモリ＆バスエラー検知）**:
  - ツールバーから物理 RAM 上限（`1KB / 2KB / 4KB / 64KB`）および物理 ROM 上限（`256W / 2K / 4K / 64K`）を切替可能。
  - 範囲外アクセスやスタック溢れ発生時に **`ERR_STACK` / `ERR_RAM` / `ERR_ROM`** ランプが赤く点灯して安全停止します。
- **60fps 16色カラーディスプレイ＋スプライト VRAM**:
  - `OUT 0xF0..0xF2`（ダブルバッファ描画）に加え、`OUT 0xF3`（スロット選択/描画トリガ）・`OUT 0xF4`（CHR-RAM ストリーム転送）によるハードウェアスプライト描画に対応。
- **低遅延 仮想コントローラー (`IN 0xE0`)**:
  - 画面上の十字キー／A・B ボタン操作と、Windows ネイティブのキーボード操作（矢印キー＋`Z`/`X`）に対応。
- **16bit バイナリ出力**:
  - 実機 ROM 書き込み用に 16bit 2進数テキスト（`.txt`）および Raw バイナリ（`.bin`）を出力可能。
