; ============================================
; MOF-ST8C サンプル7: 16色グラデーション描画
; デフォルト設定: X=OUT 0x0, Y=OUT 0x1, COLOR=OUT 0x2 (32x32)
; 色コードピンの bit6 (0x40) を 1 にして書き込むことで画面を更新します
; ============================================
#define PORT_X      0x0
#define PORT_Y      0x1
#define PORT_C      0x2
#define CMD_REFRESH 0x40
#define SIZE        32

        LDI CMD_REFRESH, R7 ; 画面更新コマンド (bit6=1)

        ; 1. バックバッファ全体を色 0x1 でフィルし、画面更新
        LDI 0x81, R1
        PST PORT_C, R1
        PST PORT_C, R7

        ; 2. 32x32 の領域に (X + Y) & 0x0F の16色グラデーションを描画
        LDI 0x0F, R5        ; 下位4bitマスク
        LDI SIZE, R6        ; 終了サイズ = 32
        LDI 0, R2           ; Y = 0
RowLoop:
        PST PORT_Y, R2      ; Y座標ピンへ出力
        LDI 0, R1           ; X = 0
ColLoop:
        PST PORT_X, R1      ; X座標ピンへ出力
        ADD R1, R2, R3      ; R3 = X + Y
        AND R5, R3          ; R3 = (X + Y) & 0x0F (色コード 0〜15)
        PST PORT_C, R3      ; バックバッファへピクセル書き込み
        ADI 1, R1           ; X++
        SUB R1, R6, R0      ; X == SIZE ? (R0書き込みでフラグのみ更新)
        JMP ColLoop, NZ

        PST PORT_C, R7      ; 1行描画ごとに画面更新 (bit6=1)
        ADI 1, R2           ; Y++
        SUB R2, R6, R0      ; Y == SIZE ?
        JMP RowLoop, NZ

        HLT
