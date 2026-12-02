; ============================================
; MOF-ST8C サンプル3: サブルーチン (CAL/RET) & シフト演算
; 入力値 0b10110100 の1のビット数を数えて 出力ポート0x1 に表示
; ============================================
#define TARGET_VAL 0b10110100

        LDI TARGET_VAL, R1  ; 検査対象の8bit値
        PST 0x0, R1         ; 元の値をポート0x0へ出力
        CAL PopCount        ; サブルーチン呼び出し
        PST 0x1, R2         ; ビット数結果をポート0x1へ出力
        MST 0x10, R2        ; メモリ0x10にも保存
        HLT

; --- サブルーチン: R1の立っているビット数をR2に返す ---
PopCount:
        LDI 0, R2           ; カウント = 0
        LDI 0x01, R3        ; ビットマスク = 0x01
CountLoop:
        ADD R1, R0, R0      ; R1 == 0 かチェック (R0書き込みでフラグのみ更新)
        JMP CountEnd, ZE    ; ゼロなら終了
        ADD R0, R1, R4      ; R4 = R1
        AND R3, R4          ; R4 = R1 & 1
        JMP SkipInc, ZE     ; 最下位ビットが0ならスキップ
        ADI 1, R2           ; カウント++
SkipInc:
        RSH R1, R1          ; R1 = R1 >> 1 (論理右シフト)
        JMP CountLoop
CountEnd:
        RET
