; ============================================
; MOF-ST8C サンプル6: バイナリ演算・シフト・フラグ確認
; ステップ実行で ZERO / CARRY / SIGN / EVEN フラグの変化を確認できます
; 結果は MEM[0x00]〜MEM[0x09] に順番に格納されます
; ============================================
        LDI 0b10101010, R1  ; R1 = 0xAA (10101010)
        LDI 0b11001100, R2  ; R2 = 0xCC (11001100)

        ADD R1, R2, R3      ; 0xAA + 0xCC = 0x76 (C=1, E=1)
        MST 0x00, R3
        SUB R1, R2, R3      ; 0xAA - 0xCC = 0xDE (ボロー C=1, S=1, E=1)
        MST 0x01, R3
        RSH R1, R3          ; 論理右シフト: 0xAA >> 1 = 0x55 (C=0, S=0)
        MST 0x02, R3
        RSA R1, R3          ; 算術右シフト: 0xAA >> 1 = 0xD5 (符号維持 S=1, C=0)
        MST 0x03, R3

        ADD R0, R2, R3
        OR  R1, R3          ; 0xCC OR   0xAA = 0xEE
        MST 0x04, R3
        ADD R0, R2, R3
        NOR R1, R3          ; 0xCC NOR  0xAA = 0x11
        MST 0x05, R3
        ADD R0, R2, R3
        AND R1, R3          ; 0xCC AND  0xAA = 0x88
        MST 0x06, R3
        ADD R0, R2, R3
        NAND R1, R3         ; 0xCC NAND 0xAA = 0x77
        MST 0x07, R3
        ADD R0, R2, R3
        XOR R1, R3          ; 0xCC XOR  0xAA = 0x66
        MST 0x08, R3
        ADD R0, R2, R3
        XNOR R1, R3         ; 0xCC XNOR 0xAA = 0x99
        MST 0x09, R3

        HLT
