; ============================================
; MOF-ST8C サンプル2: フィボナッチ数列 (8bit)
; データメモリ 0x00〜 にフィボナッチ数列を格納します
; 8bitオーバーフロー(キャリー発生)で停止します
; ============================================
#define MEM_BASE 0x00

        LDI 0, R1           ; F(0) = 0
        LDI 1, R2           ; F(1) = 1
        LDI MEM_BASE, R4    ; 書き込み先アドレス

        MST R4, 0, R1       ; MEM[0] = 0
        MST R4, 1, R2       ; MEM[1] = 1
        ADI 2, R4           ; 次の格納位置 = 2

FibLoop:
        ADD R1, R2, R3      ; R3 = R1 + R2 (桁上げでC=1)
        JMP Done, CA        ; キャリー発生なら終了
        MST R4, 0, R3       ; MEM[R4] = R3
        PST 0x0, R3         ; 出力ポート0x0にも表示
        ADD R0, R2, R1      ; R1 = R2
        ADD R0, R3, R2      ; R2 = R3
        ADI +1, R4          ; アドレス++
        JMP FibLoop         ; AL省略可

Done:
        HLT
