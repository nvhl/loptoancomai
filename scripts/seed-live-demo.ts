import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  AttemptStatus,
  AttendanceStatus,
  EnrollmentStatus,
  InvoiceStatus,
  Prisma,
  type PrismaClient,
  TrialLeadStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import {
  getTodayVnDateString,
  parseVnDateStringToDbDate,
} from "@/modules/attendance/dates";
import { hashPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";
import { createR2Client } from "@/modules/storage/r2";
import { getVnPeriodMonth } from "@/modules/tuition/bank-routing";
import { seedQaWorld, type QaSeedResult } from "../e2e/helpers/qa-seed";

function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function buildMultiLinePdf(title: string, lines: string[]): Buffer {
  const ops: string[] = [
    "BT",
    "/F1 15 Tf",
    "48 790 Td",
    `(${escapePdfText(title)}) Tj`,
    "/F1 10.5 Tf",
    "0 -26 Td",
  ];

  for (const line of lines) {
    ops.push(`(${escapePdfText(line)}) Tj`);
    ops.push("0 -17 Td");
  }
  ops.push("ET");

  const streamContent = ops.join("\n");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, "utf8")} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  const header = "%PDF-1.4\n";
  const chunks: string[] = [header];
  const offsets: number[] = [0];
  let cursor = Buffer.byteLength(header, "utf8");

  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += Buffer.byteLength(obj, "utf8");
  }

  const xrefStart = cursor;
  const xrefRows = ["0000000000 65535 f \n"];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefRows.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }

  const trailer = `xref\n0 ${offsets.length}\n${xrefRows.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(trailer);
  return Buffer.from(chunks.join(""), "utf8");
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32Bytes(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildDemoSheetPng(
  headerRgb: [number, number, number],
  width = 480,
  height = 640,
  pageSeed = 1
): Buffer {
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const [hr, hg, hb] = headerRgb;

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 3;
      let r = 252;
      let g = 251;
      let b = 247;

      if (y < 64) {
        r = hr;
        g = hg;
        b = hb;
        if (y >= 24 && y <= 40 && x >= 28 && x <= 210 && x % 14 < 10) {
          r = 255;
          g = 255;
          b = 255;
        }
      } else if (x === 56 || x === 57) {
        r = 252;
        g = 165;
        b = 165;
      } else if ((y - 64) % 28 === 0) {
        r = 219;
        g = 234;
        b = 254;
      } else if (y > 96 && y < height - 56 && x > 74 && x < width - 48) {
        const lineIndex = Math.floor((y - 64) / 28);
        const offsetInLine = (y - 64) % 28;
        const maxLineLen =
          width - 96 - ((lineIndex * 53 + pageSeed * 37) % 5) * 36;
        if (
          lineIndex % 2 === 1 &&
          offsetInLine >= 12 &&
          offsetInLine <= 16 &&
          x < 74 + maxLineLen &&
          (x + lineIndex * 11 + pageSeed * 7) % 23 < 17
        ) {
          r = 30;
          g = 41;
          b = 59;
        }
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

async function ensureTenantCustomDomain(
  prisma: PrismaClient,
  tenantId: string,
  fallbackDomain: string
): Promise<string> {
  const existing = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { customDomain: true },
  });
  const targetDomain = existing?.customDomain?.trim().toLowerCase() || fallbackDomain;
  if (!existing?.customDomain) {
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { customDomain: targetDomain },
    });
  }
  return targetDomain;
}

interface ExtraAssetKeys {
  essayHs1Key: string;
  essayHs4Page1Key: string;
  essayHs4Page2Key: string;
  receiptHs4Key: string;
  receiptHs7BatchKey: string;
}

function shiftPeriodMonth(periodMonth: string, deltaMonths: number): string {
  const [yearRaw, monthRaw] = periodMonth.split("-");
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const date = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  const nextYear = date.getUTCFullYear();
  const nextMonth = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${nextYear}-${nextMonth}`;
}

