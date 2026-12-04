import { afterEach, describe, expect, it } from "vitest";
import { TrialLeadStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { InvalidPhoneError } from "@/modules/auth/phone";
import {
  TrialAccessError,
  TrialNotFoundError,
  TrialValidationError,
} from "@/modules/trials/errors";
import {
  exportTeacherTrialLeadsCsv,
  getPublicTrialExam,
  getTrialSubmissionResult,
  listPublicTrialExams,
  listTeacherTrialLeads,
  submitPublicTrialExam,
  unlockTrialSubmissionWithLead,
  updateTeacherTrialLead,
} from "@/modules/trials/service";

describe("trials/service (6B Freemium trial exams, server-side solution lock, lead capture & tenant isolation)", () => {
  const createdTenantIds: string[] = [];

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function seedTenantWithTrialExam(prefix: string) {
    const slug = uniqueSlug(prefix);
    const tenant = await db.tenant.create({
      data: { slug, name: `Lớp Toán ${prefix}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);

    const trialExam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        title: `Đề thi thử ${prefix}`,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/trial.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/12/sol.pdf`,
        solutionYoutubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        durationMinutes: 60,
        totalMaxScore: 10,
        isPublished: true,
        isPublicTrial: true,
        questionsSchemaJson: {
          part1: [
            { questionNumber: 1, maxScore: 2 },
            { questionNumber: 2, maxScore: 2 },
          ],
          part2: [{ questionNumber: 1, maxScore: 4 }],
          part3: [{ questionNumber: 1, maxScore: 2 }],
          part4: [],
        },
        answerKeyJson: {
          part1: { "1": "A", "2": "C" },
          part2: { "1": [true, false, true, false] },
          part3: { "1": ["12.5", "25/2"] },
        },
      },
    });

    const privateExam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        title: `Đề nội bộ ${prefix}`,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/private.pdf`,
        durationMinutes: 60,
        totalMaxScore: 10,
        isPublished: true,
        isPublicTrial: false,
        questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: {}, part2: {}, part3: {} },
      },
    });

    return { tenant, trialExam, privateExam };
  }

  afterEach(async () => {
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  it("hides answerKey & solution links before lead registration and unlocks them only after valid lead + consent", async () => {
    const { tenant, trialExam, privateExam } = await seedTenantWithTrialExam("lock");

    // Listing only shows public trial exams
    const list = await listPublicTrialExams(db, tenant.id);
    expect(list.map((e) => e.id)).toEqual([trialExam.id]);

    // Private exam cannot be fetched via public trial endpoint
    await expect(
      getPublicTrialExam(db, { tenantId: tenant.id, examId: privateExam.id })
    ).rejects.toThrow(TrialNotFoundError);

    // Public exam detail never includes answerKey
    const detail = await getPublicTrialExam(db, {
      tenantId: tenant.id,
      examId: trialExam.id,
    });
    expect("answerKey" in detail).toBe(false);
    expect("solutionPdfUrl" in detail).toBe(false);

    // Guest submits answers -> instant GDPT 2018 grading, locked server-side
    const { accessToken, result } = await submitPublicTrialExam(db, {
      tenantId: tenant.id,
      examId: trialExam.id,
      answers: {
        part1: { "1": "A", "2": "B" }, // 2 / 4
        part2: { "1": [true, false, true, false] }, // 4 / 4
        part3: { "1": "12,5" }, // 2 / 2
      },
      clientIp: "10.0.0.1",
    });

    expect(result.locked).toBe(true);
    expect(result.autoScore).toBe(8);
    expect(result.itemResults).toHaveLength(4);
    expect(result.answers).toEqual({
      part1: { "1": "A", "2": "B" },
      part2: { "1": [true, false, true, false] },
      part3: { "1": "12,5" },
    });
    expect("answerKey" in result).toBe(false);
    expect("solutionYoutubeEmbedUrl" in result).toBe(false);

    // Trial submission NEVER pollutes official ExamAttempt table
    const officialAttempts = await db.examAttempt.count({
      where: { examId: trialExam.id },
    });
    expect(officialAttempts).toBe(0);

    // Retrieving submission before lead still returns locked result
    const stillLocked = await getTrialSubmissionResult(db, {
      tenantId: tenant.id,
      submissionId: result.submissionId,
      accessToken,
    });
    expect(stillLocked.locked).toBe(true);
    expect(stillLocked.answers).toEqual(result.answers);

    // Wrong accessToken is rejected
    await expect(
      unlockTrialSubmissionWithLead(db, {
        tenantId: tenant.id,
        submissionId: result.submissionId,
        accessToken: "wrong-token-value",
        fullName: "Nguyễn Văn A",
        phone: "0912345678",
        consentAccepted: true,
      })
    ).rejects.toThrow(TrialAccessError);

    // Missing consent rejected
    await expect(
      unlockTrialSubmissionWithLead(db, {
        tenantId: tenant.id,
        submissionId: result.submissionId,
        accessToken,
        fullName: "Nguyễn Văn A",
        phone: "0912345678",
        consentAccepted: false,
      })
    ).rejects.toThrow(TrialValidationError);

    // Invalid VN phone rejected
    await expect(
      unlockTrialSubmissionWithLead(db, {
        tenantId: tenant.id,
        submissionId: result.submissionId,
        accessToken,
        fullName: "Nguyễn Văn A",
        phone: "12345",
        consentAccepted: true,
      })
    ).rejects.toThrow(InvalidPhoneError);

    // Valid lead unlocks answerKey & YouTube solution
    const unlocked = await unlockTrialSubmissionWithLead(db, {
      tenantId: tenant.id,
      submissionId: result.submissionId,
      accessToken,
      fullName: "Nguyễn Minh Khôi",
      phone: "+84 912 345 678",
      schoolGrade: "Lớp 9",
      consentAccepted: true,
    });

    expect(unlocked.locked).toBe(false);
    expect(unlocked.answers).toEqual(result.answers);
    expect(unlocked.answerKey.part1["2"]).toBe("C");
    expect(unlocked.solutionYoutubeEmbedUrl).toContain("dQw4w9WgXcQ");
    expect(unlocked.lead.phone).toBe("0912345678");

    // Admin sees lead with score & can update status/note & export formula-safe CSV
    const leads = await listTeacherTrialLeads(db, { tenantId: tenant.id });
    expect(leads).toHaveLength(1);
    expect(leads[0].bestScore).toBe(8);
    expect(leads[0].submissionCount).toBe(1);

    const updatedLead = await updateTeacherTrialLead(db, {
      tenantId: tenant.id,
      leadId: leads[0].id,
      status: TrialLeadStatus.CONTACTED,
      teacherNote: "=SUM(A1:A2) phụ huynh hẹn cuối tuần",
    });
    expect(updatedLead.status).toBe(TrialLeadStatus.CONTACTED);

    const csv = await exportTeacherTrialLeadsCsv(db, { tenantId: tenant.id });
    expect(csv).toContain("'=SUM(A1:A2) phụ huynh hẹn cuối tuần");
  });

  it("enforces strict tenant isolation for trial exams and leads", async () => {
    const a = await seedTenantWithTrialExam("tenantA");
    const b = await seedTenantWithTrialExam("tenantB");

    const { accessToken, result } = await submitPublicTrialExam(db, {
      tenantId: a.tenant.id,
      examId: a.trialExam.id,
      answers: { part1: { "1": "A" } },
    });

    // Tenant B cannot unlock Tenant A's submission
    await expect(
      unlockTrialSubmissionWithLead(db, {
        tenantId: b.tenant.id,
        submissionId: result.submissionId,
        accessToken,
        fullName: "Hacker B",
        phone: "0988777666",
        consentAccepted: true,
      })
    ).rejects.toThrow(TrialNotFoundError);

    const unlockedA = await unlockTrialSubmissionWithLead(db, {
      tenantId: a.tenant.id,
      submissionId: result.submissionId,
      accessToken,
      fullName: "Học sinh A",
      phone: "0988777666",
      consentAccepted: true,
    });

    // Tenant B cannot see or mutate Tenant A's lead
    const leadsB = await listTeacherTrialLeads(db, { tenantId: b.tenant.id });
    expect(leadsB).toHaveLength(0);

    await expect(
      updateTeacherTrialLead(db, {
        tenantId: b.tenant.id,
        leadId: unlockedA.lead.id,
        status: TrialLeadStatus.ENROLLED,
      })
    ).rejects.toThrow(TrialNotFoundError);
  });

  it("reports hasSolutionMaterials=false when no PDF/YouTube exists and excludes Part IV from maxAutoScore", async () => {
    const slug = uniqueSlug("part4-no-mat");
    const tenant = await db.tenant.create({
      data: { slug, name: "Lớp Part4", isActive: true },
    });
    createdTenantIds.push(tenant.id);

    const exam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        title: "Đề thử có Tự luận & không file giải",
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/trial-p4.pdf`,
        solutionPdfKey: null,
        solutionYoutubeUrl: null,
        durationMinutes: 90,
        totalMaxScore: 10,
        isPublished: true,
        isPublicTrial: true,
        questionsSchemaJson: {
          part1: [{ questionNumber: 1, maxScore: 3 }],
          part2: [],
          part3: [{ questionNumber: 1, maxScore: 3 }],
          part4: [{ questionNumber: 1, maxScore: 4, title: "Chứng minh" }],
        },
        answerKeyJson: {
          part1: { "1": "B" },
          part2: {},
          part3: { "1": ["10"] },
        },
      },
    });

    const detail = await getPublicTrialExam(db, {
      tenantId: tenant.id,
      examId: exam.id,
    });
    expect(detail.hasSolutionMaterials).toBe(false);
    expect(detail.questionsSchema.part4).toHaveLength(1);
    expect(detail.questionCount).toBe(3);

    const { accessToken, result } = await submitPublicTrialExam(db, {
      tenantId: tenant.id,
      examId: exam.id,
      answers: { part1: { "1": "B" }, part3: { "1": "10" } },
    });
    expect(result.hasSolutionMaterials).toBe(false);
    expect(result.maxAutoScore).toBe(6);
    expect(result.totalMaxScore).toBe(10);
    expect(result.autoScore).toBe(6);

    const unlocked = await unlockTrialSubmissionWithLead(db, {
      tenantId: tenant.id,
      submissionId: result.submissionId,
      accessToken,
      fullName: "Nguyễn Thi Thử",
      phone: "0912000111",
      consentAccepted: true,
    });
    expect(unlocked.hasSolutionMaterials).toBe(false);
    expect(unlocked.solutionPdfUrl).toBeNull();
    expect(unlocked.solutionYoutubeEmbedUrl).toBeNull();

    const fetched = await getTrialSubmissionResult(db, {
      tenantId: tenant.id,
      submissionId: result.submissionId,
      accessToken,
    });
    expect(fetched.locked).toBe(false);
    expect(fetched.hasSolutionMaterials).toBe(false);
    expect(fetched.answers).toEqual({
      part1: { "1": "B" },
      part3: { "1": "10" },
    });
  });

  it("blocks getTrialSubmissionResult and unlockTrialSubmissionWithLead once exam is unpublished or no longer a public trial", async () => {
    const { tenant, trialExam } = await seedTenantWithTrialExam("unpub-guard");

    const { accessToken, result } = await submitPublicTrialExam(db, {
      tenantId: tenant.id,
      examId: trialExam.id,
      answers: { part1: { "1": "A" } },
    });

    // 1. Flip isPublished -> false
    await db.exam.update({
      where: { id: trialExam.id },
      data: { isPublished: false },
    });

    await expect(
      getTrialSubmissionResult(db, {
        tenantId: tenant.id,
        submissionId: result.submissionId,
        accessToken,
      })
    ).rejects.toThrow(TrialNotFoundError);

    await expect(
      unlockTrialSubmissionWithLead(db, {
        tenantId: tenant.id,
        submissionId: result.submissionId,
        accessToken,
        fullName: "Nguyễn Văn A",
        phone: "0912345678",
        consentAccepted: true,
      })
    ).rejects.toThrow(TrialNotFoundError);

    // 2. Restore isPublished -> true, flip isPublicTrial -> false
    await db.exam.update({
      where: { id: trialExam.id },
      data: { isPublished: true, isPublicTrial: false },
    });

    await expect(
      getTrialSubmissionResult(db, {
        tenantId: tenant.id,
        submissionId: result.submissionId,
        accessToken,
      })
    ).rejects.toThrow(TrialNotFoundError);

    await expect(
      unlockTrialSubmissionWithLead(db, {
        tenantId: tenant.id,
        submissionId: result.submissionId,
        accessToken,
        fullName: "Nguyễn Văn A",
        phone: "0912345678",
        consentAccepted: true,
      })
    ).rejects.toThrow(TrialNotFoundError);
  });
});
