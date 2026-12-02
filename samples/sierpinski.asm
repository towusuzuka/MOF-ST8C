; ============================================
; MOF-ST8C サンプル9: サーピンズキーの三角形 (フラクタル)
; デフォルト設定: X=OUT 0x0, Y=OUT 0x1, COLOR=OUT 0x2 (32x32)
; 条件 (X AND Y) == 0 を満たすピクセルのみを描画するとフラクタルが現れます！
; bit6 (0x40) の書き込みで画面を更新します
; ============================================
#define PORT_X      0x0
#define PORT_Y      0x1
#define PORT_C      0x2
#define CMD_REFRESH 0x40
#define SIZE        32

        LDI CMD_REFRESH, R9 ; 画面更新コマンド (bit6=1)
        LDI 0x80, R1        ; バックバッファ全体を黒 (0x0) でフィル
        PST PORT_C, R1
        PST PORT_C, R9      ; 画面更新

        LDI SIZE, R6
        LDI 0x07, R7        ; 下位3bitマスク
        LDI 0x08, R8        ; 高輝度ビット (色 0x8〜0xF)
        LDI 0, R2           ; Y = 0
SierpRow:
        PST PORT_Y, R2
        LDI 0, R1           ; X = 0
SierpCol:
        ADD R0, R1, R3      ; R3 = X
        AND R2, R3          ; R3 = X AND Y
        JMP SierpSkip, NZ   ; 0以外なら黒のままスキップ
        PST PORT_X, R1
        ADD R0, R1, R4      ; 色 = ((X XOR Y) & 0x07) | 0x08
        XOR R2, R4
        AND R7, R4
        OR  R8, R4
        PST PORT_C, R4      ; バックバッファへ描画
SierpSkip:
        ADI 1, R1
        SUB R1, R6, R0
        JMP SierpCol, NZ
        PST PORT_C, R9      ; 1行描画ごとに画面更新 (bit6=1)
        ADI 1, R2
        SUB R2, R6, R0
        JMP SierpRow, NZ

        HLT