export async function enrichLiveDemoWorld(
  prisma: PrismaClient,
  seed: QaSeedResult,
  cleanExtras: boolean
): Promise<ExtraAssetKeys> {
  const now = new Date();
  const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const studentPasswordHash = await hashPassword("Student@2026");

  const tenantAId = seed.tenantA.id;
  const tenantBId = seed.tenantB.id;
  const ca1Id = seed.tenantA.classGroups.ca1.id;
  const ca2Id = seed.tenantA.classGroups.ca2.id;
  const bankA1Id = seed.tenantA.bankAccounts[0]?.id ?? "qa-bank-a-1";
  const gdptExamId = seed.tenantA.exams.gdpt2018.id;
  const trialExamId = seed.tenantA.exams.trial.id;
  const lessonAId = seed.tenantA.course.lessonId;
  const teacherAUserId = seed.tenantA.teacher.userId;
  const hs1UserId = seed.tenantA.students.hs1.userId;
  const hs2UserId = seed.tenantA.students.hs2.userId;

  await ensureTenantCustomDomain(
    prisma,
    tenantAId,
    process.env.CO_MAI_DOMAIN?.trim().toLowerCase() || "loptoancomai.io.vn"
  );
  await ensureTenantCustomDomain(
    prisma,
    tenantBId,
    process.env.CO_KIM_NGA_DOMAIN?.trim().toLowerCase() || "loptoancokimnga.io.vn"
  );

  await prisma.siteSetting.update({
    where: { tenantId: tenantAId },
    data: {
      kpiItemsJson: toJsonValue([
        {
          label: "Kinh nghiệm luyện thi",
          value: "12+ năm",
          sublabel: "Chuyên Toán THPT & ĐGNL",
        },
        {
          label: "Học sinh đạt 8.5+",
          value: "94%",
          sublabel: "Kỳ thi TN THPT 2026",
        },
        {
          label: "Học sinh theo học",
          value: "350+",
          sublabel: "Mỗi năm học",
        },
        {
          label: "Chấm chữa tự luận",
          value: "100%",
          sublabel: "Nhận xét chi tiết từng bài",
        },
      ]),
      freeResourcesJson: toJsonValue([
        {
          id: "res-1",
          gradeLevel: "Lớp 12",
          title: "Sổ tay Công thức Giải tích & Hình Oxyz 12",
          url: "https://moet.gov.vn",
          description: "Tóm tắt trọng tâm ôn thi THPT Quốc gia",
        },
        {
          id: "res-2",
          gradeLevel: "Lớp 12",
          title: "Bộ đề minh họa cấu trúc mới GDPT 2018",
          url: "https://vietjack.com",
          description: "4 phần Trắc nghiệm - Đúng/Sai - Trả lời ngắn - Tự luận",
        },
      ]),
      honorRollConfigJson: toJsonValue({
        examIds: [gdptExamId],
        topN: 5,
      }),
    },
  });

  await prisma.classGroup.update({
    where: { id: ca1Id },
    data: {
      scheduleText: "Thứ 2 · 17:30 | Thứ 4 · 17:30 | Thứ 6 · 17:30",
      zaloGroupUrl: "https://zalo.me/g/loptoancomai12c1",
    },
  });
  await prisma.classGroup.update({
    where: { id: ca2Id },
    data: {
      scheduleText: "Thứ 3 · 19:30 | Thứ 5 · 19:30 | Thứ 7 · 19:30",
      zaloGroupUrl: "https://zalo.me/g/loptoancomai12c2",
    },
  });

  await prisma.user.update({
    where: { id: hs1UserId },
    data: { parentPhone: "0909111101" },
  });
  await prisma.user.update({
    where: { id: hs2UserId },
    data: { parentPhone: "0909111102" },
  });

  const extraStudents = [
    {
      key: "hs4" as const,
      id: "demo-student-a-hs4",
      phone: normalizeVnPhone("0911111104"),
      parentPhone: "0909111104",
      fullName: "Đặng Quốc Anh",
      schoolGrade: "Lớp 12A1",
      classGroupId: ca1Id,
      enrollmentId: "demo-enroll-a-hs4",
      status: EnrollmentStatus.ACTIVE,
    },
    {
      key: "hs5" as const,
      id: "demo-student-a-hs5",
      phone: normalizeVnPhone("0911111105"),
      parentPhone: "0909111105",
      fullName: "Lê Ngọc Hân",
      schoolGrade: "Lớp 12A1",
      classGroupId: ca1Id,
      enrollmentId: "demo-enroll-a-hs5",
      status: EnrollmentStatus.ACTIVE,
      customTuitionAmount: 500_000,
      customTuitionNote: "Ưu đãi học sinh giỏi Toán cấp Tỉnh",
    },
    {
      key: "hs6" as const,
      id: "demo-student-a-hs6",
      phone: normalizeVnPhone("0911111106"),
      parentPhone: "0909111106",
      fullName: "Vũ Minh Tuấn",
      schoolGrade: "Lớp 12A4",
      classGroupId: ca2Id,
      enrollmentId: "demo-enroll-a-hs6",
      status: EnrollmentStatus.PENDING,
      customTuitionAmount: null,
      customTuitionNote: null,
    },
    {
      key: "hs7" as const,
      id: "demo-student-a-hs7",
      phone: normalizeVnPhone("0911111107"),
      parentPhone: "0909111107",
      fullName: "Phan Gia Huy",
      schoolGrade: "Lớp 12A1",
      classGroupId: ca1Id,
      enrollmentId: "demo-enroll-a-hs7",
      status: EnrollmentStatus.ACTIVE,
      customTuitionAmount: null,
      customTuitionNote: null,
    },
  ];

  const extraUserIds: Record<"hs4" | "hs5" | "hs6" | "hs7", string> = {
    hs4: "",
    hs5: "",
    hs6: "",
    hs7: "",
  };

  for (const s of extraStudents) {
    const upsertedUser = await prisma.user.upsert({
      where: {
        tenantId_phone: { tenantId: tenantAId, phone: s.phone },
      },
      create: {
        id: s.id,
        tenantId: tenantAId,
        phone: s.phone,
        parentPhone: s.parentPhone,
        passwordHash: studentPasswordHash,
        fullName: s.fullName,
        schoolGrade: s.schoolGrade,
        role: UserRole.STUDENT,
        mustChangePassword: false,
        isActive: true,
      },
      update: {
        parentPhone: s.parentPhone,
        passwordHash: studentPasswordHash,
        fullName: s.fullName,
        schoolGrade: s.schoolGrade,
        role: UserRole.STUDENT,
        mustChangePassword: false,
        isActive: true,
      },
      select: { id: true },
    });

    extraUserIds[s.key] = upsertedUser.id;

    await prisma.enrollment.upsert({
      where: {
        userId_classGroupId: {
          userId: upsertedUser.id,
          classGroupId: s.classGroupId,
        },
      },
      create: {
        id: s.enrollmentId,
        userId: upsertedUser.id,
        classGroupId: s.classGroupId,
        status: s.status,
        manualAccessUntil: null,
        customTuitionAmount:
          "customTuitionAmount" in s ? s.customTuitionAmount : null,
        customTuitionNote:
          "customTuitionNote" in s ? s.customTuitionNote : null,
      },
      update: {
        status: s.status,
        manualAccessUntil: null,
        customTuitionAmount:
          "customTuitionAmount" in s ? s.customTuitionAmount : null,
        customTuitionNote:
          "customTuitionNote" in s ? s.customTuitionNote : null,
      },
    });
  }

  const hs4Id = extraUserIds.hs4;
  const hs5Id = extraUserIds.hs5;
  const hs7Id = extraUserIds.hs7;

  const honorsA = [
    {
      id: "demo-honor-1",
      studentName: "Nguyễn Minh Khôi",
      classLabel: "Lớp 12A1 — Ca 1",
      achievement: "Thủ khoa Kiểm tra Chương 1 Giải tích",
      scoreLabel: "9.5/10",
      sortOrder: 1,
    },
    {
      id: "demo-honor-2",
      studentName: "Đặng Quốc Anh",
      classLabel: "Lớp 12A1 — Ca 1",
      achievement: "Á khoa Kiểm tra Chương 1 Giải tích",
      scoreLabel: "9.25/10",
      sortOrder: 2,
    },
    {
      id: "demo-honor-3",
      studentName: "Trần Thảo Vy",
      classLabel: "Lớp 12A2 — Ca 2",
      achievement: "Tiến bộ vượt bậc tháng này",
      scoreLabel: "9.0/10",
      sortOrder: 3,
    },
  ];

  for (const h of honorsA) {
    await prisma.honorEntry.upsert({
      where: { id: h.id },
      create: {
        id: h.id,
        tenantId: tenantAId,
        studentName: h.studentName,
        classLabel: h.classLabel,
        achievement: h.achievement,
        scoreLabel: h.scoreLabel,
        examId: gdptExamId,
        showFullName: true,
        sortOrder: h.sortOrder,
        isPublished: true,
      },
      update: {
        studentName: h.studentName,
        classLabel: h.classLabel,
        achievement: h.achievement,
        scoreLabel: h.scoreLabel,
        examId: gdptExamId,
        showFullName: true,
        sortOrder: h.sortOrder,
        isPublished: true,
      },
    });
  }

  const essayHs1Key = `tenants/${tenantAId}/essays/2026/12/demo-essay-hs1.png`;
  const essayHs4Page1Key = `tenants/${tenantAId}/essays/2026/12/demo-essay-p1.png`;
  const essayHs4Page2Key = `tenants/${tenantAId}/essays/2026/12/demo-essay-p2.png`;
  const receiptHs4Key = `tenants/${tenantAId}/receipts/2026/12/demo-receipt-hs4.png`;
  const receiptHs7BatchKey = `tenants/${tenantAId}/receipts/2026/12/demo-receipt-batch-hs7.png`;

  if (cleanExtras) {
    const demoClassGroupIds = [ca1Id, ca2Id];
    const demoStudentUserIds = [
      hs1UserId,
      hs2UserId,
      seed.tenantA.students.googleStudent.userId,
      hs4Id,
      hs5Id,
      extraUserIds.hs6,
      hs7Id,
    ].filter((id) => id.length > 0);

    await prisma.examAttempt.deleteMany({
      where: {
        examId: gdptExamId,
        id: { notIn: ["demo-attempt-graded-hs1", "demo-attempt-waiting-hs4"] },
      },
    });
    await prisma.trialExamSubmission.deleteMany({
      where: {
        tenantId: tenantAId,
        examId: trialExamId,
        id: { notIn: ["demo-trial-sub-1"] },
      },
    });
    await prisma.trialLead.deleteMany({
      where: {
        tenantId: tenantAId,
        id: { notIn: ["demo-lead-1"] },
        submissions: {
          none: {
            examId: { not: trialExamId },
          },
        },
      },
    });
    await prisma.tuitionInvoice.deleteMany({
      where: {
        tenantId: tenantAId,
        classGroupId: { in: demoClassGroupIds },
        id: {
          notIn: [
            "qa-invoice-a-hs1",
            "demo-invoice-pending-hs4",
            "demo-invoice-unpaid-hs5",
            "demo-invoice-unpaid-hs5-m2",
            "demo-invoice-batch-hs7-m1",
            "demo-invoice-batch-hs7-m2",
          ],
        },
      },
    });
    await prisma.tuitionPaymentBatch.deleteMany({
      where: {
        tenantId: tenantAId,
        userId: { in: demoStudentUserIds },
        id: { notIn: ["demo-batch-pending-hs7"] },
      },
    });
    await prisma.billingCycle.deleteMany({
      where: {
        classGroupId: { in: demoClassGroupIds },
        id: { notIn: ["qa-cycle-a-ca1", "demo-cycle-a-ca1-prev"] },
      },
    });
  }

  const gradedAttemptData = {
    examId: gdptExamId,
    userId: hs1UserId,
    classGroupId: ca1Id,
    status: AttemptStatus.GRADED,
    startedAt: minsAgo(90),
    mcqLockedAt: minsAgo(50),
    submittedAt: minsAgo(48),
    answersJson: toJsonValue({
      part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
      part2: {
        "1": [true, false, true, false],
        "2": [false, true, true, false],
      },
      part3: { "1": "12", "2": "-3,5" },
    }),
    answersUpdatedAt: minsAgo(50),
    essayPhotoKeysJson: toJsonValue([essayHs1Key]),
    essayScoresJson: toJsonValue({ "1": 3.25 }),
    autoScore: 6,
    essayScore: 3.25,
    totalScore: 9.25,
    autoComment:
      "Nắm vững kiến thức Phần I–III (6/6đ). Trình bày khảo sát hàm số rõ ràng.",
    teacherComment:
      "Bài làm rất tốt! Chú ý kết luận khoảng đồng biến/nghịch biến ghi rõ dấu ngoặc đơn nhé Khôi.",
    tabSwitchCount: 0,
  };

  await prisma.examAttempt.upsert({
    where: { id: "demo-attempt-graded-hs1" },
    create: {
      id: "demo-attempt-graded-hs1",
      ...gradedAttemptData,
    },
    update: gradedAttemptData,
  });

  const waitingAttemptData = {
    examId: gdptExamId,
    userId: hs4Id,
    classGroupId: ca1Id,
    status: AttemptStatus.WAITING_ESSAY,
    startedAt: minsAgo(60),
    mcqLockedAt: minsAgo(25),
    submittedAt: minsAgo(22),
    answersJson: toJsonValue({
      part1: { "1": "A", "2": "B", "3": "C", "4": "A" },
      part2: {
        "1": [true, false, true, false],
        "2": [false, true, true, false],
      },
      part3: { "1": "12", "2": "-3,5" },
    }),
    answersUpdatedAt: minsAgo(25),
    essayPhotoKeysJson: toJsonValue([essayHs4Page1Key, essayHs4Page2Key]),
    essayScoresJson: Prisma.JsonNull,
    autoScore: 5.5,
    essayScore: null,
    totalScore: null,
    autoComment:
      "Trắc nghiệm đạt 5.5/6đ, đang chờ cô chấm Phần IV tự luận.",
    teacherComment: null,
    tabSwitchCount: 1,
  };

  await prisma.examAttempt.upsert({
    where: { id: "demo-attempt-waiting-hs4" },
    create: {
      id: "demo-attempt-waiting-hs4",
      ...waitingAttemptData,
    },
    update: waitingAttemptData,
  });

  const currentPeriodMonth = getVnPeriodMonth(now);
  const prevPeriodMonth = shiftPeriodMonth(currentPeriodMonth, -1);
  const prevCycleDueDate = new Date(now.getTime() - 25 * 86_400_000);
  const deferredDueDate = new Date(now.getTime() + 14 * 86_400_000);

  await prisma.billingCycle.upsert({
    where: { id: "demo-cycle-a-ca1-prev" },
    create: {
      id: "demo-cycle-a-ca1-prev",
      classGroupId: ca1Id,
      title: `Học phí tháng ${prevPeriodMonth}`,
      amount: 600_000,
      dueDate: prevCycleDueDate,
      graceDays: 5,
      periodMonth: prevPeriodMonth,
    },
    update: {
      classGroupId: ca1Id,
      title: `Học phí tháng ${prevPeriodMonth}`,
      amount: 600_000,
      dueDate: prevCycleDueDate,
      graceDays: 5,
      periodMonth: prevPeriodMonth,
    },
  });

  const pendingInvoiceData = {
    tenantId: tenantAId,
    userId: hs4Id,
    classGroupId: ca1Id,
    billingCycleId: "qa-cycle-a-ca1",
    paymentBatchId: null,
    amount: 600_000,
    paidAmount: 0,
    status: InvoiceStatus.PENDING_REVIEW,
    isDeferred: false,
    debtDueDate: null,
    debtNote: null,
    bankAccountId: bankA1Id,
    qrPinnedAt: minsAgo(60),
    receiptImageKey: receiptHs4Key,
    approvedAt: null,
    rejectReason: null,
    adjustmentNote: null,
  };

  await prisma.tuitionInvoice.upsert({
    where: { transferCode: "HP DEMO04" },
    create: {
      id: "demo-invoice-pending-hs4",
      transferCode: "HP DEMO04",
      ...pendingInvoiceData,
    },
    update: pendingInvoiceData,
  });

  // hs5: Custom tuition (500k) + deferred debt with partial payment (200k paid, 300k remaining)
  // on previous month + unpaid current month (500k) -> unlocks paywall via DEFERRED_DEBT & enables 2-month VietQR bundling
  const deferredInvoiceHs5Data = {
    tenantId: tenantAId,
    userId: hs5Id,
    classGroupId: ca1Id,
    billingCycleId: "demo-cycle-a-ca1-prev",
    paymentBatchId: null,
    amount: 500_000,
    paidAmount: 200_000,
    status: InvoiceStatus.UNPAID,
    isDeferred: true,
    debtDueDate: deferredDueDate,
    debtNote:
      "Phụ huynh đóng trước 200.000đ, hẹn gộp 300.000đ còn lại vào kỳ này",
    bankAccountId: null,
    qrPinnedAt: null,
    receiptImageKey: null,
    approvedAt: null,
    rejectReason: null,
    adjustmentNote: "Ưu đãi học sinh giỏi Toán cấp Tỉnh",
  };

  await prisma.tuitionInvoice.upsert({
    where: { transferCode: "HP DEMO05" },
    create: {
      id: "demo-invoice-unpaid-hs5",
      transferCode: "HP DEMO05",
      ...deferredInvoiceHs5Data,
    },
    update: deferredInvoiceHs5Data,
  });

  const currentUnpaidHs5Data = {
    tenantId: tenantAId,
    userId: hs5Id,
    classGroupId: ca1Id,
    billingCycleId: "qa-cycle-a-ca1",
    paymentBatchId: null,
    amount: 500_000,
    paidAmount: 0,
    status: InvoiceStatus.UNPAID,
    isDeferred: false,
    debtDueDate: null,
    debtNote: null,
    bankAccountId: null,
    qrPinnedAt: null,
    receiptImageKey: null,
    approvedAt: null,
    rejectReason: null,
    adjustmentNote: "Ưu đãi học sinh giỏi Toán cấp Tỉnh",
  };

  await prisma.tuitionInvoice.upsert({
    where: { transferCode: "HP DEMO05B" },
    create: {
      id: "demo-invoice-unpaid-hs5-m2",
      transferCode: "HP DEMO05B",
      ...currentUnpaidHs5Data,
    },
    update: currentUnpaidHs5Data,
  });

  // hs7: 2-month bundled VietQR batch in PENDING_REVIEW so /admin/tuition immediately showcases grouped batch review
  const batchHs7Data = {
    tenantId: tenantAId,
    userId: hs7Id,
    totalAmount: 1_200_000,
    status: InvoiceStatus.PENDING_REVIEW,
    bankAccountId: bankA1Id,
    qrPinnedAt: minsAgo(40),
    receiptImageKey: receiptHs7BatchKey,
    rejectReason: null,
    approvedAt: null,
  };

  const batchHs7 = await prisma.tuitionPaymentBatch.upsert({
    where: { transferCode: "HP GOP DEMO07" },
    create: {
      id: "demo-batch-pending-hs7",
      transferCode: "HP GOP DEMO07",
      ...batchHs7Data,
    },
    update: batchHs7Data,
    select: { id: true },
  });

  const batchHs7MemberShared = {
    tenantId: tenantAId,
    userId: hs7Id,
    classGroupId: ca1Id,
    paymentBatchId: batchHs7.id,
    amount: 600_000,
    paidAmount: 0,
    status: InvoiceStatus.PENDING_REVIEW,
    isDeferred: false,
    debtDueDate: null,
    debtNote: null,
    bankAccountId: bankA1Id,
    qrPinnedAt: minsAgo(40),
    receiptImageKey: receiptHs7BatchKey,
    approvedAt: null,
    rejectReason: null,
    adjustmentNote: null,
  };

  await prisma.tuitionInvoice.upsert({
    where: { transferCode: "HP DEMO07A" },
    create: {
      id: "demo-invoice-batch-hs7-m1",
      transferCode: "HP DEMO07A",
      billingCycleId: "demo-cycle-a-ca1-prev",
      ...batchHs7MemberShared,
    },
    update: {
      billingCycleId: "demo-cycle-a-ca1-prev",
      ...batchHs7MemberShared,
    },
  });

  await prisma.tuitionInvoice.upsert({
    where: { transferCode: "HP DEMO07B" },
    create: {
      id: "demo-invoice-batch-hs7-m2",
      transferCode: "HP DEMO07B",
      billingCycleId: "qa-cycle-a-ca1",
      ...batchHs7MemberShared,
    },
    update: {
      billingCycleId: "qa-cycle-a-ca1",
      ...batchHs7MemberShared,
    },
  });

  const lead = await prisma.trialLead.upsert({
    where: {
      tenantId_phone: { tenantId: tenantAId, phone: "0933445566" },
    },
    create: {
      id: "demo-lead-1",
      tenantId: tenantAId,
      fullName: "Hoàng Gia Hân",
      phone: "0933445566",
      schoolGrade: "Lớp 12A5",
      consentAccepted: true,
      status: TrialLeadStatus.NEW,
      teacherNote: "Quan tâm ca học Thứ 2 - Thứ 4 - Thứ 6",
    },
    update: {
      fullName: "Hoàng Gia Hân",
      schoolGrade: "Lớp 12A5",
      status: TrialLeadStatus.NEW,
      teacherNote: "Quan tâm ca học Thứ 2 - Thứ 4 - Thứ 6",
    },
    select: { id: true },
  });

  await prisma.trialExamSubmission.upsert({
    where: { id: "demo-trial-sub-1" },
    create: {
      id: "demo-trial-sub-1",
      tenantId: tenantAId,
      examId: trialExamId,
      leadId: lead.id,
      accessTokenHash: "demo-trial-token-hash-001",
      answersJson: toJsonValue({
        part1: { "1": "B", "2": "C", "3": "A", "4": "D" },
      }),
      autoScore: 8.5,
      totalMaxScore: 10,
      itemResultsJson: toJsonValue({}),
    },
    update: {
      leadId: lead.id,
      autoScore: 8.5,
    },
  });

  const todayDbDate = parseVnDateStringToDbDate(getTodayVnDateString(now));
  await prisma.classSession.deleteMany({
    where: {
      classGroupId: ca1Id,
      sessionDate: todayDbDate,
      id: { not: "demo-session-today" },
    },
  });
  const session = await prisma.classSession.upsert({
    where: { id: "demo-session-today" },
    create: {
      id: "demo-session-today",
      tenantId: tenantAId,
      classGroupId: ca1Id,
      sessionDate: todayDbDate,
      lessonId: lessonAId,
      note: "Ôn tập cực trị hàm số & chữa đề Chương 1",
      createdById: teacherAUserId,
    },
    update: {
      classGroupId: ca1Id,
      sessionDate: todayDbDate,
      lessonId: lessonAId,
      note: "Ôn tập cực trị hàm số & chữa đề Chương 1",
    },
  });

  const attendanceRows = [
    {
      id: "demo-att-1",
      studentId: hs1UserId,
      status: AttendanceStatus.PRESENT,
      note: null,
    },
    {
      id: "demo-att-2",
      studentId: hs4Id,
      status: AttendanceStatus.PRESENT,
      note: null,
    },
    {
      id: "demo-att-3",
      studentId: hs5Id,
      status: AttendanceStatus.LATE,
      note: "Đi trễ 15 phút do kẹt xe",
    },
  ];

  for (const row of attendanceRows) {
    await prisma.attendanceRecord.upsert({
      where: {
        sessionId_studentId: {
          sessionId: session.id,
          studentId: row.studentId,
        },
      },
      create: {
        id: row.id,
        tenantId: tenantAId,
        sessionId: session.id,
        studentId: row.studentId,
        status: row.status,
        note: row.note,
        markedById: teacherAUserId,
      },
      update: {
        status: row.status,
        note: row.note,
        markedById: teacherAUserId,
      },
    });
  }

  // Enrich Tenant B (Cô Kim Nga) so https://loptoancokimnga.io.vn looks equally crisp
  await prisma.siteSetting.update({
    where: { tenantId: tenantBId },
    data: {
      teacherBio:
        "Giáo viên Toán THPT — Chuyên bồi dưỡng Toán 10, 11, 12 & Ôn thi THPT Quốc gia.",
      kpiItemsJson: toJsonValue([
        {
          label: "Kinh nghiệm giảng dạy",
          value: "10+ năm",
          sublabel: "Chuyên Toán THPT",
        },
        {
          label: "Tỉ lệ học sinh khá giỏi",
          value: "95%",
          sublabel: "Học kỳ I & II",
        },
        {
          label: "Quy mô lớp học",
          value: "Nhỏ gọn",
          sublabel: "Kèm sát từng học sinh",
        },
        {
          label: "Chấm bài & phản hồi",
          value: "Chi tiết",
          sublabel: "Gửi kết quả qua Zalo phụ huynh",
        },
      ]),
    },
  });

  await prisma.classGroup.update({
    where: { id: seed.tenantB.classGroups.class11b1.id },
    data: {
      scheduleText: "Thứ 3 · 18:00 | Thứ 5 · 18:00",
      zaloGroupUrl: "https://zalo.me/g/loptoancokimnga11b1",
    },
  });

  await prisma.honorEntry.upsert({
    where: { id: "demo-honor-b-1" },
    create: {
      id: "demo-honor-b-1",
      tenantId: tenantBId,
      studentName: "Phạm Gia Bảo",
      classLabel: "Lớp 11B1",
      achievement: "Điểm cao nhất chuyên đề Lượng giác 11",
      scoreLabel: "9.25/10",
      examId: seed.tenantB.exams.trig11.id,
      showFullName: true,
      sortOrder: 1,
      isPublished: true,
    },
    update: {
      studentName: "Phạm Gia Bảo",
      classLabel: "Lớp 11B1",
      achievement: "Điểm cao nhất chuyên đề Lượng giác 11",
      scoreLabel: "9.25/10",
      examId: seed.tenantB.exams.trig11.id,
      showFullName: true,
      sortOrder: 1,
      isPublished: true,
    },
  });

  return {
    essayHs1Key,
    essayHs4Page1Key,
    essayHs4Page2Key,
    receiptHs4Key,
    receiptHs7BatchKey,
  };
}

