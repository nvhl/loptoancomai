export interface VietnamBankInfo {
  readonly bin: string;
  readonly shortName: string;
  readonly name: string;
}

export const VIETNAM_BANKS: ReadonlyArray<VietnamBankInfo> = [
  { bin: "970436", shortName: "VCB", name: "Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)" },
  { bin: "970415", shortName: "VietinBank", name: "Ngân hàng TMCP Công thương Việt Nam (VietinBank)" },
  { bin: "970418", shortName: "BIDV", name: "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam (BIDV)" },
  { bin: "970405", shortName: "Agribank", name: "Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam (Agribank)" },
  { bin: "970407", shortName: "Techcombank", name: "Ngân hàng TMCP Kỹ thương Việt Nam (Techcombank)" },
  { bin: "970422", shortName: "MB", name: "Ngân hàng TMCP Quân đội (MB Bank)" },
  { bin: "970416", shortName: "ACB", name: "Ngân hàng TMCP Á Châu (ACB)" },
  { bin: "970432", shortName: "VPBank", name: "Ngân hàng TMCP Việt Nam Thịnh Vượng (VPBank)" },
  { bin: "970423", shortName: "TPBank", name: "Ngân hàng TMCP Tiên Phong (TPBank)" },
  { bin: "970403", shortName: "Sacombank", name: "Ngân hàng TMCP Sài Gòn Thương Tín (Sacombank)" },
  { bin: "970441", shortName: "VIB", name: "Ngân hàng TMCP Quốc tế Việt Nam (VIB)" },
  { bin: "970437", shortName: "HDBank", name: "Ngân hàng TMCP Phát triển TP.HCM (HDBank)" },
  { bin: "970448", shortName: "OCB", name: "Ngân hàng TMCP Phương Đông (OCB)" },
  { bin: "970426", shortName: "MSB", name: "Ngân hàng TMCP Hàng Hải Việt Nam (MSB)" },
  { bin: "970443", shortName: "SHB", name: "Ngân hàng TMCP Sài Gòn - Hà Nội (SHB)" },
] as const;
