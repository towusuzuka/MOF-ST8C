; ============================================
; MOF-ST8C サンプル8: 16色カラーバー & チェッカーパターン
; デフォルト設定: X=OUT 0x0, Y=OUT 0x1, COLOR=OUT 0x2 (32x32)
; 上半分: 16色カラーバー (0x0〜0xF) / 下半分: 2x2 チェッカーボード
; bit6 (0x40) の書き込みで画面を更新します
; ============================================
#define PORT_X      0x0
#define PORT_Y      0x1
#define PORT_C      0x2
#define CMD_REFRESH 0x40

        LDI 32, R6          ; 幅 = 32
        LDI 16, R7          ; 上下境界 Y = 16
        LDI CMD_REFRESH, R9 ; 画面更新コマンド (bit6=1)
        LDI 0, R2           ; Y = 0

; --- 上半分 (Y = 0..15): 16色カラーバー ---
BarRow:
        PST PORT_Y, R2
        LDI 0, R1           ; X = 0
BarCol:
        PST PORT_X, R1
        RSH R1, R3          ; 色コード = X >> 1 (各色2px幅)
        PST PORT_C, R3      ; バックバッファへ描画
        ADI 1, R1
        SUB R1, R6, R0
        JMP BarCol, NZ
        PST PORT_C, R9      ; 1行描画ごとに画面更新
        ADI 1, R2
        SUB R2, R7, R0
        JMP BarRow, NZ

; --- 下半分 (Y = 16..31): 2x2 チェッカーボード ---
        LDI 0x01, R5        ; パリティマスク
ChkRow:
        PST PORT_Y, R2
        LDI 0, R1           ; X = 0
ChkCol:
        PST PORT_X, R1
        RSH R1, R3          ; R3 = X >> 1
        RSH R2, R4          ; R4 = Y >> 1
        XOR R4, R3          ; R3 = (X>>1) ^ (Y>>1)
        AND R5, R3          ; 最下位ビットで市松判定
        JMP ChkDark, NZ
        LDI 0x0F, R8        ; 白 (0xF)
        JMP ChkDraw
ChkDark:
        LDI 0x01, R8        ; 濃青 (0x1)
ChkDraw:
        PST PORT_C, R8      ; バックバッファへ描画
        ADI 1, R1
        SUB R1, R6, R0
        JMP ChkCol, NZ
        PST PORT_C, R9      ; 1行描画ごとに画面更新
        ADI 1, R2
        SUB R2, R6, R0
        JMP ChkRow, NZ

        HLT