async function uploadDemoAssetsToR2(
  seed: QaSeedResult,
  extraKeys: ExtraAssetKeys
): Promise<number> {
  const env = getEnv();
  const client = createR2Client();
  const bucket = env.R2_BUCKET_NAME;

  const customPdfs: Record<string, { title: string; lines: string[] }> = {
    [seed.tenantA.exams.gdpt2018.examPdfKey]: {
      title: "DE KIEM TRA CHUONG 1 GIAI TICH 12 (CHUAN GDPT 2018)",
      lines: [
        "Lop Toan Co Mai - Thoi gian: 60 phut (Thang diem 10)",
        "---------------------------------------------------------------------",
        "PHAN I. TRAC NGHIEM NHIEU LUA CHON (4 cau x 0.5d = 2.0 diem)",
        "Cau 1. Ham so y = x^3 - 3x + 2 nghich bien tren khoang nao?",
        "       A. (-1; 1)     B. (1; +oo)     C. (-oo; -1)     D. R",
        "Cau 2. So diem cuc tri cua ham so y = x^4 - 2x^2 + 3 la:",
        "       A. 1           B. 3            C. 2             D. 0",
        "Cau 3. Gia tri lon nhat cua y = -x^2 + 4x - 1 tren [0; 3] la:",
        "       A. 2           B. 4            C. 3             D. 1",
        "Cau 4. Tiem can ngang cua do thi y = (2x - 1)/(x + 1) la:",
        "       A. y = -1      B. x = -1       C. y = 1         D. y = 2",
        "",
        "PHAN II. TRAC NGHIEM DUNG SAI (2 cau x 1.0d = 2.0 diem)",
        "Cau 1. Cho ham so f(x) = x^3 - 3x^2 + 2. Xet cac menh de:",
        "       a) f'(x) = 3x^2 - 6x (D)       b) f(x) dong bien tren (0;2) (S)",
        "       c) Gia tri cuc dai yCD = 2 (D) d) Do thi di qua (1; 2) (S)",
        "Cau 2. Cho ham so g(x) = (x + 2)/(x - 1). Xet cac menh de:",
        "       a) Tap xac dinh la R (S)       b) Tiem can dung x = 1 (D)",
        "       c) Tiem can ngang y = 1 (D)    d) g'(x) > 0 voi moi x != 1 (S)",
        "",
        "PHAN III. TRA LOI NGAN (2 cau x 1.0d = 2.0 diem)",
        "Cau 1. Tinh gia tri cua bieu thuc P = 2.f(0) + 8 voi f(x) = x^3 + 2.",
        "       (Goi y dap an mau: 12)",
        "Cau 2. Tim hoanh do giao diem cua y = 2x + 7 voi truc hoanh Ox.",
        "       (Goi y dap an mau: -3,5)",
        "",
        "PHAN IV. TU LUAN CHUP ANH NOP BAI (1 cau x 4.0d = 4.0 diem)",
        "Cau 1 (4.0 diem). Khao sat su bien thien va ve do thi ham so",
        "       y = x^3 - 3x + 2. Tim m de phuong trinh x^3 - 3x + 2 = m",
        "       co 3 nghiem thuc phan biet.",
      ],
    },
    [seed.tenantA.exams.trial.examPdfKey]: {
      title: "DE THI THU THPT QUOC GIA - MIEN PHI (LOP TOAN CO MAI)",
      lines: [
        "Thoi gian: 45 phut | Cham diem tu dong GDPT 2018",
        "---------------------------------------------------------------------",
        "PHAN I. TRAC NGHIEM (4 cau x 1.0d = 4.0 diem)",
        "Cau 1. Dao ham cua y = x^3 la: A. x^2  B. 3x^2  C. 3x  D. x^3",
        "Cau 2. Nghiem cua 2^x = 8 la:  A. 1    B. 2     C. 3   D. 4",
        "Cau 3. Tich phan tu 0 den 1 cua 2x dx bang: A. 1  B. 2  C. 0  D. 3",
        "Cau 4. Toa do trung diem AB voi A(0;2), B(4;6): A(1;2) B(2;3) C(4;8) D(2;4)",
        "",
        "PHAN II. DUNG / SAI (2 cau x 2.0d = 4.0 diem)",
        "Cau 1. Dap an mau: a) Dung, b) Dung, c) Sai, d) Sai",
        "Cau 2. Dap an mau: a) Sai, b) Sai, c) Dung, d) Dung",
        "",
        "PHAN III. TRA LOI NGAN (2 cau x 1.0d = 2.0 diem)",
        "Cau 1. Nam hoc hien tai (goi y: 2026)",
        "Cau 2. Gia tri trung binh cua 4 va 5 (goi y: 4,5)",
      ],
    },
    [seed.tenantA.course.documentKey]: {
      title: "TAI LIEU LY THUYET BAI 1: TINH DON DIEU & CUC TRI HAM SO",
      lines: [
        "Lop Toan Co Mai - Chuong 1 Giai Tich 12",
        "---------------------------------------------------------------------",
        "1. Dieu kien du de ham so don dieu:",
        "   - f'(x) >= 0 tren K (bang 0 tai huu han diem) => f dong bien tren K.",
        "   - f'(x) <= 0 tren K (bang 0 tai huu han diem) => f nghich bien tren K.",
        "2. Quy tac tim cuc tri:",
        "   - Buoc 1: Tim tap xac dinh D.",
        "   - Buoc 2: Tinh f'(x), giai f'(x) = 0 va tim diem khong xac dinh.",
        "   - Buoc 3: Lap bang bien thien va ket luan cuc dai, cuc tieu.",
      ],
    },
    [seed.tenantB.course.documentKey]: {
      title: "TAI LIEU TOAN 11 - CHUONG 1: HAM SO LUONG GIAC",
      lines: [
        "Lop Toan Co Kim Nga - Boi duong Toan 11 Nang Cao",
        "---------------------------------------------------------------------",
        "1. Cong thuc luong giac co ban:",
        "   - sin^2(x) + cos^2(x) = 1",
        "   - 1 + tan^2(x) = 1 / cos^2(x)",
        "2. Cong thuc nhan doi:",
        "   - sin(2x) = 2 sin(x) cos(x)",
        "   - cos(2x) = cos^2(x) - sin^2(x)",
      ],
    },
    [seed.tenantB.exams.trig11.examPdfKey]: {
      title: "DE KIEM TRA LUONG GIAC 11 - LOP TOAN CO KIM NGA",
      lines: [
        "Thoi gian: 45 phut | Cau truc GDPT 2018",
        "---------------------------------------------------------------------",
        "PHAN I. TRAC NGHIEM (4 cau x 1.0d = 4.0 diem)",
        "Cau 1. Tap gia tri cua ham so y = sin(x) la: A. R  B. [-1;1]  C. [0;1]  D. (-1;1)",
        "Cau 2. Chu ky tuan hoan cua y = tan(x) la: A. 2pi  B. pi/2  C. pi  D. 4pi",
        "Cau 3. Gia tri cos(0) bang: A. 1  B. 0  C. -1  D. 1/2",
        "Cau 4. Ham so y = cos(x) la ham so: A. Le  B. Khong chan le  C. Hang  D. Chan",
      ],
    },
  };

  let uploadedCount = 0;

  const putObject = async (
    key: string,
    body: Buffer,
    contentType: string
  ): Promise<void> => {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      })
    );
    uploadedCount += 1;
  };

  for (const asset of seed.seededAssets) {
    if (asset.kind === "png") {
      await putObject(
        asset.key,
        buildDemoSheetPng([29, 78, 216], 160, 160, 9),
        asset.contentType
      );
      continue;
    }

    const custom = customPdfs[asset.key];
    const pdfBuf = custom
      ? buildMultiLinePdf(custom.title, custom.lines)
      : buildMultiLinePdf(asset.label, [
          "Tai lieu demo WebDayHoc - He thong day hoc & cham bai GDPT 2018",
          "Noi dung PDF duoc luu tru an toan tren Cloudflare R2 rieng tu.",
        ]);
    await putObject(asset.key, pdfBuf, asset.contentType);
  }

  await putObject(
    extraKeys.essayHs1Key,
    buildDemoSheetPng([29, 78, 216], 480, 640, 1),
    "image/png"
  );
  await putObject(
    extraKeys.essayHs4Page1Key,
    buildDemoSheetPng([29, 78, 216], 480, 640, 2),
    "image/png"
  );
  await putObject(
    extraKeys.essayHs4Page2Key,
    buildDemoSheetPng([37, 99, 235], 480, 640, 3),
    "image/png"
  );
  await putObject(
    extraKeys.receiptHs4Key,
    buildDemoSheetPng([4, 120, 87], 420, 560, 5),
    "image/png"
  );
  await putObject(
    extraKeys.receiptHs7BatchKey,
    buildDemoSheetPng([29, 78, 216], 420, 560, 7),
    "image/png"
  );

  return uploadedCount;
}

export async function runLiveDemoSeed(): Promise<void> {
  const cleanExtras = process.env.CLEAN_DEMO_EXTRAS === "true";
  const seed = await seedQaWorld(db);
  const extraKeys = await enrichLiveDemoWorld(db, seed, cleanExtras);
  const uploadedObjects = await uploadDemoAssetsToR2(seed, extraKeys);

  const [tenants, courses, classGroups, exams, invoices, sessions, leads] =
    await Promise.all([
      db.tenant.count(),
      db.course.count(),
      db.classGroup.count(),
      db.exam.count(),
      db.tuitionInvoice.count(),
      db.classSession.count(),
      db.trialLead.count(),
    ]);

  console.log(
    `[seed-live-demo] Done: tenants=${tenants}, courses=${courses}, classGroups=${classGroups}, exams=${exams}, invoices=${invoices}, sessions=${sessions}, leads=${leads}, r2Uploaded=${uploadedObjects}, cleanExtras=${cleanExtras}`
  );
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runLiveDemoSeed()
    .catch((error) => {
      console.error("[seed-live-demo] Failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await db.$disconnect();
    });
}
