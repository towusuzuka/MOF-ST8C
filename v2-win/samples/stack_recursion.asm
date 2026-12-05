; ==========================================================
; MOF-ST8C v2 サンプル2: 統一スタック (PUSH/POP) & 再帰総和
; 再帰関数 Sum(N) = 1 + 2 + ... + N を Page 1 統一スタックで計算します
; 結果: Sum(10) = 55 (0x37) → MMIO OUT0 (0xF0) & MEM[0x0000]
; ==========================================================
#define MMIO_OUT0   0xF0
#define INPUT_N     10

        LDI  INPUT_N, R1        ; 引数 N = 10
        CAL  RecSum             ; 長距離コール (2B戻り先をPage 1スタックへ)
        MST  MMIO_OUT0, R2      ; OUT0 = 0x37 (55)
        MST  0x00, R2           ; ゼロページ MEM[0x0000] = 0x37
        HLT

; --- 再帰サブルーチン RecSum(R1=n) -> R2=sum(1..n) ---
RecSum:
        CMPI 0, R1              ; n == 0 ?
        BR   BaseCase, ZE       ; 0ならベースケースへ

        PUSH R1                 ; 現在の n を統一スタック(Page 1)へ退避
        ADI  -1, R1             ; n - 1
        CAL  RecSum             ; RecSum(n - 1) -> R2
        POP  R1                 ; 退避していた n を復元
        ADD  R2, R1, R2         ; R2 = RecSum(n - 1) + n
        RET

BaseCase:
        LDI  0, R2              ; Sum(0) = 0
        RET
