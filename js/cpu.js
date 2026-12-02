(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C = root.MOF_ST8C || {});

  class MofSt8cCpu {
    constructor() {
      this.regs = new Uint8Array(16);
      this.mem = new Uint8Array(256);
      this.callStack = new Uint16Array(256);
      this.inPorts = new Uint8Array(16);
      this.outPorts = new Uint8Array(16);
      this.onOutPortWrite = null;
      this.resetProcessor();
    }

    /** Reset everything EXCEPT input ports */
    resetProcessor() {
      this.regs.fill(0);
      this.mem.fill(0);
      this.callStack.fill(0);
      this.outPorts.fill(0);
      this.pc = 0;
      this.sp = 0;
      this.flags = { Z: 0, C: 0, S: 0, E: 0 };
      this.cycles = 0;
      this.lastChangedReg = -1;
      this.lastMemWrite = -1;
      this.lastMemRead = -1;
      this.lastOutPort = -1;
      this.halted = false;
      this.error = null;
    }

    /** Reset PC only */
    resetPC() {
      this.pc = 0;
      this.halted = false;
      this.error = null;
    }

    writeReg(idx, value) {
      const v = value & 0xFF;
      if (idx !== 0) {
        this.regs[idx] = v;
        this.lastChangedReg = idx;
      } else {
        this.regs[0] = 0;
      }
    }

    updateFlags(result, carry) {
      const r = result & 0xFF;
      this.flags.Z = r === 0 ? 1 : 0;
      this.flags.C = carry ? 1 : 0;
      this.flags.S = (r & 0x80) !== 0 ? 1 : 0;
      this.flags.E = (r & 1) === 0 ? 1 : 0;
    }

    checkCond(cond) {
      const f = this.flags;
      switch (cond) {
        case 'AL': return true;
        case 'EV': return f.E === 1;
        case 'PO': return f.S === 0;
        case 'NE': return f.S === 1;
        case 'ZE': return f.Z === 1;
        case 'NZ': return f.Z === 0;
        case 'CA': return f.C === 1;
        case 'NC': return f.C === 0;
        default: return false;
      }
    }

    /** Execute a single instruction at current PC. Returns 'ok' | 'halted' | 'error' */
    step(program) {
      const { hex4 } = NS;
      this.lastChangedReg = -1;
      this.lastMemWrite = -1;
      this.lastMemRead = -1;
      this.lastOutPort = -1;

      const instr = program.get(this.pc);
      if (!instr) {
        this.halted = true;
        return 'halted';
      }

      this.cycles++;
      this.regs[0] = 0;

      switch (instr.op) {
        case 'NOP':
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';

        case 'HLT':
          this.halted = true;
          return 'halted';

        case 'JMP_REL':
        case 'CAL_REL': {
          if (this.checkCond(instr.cond)) {
            if (instr.isCall) {
              if (this.sp >= 256) {
                this.error = `コールスタック オーバーフロー (PC=0x${hex4(this.pc)}, SP=0x${this.sp.toString(16).toUpperCase()})`;
                this.halted = true;
                return 'error';
              }
              this.callStack[this.sp] = this.pc;
              this.sp++;
            }
            this.pc = (this.pc + instr.offset) & 0xFFFF;
          } else {
            this.pc = (this.pc + 1) & 0xFFFF;
          }
          return 'ok';
        }

        case 'JMP_ABS':
        case 'CAL_ABS': {
          if (this.checkCond(instr.cond)) {
            if (instr.isCall) {
              if (this.sp >= 256) {
                this.error = `コールスタック オーバーフロー (PC=0x${hex4(this.pc)}, SP=0x${this.sp.toString(16).toUpperCase()})`;
                this.halted = true;
                return 'error';
              }
              this.callStack[this.sp] = this.pc;
              this.sp++;
            }
            const target = ((this.regs[instr.high] << 8) | this.regs[instr.low]) & 0xFFFF;
            this.pc = target;
          } else {
            this.pc = (this.pc + 1) & 0xFFFF;
          }
          return 'ok';
        }

        case 'RET': {
          if (this.sp <= 0) {
            this.error = `コールスタック アンダーフロー (PC=0x${hex4(this.pc)}, SP=0x00)`;
            this.halted = true;
            return 'error';
          }
          this.sp--;
          this.pc = (this.callStack[this.sp] + 1) & 0xFFFF;
          return 'ok';
        }

        case 'MLD_ABS': {
          const val = this.mem[instr.addr];
          this.lastMemRead = instr.addr;
          this.writeReg(instr.reg, val);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'MLD_IDX': {
          const ea = (this.regs[instr.base] + instr.offset) & 0xFF;
          const val = this.mem[ea];
          this.lastMemRead = ea;
          this.writeReg(instr.reg, val);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'MST_ABS': {
          this.mem[instr.addr] = this.regs[instr.reg];
          this.lastMemWrite = instr.addr;
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'MST_IDX': {
          const ea = (this.regs[instr.base] + instr.offset) & 0xFF;
          this.mem[ea] = this.regs[instr.reg];
          this.lastMemWrite = ea;
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'PLD': {
          this.writeReg(instr.reg, this.inPorts[instr.port]);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'PST': {
          const val = this.regs[instr.reg];
          this.outPorts[instr.port] = val;
          this.lastOutPort = instr.port;
          if (this.onOutPortWrite) {
            this.onOutPortWrite(instr.port, val, this.outPorts);
          }
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'LDI': {
          const res = instr.imm & 0xFF;
          this.writeReg(instr.dest, res);
          this.updateFlags(res, 0);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'ADI': {
          const sum = this.regs[instr.dest] + (instr.imm & 0xFF);
          const res = sum & 0xFF;
          const carry = sum > 0xFF ? 1 : 0;
          this.writeReg(instr.dest, res);
          this.updateFlags(res, carry);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'ADD': {
          const sum = this.regs[instr.srcA] + this.regs[instr.srcB];
          const res = sum & 0xFF;
          const carry = sum > 0xFF ? 1 : 0;
          this.writeReg(instr.dest, res);
          this.updateFlags(res, carry);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'SUB': {
          const a = this.regs[instr.srcA];
          const b = this.regs[instr.srcB];
          const res = (a - b) & 0xFF;
          const borrow = a < b ? 1 : 0;
          this.writeReg(instr.dest, res);
          this.updateFlags(res, borrow);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'ALU2': {
          const s = this.regs[instr.src];
          const d = this.regs[instr.dest];
          let res = 0;
          switch (instr.subtype) {
            case 'RSH':  res = (s >>> 1) & 0xFF; break;
            case 'RSA':  res = ((s & 0x80) | (s >>> 1)) & 0xFF; break;
            case 'OR':   res = (d | s) & 0xFF; break;
            case 'NOR':  res = (~(d | s)) & 0xFF; break;
            case 'AND':  res = (d & s) & 0xFF; break;
            case 'NAND': res = (~(d & s)) & 0xFF; break;
            case 'XOR':  res = (d ^ s) & 0xFF; break;
            case 'XNOR': res = (~(d ^ s)) & 0xFF; break;
          }
          this.writeReg(instr.dest, res);
          this.updateFlags(res, 0);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        default:
          this.error = `未知の内部命令: ${instr.op}`;
          this.halted = true;
          return 'error';
      }
    }
  }

  NS.MofSt8cCpu = MofSt8cCpu;
})(typeof globalThis !== 'undefined' ? globalThis : window);
