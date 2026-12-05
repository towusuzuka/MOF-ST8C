; ============================================
; MOF-ST8C サンプル5: バブルソート (配列メモリ整列)
; MEM[0x00]〜MEM[0x07] に8個の未整列データを書き込み、昇順に並べ替えます
; 整列後: 04 08 12 33 55 7F 9A E0
; ============================================
        ; 初期データを MEM[0x00..0x07] に格納
        LDI 0x55, R1
        MST 0x00, R1
        LDI 0x12, R1
        MST 0x01, R1
        LDI 0x9A, R1
        MST 0x02, R1
        LDI 0x04, R1
        MST 0x03, R1
        LDI 0x7F, R1
        MST 0x04, R1
        LDI 0x33, R1
        MST 0x05, R1
        LDI 0xE0, R1
        MST 0x06, R1
        LDI 0x08, R1
        MST 0x07, R1

        LDI 7, R1           ; 外側ループ上限 (要素数 - 1 = 7)
OuterLoop:
        LDI 0, R2           ; 内側インデックス i = 0
InnerLoop:
        MLD R2, 0, R3       ; R3 = MEM[i]
        MLD R2, 1, R4       ; R4 = MEM[i + 1]
        SUB R4, R3, R0      ; MEM[i+1] - MEM[i] (MEM[i+1] < MEM[i] ならボロー C=1)
        JMP NoSwap, NC      ; すでに昇順ならスワップしない
        MST R2, 0, R4       ; MEM[i]     = R4
        MST R2, 1, R3       ; MEM[i + 1] = R3
NoSwap:
        ADI 1, R2           ; i++
        SUB R2, R1, R0      ; i == 上限 ?
        JMP InnerLoop, NZ

        ADI -1, R1          ; 上限--
        JMP OuterLoop, NZ   ; 上限 > 0 なら継続

        HLT
