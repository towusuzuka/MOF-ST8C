; ============================================
; MOF-ST8C サンプル4: 8bit乗算 (シフト＆加算)
; 入力ポート 0x0 × 入力ポート 0x1 を計算して 出力ポート 0x0 と MEM[0x00] に出力
; 入力ポートが 00 の場合はデフォルト値 7 × 6 = 42 (0x2A) を計算します
; ============================================
#define DEF_A 7
#define DEF_B 6

        PLD 0x0, R1         ; A = IN[0x0]
        ADD R1, R0, R0      ; A == 0 ?
        JMP HasA, NZ
        LDI DEF_A, R1       ; 未入力なら 7
HasA:
        PLD 0x1, R2         ; B = IN[0x1]
        ADD R2, R0, R0      ; B == 0 ?
        JMP HasB, NZ
        LDI DEF_B, R2       ; 未入力なら 6
HasB:
        LDI 0, R3           ; 結果 (積) = 0
        LDI 0x01, R4        ; LSB確認マスク = 0x01

MulLoop:
        ADD R2, R0, R0      ; B == 0 なら終了
        JMP MulDone, ZE
        ADD R0, R2, R5      ; R5 = B
        AND R4, R5          ; R5 = B & 1
        JMP MulSkip, ZE     ; 最下位ビットが 0 なら加算スキップ
        ADD R3, R1, R3      ; 結果 += A
MulSkip:
        ADD R1, R1, R1      ; A = A << 1 (左シフト)
        RSH R2, R2          ; B = B >> 1 (論理右シフト)
        JMP MulLoop

MulDone:
        PST 0x0, R3         ; 結果を出力ポート 0x0 へ
        MST 0x00, R3        ; MEM[0x00] にも保存
        HLT
