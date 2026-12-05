; ==========================================================
; MOF-ST8C v2 サンプル4: 16色カラーディスプレイ描画デモ (MMIO)
; デフォルト接続: X=0xF0, Y=0xF1, COLOR=0xF2 (32x32)
; v2 の CMPI / BR / MST (Page 0 MMIO) と bit6 (0x40) 画面更新を使用
; ==========================================================
#define MMIO_X      0xF0
#define MMIO_Y      0xF1
#define MMIO_C      0xF2
#define CMD_REFRESH 0x40
#define SIZE        32

        LDI  CMD_REFRESH, R7    ; 画面更新コマンド (bit6 = 1)
        LDI  0x0F, R5           ; 色コード下位4bitマスク

        ; 1. バックバッファ全体を色 0x1 でフィル → 画面更新
        LDI  0x81, R1
        MST  MMIO_C, R1
        MST  MMIO_C, R7

        ; 2. 32x32 グラデーション描画 (CMPI でレジスタ消費なし!)
        LDI  0, R2              ; Y = 0
RowLoop:
        MST  MMIO_Y, R2
        LDI  0, R1              ; X = 0
ColLoop:
        MST  MMIO_X, R1
        ADD  R1, R2, R3         ; R3 = X + Y
        AND  R5, R3             ; R3 = (X + Y) & 0x0F
        MST  MMIO_C, R3         ; バックバッファへ描画
        ADI  1, R1
        CMPI SIZE, R1           ; X == 32 ?
        BR   ColLoop, NZ

        MST  MMIO_C, R7         ; 1行描画ごとに画面更新 (bit6 = 1)
        ADI  1, R2
        CMPI SIZE, R2           ; Y == 32 ?
        BR   RowLoop, NZ

        HLT
