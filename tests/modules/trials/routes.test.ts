import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { GET as getTrialExamGet } from "@/app/api/public/trial-exams/[examId]/route";
import { POST as submitTrialPost } from "@/app/api/public/trial-exams/[examId]/submit/route";
import { GET as getTrialResultGet } from "@/app/api/public/trial-submissions/[submissionId]/route";
import { POST as unlockTrialPost } from "@/app/api/public/trial-submissions/[submissionId]/unlock/route";

describe("public trial exam API routes", () => {
  const createdTenantIds: string[] = [];
  const originalBaseDomain = process.env.BASE_DOMAIN;

  beforeEach(() => {
    process.env.BASE_DOMAIN = "webchambai.vn";
  });

  async function seedTenantExam(prefix: string, options?: { isActive?: boolean }) {
    const slug = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tenant = await db.tenant.create({
      data: {
        slug,
        name: `Lớp Trial ${prefix}`,
        isActive: options?.isActive ?? true,
      },
    });
    createdTenantIds.push(tenant.id);

    const exam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        title: `Đề Trial Route ${prefix}`,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/trial.pdf`,
        solutionPdfKey: null,
        solutionYoutubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        durationMinutes: 45,
        totalMaxScore: 10,
        isPublished: true,
        isPublicTrial: true,
        questionsSchemaJson: {
          part1: [{ questionNumber: 1, maxScore: 5 }],
          part2: [],
          part3: [{ questionNumber: 1, maxScore: 5 }],
          part4: [],
        },
        answerKeyJson: {
          part1: { "1": "A" },
          part2: {},
          part3: { "1": ["-12.5"] },
        },
      },
    });

    return { tenant, exam };
  }

  afterEach(async () => {
    if (originalBaseDomain === undefined) delete process.env.BASE_DOMAIN;
    else process.env.BASE_DOMAIN = originalBaseDomain;

    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
    await db.publicRateLimitBucket.deleteMany({});
  });

  it("submits trial exam, retrieves locked result via header token (never query string), unlocks via lead, and enforces tenant isolation", async () => {
    const { tenant: tenantA, exam } = await seedTenantExam("route-a");
    const { tenant: tenantB } = await seedTenantExam("route-b");

    // 1. Submit answers
    const submitRes = await submitTrialPost(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-exams/${exam.id}/submit`,
        {
          method: "POST",
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.21",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            answers: { part1: { "1": "A" }, part3: { "1": "-12,5" } },
          }),
        }
      ),
      { params: Promise.resolve({ examId: exam.id }) }
    );
    expect(submitRes.status).toBe(201);
    expect(submitRes.headers.get("cache-control")).toBe("no-store");

    const submitJson = (await submitRes.json()) as {
      accessToken: string;
      result: {
        submissionId: string;
        locked: boolean;
        autoScore: number;
        hasSolutionMaterials: boolean;
      };
    };
    expect(submitJson.accessToken).toBeTruthy();
    expect(submitJson.result.locked).toBe(true);
    expect(submitJson.result.autoScore).toBe(10);
    expect(submitJson.result.hasSolutionMaterials).toBe(true);
    const { submissionId } = submitJson.result;
    const { accessToken } = submitJson;

    // 2. Missing header or query-only token must return 403
    const queryOnlyRes = await getTrialResultGet(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-submissions/${submissionId}?accessToken=${encodeURIComponent(accessToken)}`,
        {
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.21",
          },
        }
      ),
      { params: Promise.resolve({ submissionId }) }
    );
    expect(queryOnlyRes.status).toBe(403);
    expect(queryOnlyRes.headers.get("cache-control")).toBe("no-store");

    // Wrong token -> 403
    const wrongTokenRes = await getTrialResultGet(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-submissions/${submissionId}`,
        {
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.21",
            "x-trial-access-token": "wrong-token-value-12345",
          },
        }
      ),
      { params: Promise.resolve({ submissionId }) }
    );
    expect(wrongTokenRes.status).toBe(403);

    // Cross-tenant -> 404
    const crossTenantRes = await getTrialResultGet(
      new Request(
        `https://${tenantB.slug}.webchambai.vn/api/public/trial-submissions/${submissionId}`,
        {
          headers: {
            host: `${tenantB.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.21",
            "x-trial-access-token": accessToken,
          },
        }
      ),
      { params: Promise.resolve({ submissionId }) }
    );
    expect(crossTenantRes.status).toBe(404);

    // 3. Valid header token returns locked result without answerKey
    const lockedGetRes = await getTrialResultGet(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-submissions/${submissionId}`,
        {
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.21",
            "x-trial-access-token": accessToken,
          },
        }
      ),
      { params: Promise.resolve({ submissionId }) }
    );
    expect(lockedGetRes.status).toBe(200);
    expect(lockedGetRes.headers.get("cache-control")).toBe("no-store");
    const lockedGetBody = (await lockedGetRes.json()) as {
      result: Record<string, unknown>;
    };
    expect(lockedGetBody.result.locked).toBe(true);
    expect("answerKey" in lockedGetBody.result).toBe(false);

    // 4. Honeypot on unlock rejected with 400
    const honeypotRes = await unlockTrialPost(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-submissions/${submissionId}/unlock`,
        {
          method: "POST",
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.21",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            accessToken,
            fullName: "Bot",
            phone: "0912345678",
            consentAccepted: true,
            website: "https://spam.example",
          }),
        }
      ),
      { params: Promise.resolve({ submissionId }) }
    );
    expect(honeypotRes.status).toBe(400);

    // 5. Unlock via valid lead
    const unlockRes = await unlockTrialPost(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-submissions/${submissionId}/unlock`,
        {
          method: "POST",
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.21",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            accessToken,
            fullName: "Nguyễn Minh Anh",
            phone: "0912345678",
            schoolGrade: "Lớp 12",
            consentAccepted: true,
          }),
        }
      ),
      { params: Promise.resolve({ submissionId }) }
    );
    expect(unlockRes.status).toBe(200);
    expect(unlockRes.headers.get("cache-control")).toBe("no-store");

    // 6. GET via Authorization: Bearer returns unlocked result with answerKey & hasSolutionMaterials
    const unlockedGetRes = await getTrialResultGet(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-submissions/${submissionId}`,
        {
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.21",
            authorization: `Bearer ${accessToken}`,
          },
        }
      ),
      { params: Promise.resolve({ submissionId }) }
    );
    expect(unlockedGetRes.status).toBe(200);
    const unlockedGetBody = (await unlockedGetRes.json()) as {
      result: {
        locked: boolean;
        hasSolutionMaterials: boolean;
        answerKey: { part1: Record<string, string> };
        solutionYoutubeEmbedUrl: string | null;
      };
    };
    expect(unlockedGetBody.result.locked).toBe(false);
    expect(unlockedGetBody.result.hasSolutionMaterials).toBe(true);
    expect(unlockedGetBody.result.answerKey.part1["1"]).toBe("A");
    expect(unlockedGetBody.result.solutionYoutubeEmbedUrl).toContain("dQw4w9WgXcQ");
  });

  it("returns 404 on inactive/missing tenant and enforces 429 rate limit on GET /api/public/trial-submissions/[submissionId]", async () => {
    const { tenant: inactiveTenant, exam } = await seedTenantExam("inactive", {
      isActive: false,
    });

    const inactiveRes = await getTrialResultGet(
      new Request(
        `https://${inactiveTenant.slug}.webchambai.vn/api/public/trial-submissions/sub-1`,
        {
          headers: {
            host: `${inactiveTenant.slug}.webchambai.vn`,
            "x-trial-access-token": "some-valid-length-token",
          },
        }
      ),
      { params: Promise.resolve({ submissionId: "sub-1" }) }
    );
    expect(inactiveRes.status).toBe(404);

    const { tenant: rlTenant, exam: rlExam } = await seedTenantExam("rl");
    const submitRes = await submitTrialPost(
      new Request(
        `https://${rlTenant.slug}.webchambai.vn/api/public/trial-exams/${rlExam.id}/submit`,
        {
          method: "POST",
          headers: {
            host: `${rlTenant.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.99",
            "content-type": "application/json",
          },
          body: JSON.stringify({ answers: {} }),
        }
      ),
      { params: Promise.resolve({ examId: rlExam.id }) }
    );
    const { accessToken, result } = (await submitRes.json()) as {
      accessToken: string;
      result: { submissionId: string };
    };

    for (let i = 0; i < 30; i++) {
      const r = await getTrialResultGet(
        new Request(
          `https://${rlTenant.slug}.webchambai.vn/api/public/trial-submissions/${result.submissionId}`,
          {
            headers: {
              host: `${rlTenant.slug}.webchambai.vn`,
              "x-forwarded-for": "198.51.100.99",
              "x-trial-access-token": accessToken,
            },
          }
        ),
        { params: Promise.resolve({ submissionId: result.submissionId }) }
      );
      expect(r.status).toBe(200);
    }

    const blocked = await getTrialResultGet(
      new Request(
        `https://${rlTenant.slug}.webchambai.vn/api/public/trial-submissions/${result.submissionId}`,
        {
          headers: {
            host: `${rlTenant.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.99",
            "x-trial-access-token": accessToken,
          },
        }
      ),
      { params: Promise.resolve({ submissionId: result.submissionId }) }
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("cache-control")).toBe("no-store");
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);

    // Unused variable guard
    expect(exam.id).toBeTruthy();
  });

  it("GET /api/public/trial-exams/[examId] returns safe trial DTO with no-store, blocks private/unpublished/cross-tenant exams, and rate-limits", async () => {
    const { tenant: tenantA, exam: publicExam } = await seedTenantExam("get-pub-a");
    const { tenant: tenantB } = await seedTenantExam("get-pub-b");

    const privateExam = await db.exam.create({
      data: {
        tenantId: tenantA.id,
        title: "Đề nội bộ không công khai",
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/private.pdf`,
        durationMinutes: 45,
        totalMaxScore: 10,
        isPublished: true,
        isPublicTrial: false,
        questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: {}, part2: {}, part3: {} },
      },
    });

    const unpublishedTrial = await db.exam.create({
      data: {
        tenantId: tenantA.id,
        title: "Đề thử nháp",
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/draft.pdf`,
        durationMinutes: 45,
        totalMaxScore: 10,
        isPublished: false,
        isPublicTrial: true,
        questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: {}, part2: {}, part3: {} },
      },
    });

    // Valid public GET
    const okRes = await getTrialExamGet(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-exams/${publicExam.id}`,
        {
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.77",
          },
        }
      ),
      { params: Promise.resolve({ examId: publicExam.id }) }
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toBe("no-store");
    const okBody = (await okRes.json()) as {
      exam: Record<string, unknown>;
    };
    expect(okBody.exam.id).toBe(publicExam.id);
    expect(okBody.exam.title).toBe(publicExam.title);
    expect("answerKey" in okBody.exam).toBe(false);
    expect("solutionPdfUrl" in okBody.exam).toBe(false);
    expect("solutionYoutubeUrl" in okBody.exam).toBe(false);
    expect("solutionYoutubeEmbedUrl" in okBody.exam).toBe(false);

    // Private, unpublished, and cross-tenant return 404
    for (const [reqTenantSlug, targetId] of [
      [tenantA.slug, privateExam.id],
      [tenantA.slug, unpublishedTrial.id],
      [tenantB.slug, publicExam.id],
    ]) {
      const res = await getTrialExamGet(
        new Request(
          `https://${reqTenantSlug}.webchambai.vn/api/public/trial-exams/${targetId}`,
          {
            headers: {
              host: `${reqTenantSlug}.webchambai.vn`,
              "x-forwarded-for": "198.51.100.78",
            },
          }
        ),
        { params: Promise.resolve({ examId: targetId }) }
      );
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }

    // Rate limit (remaining 29 calls for 198.51.100.77 -> 31st blocked with 429)
    for (let i = 0; i < 29; i++) {
      const r = await getTrialExamGet(
        new Request(
          `https://${tenantA.slug}.webchambai.vn/api/public/trial-exams/${publicExam.id}`,
          {
            headers: {
              host: `${tenantA.slug}.webchambai.vn`,
              "x-forwarded-for": "198.51.100.77",
            },
          }
        ),
        { params: Promise.resolve({ examId: publicExam.id }) }
      );
      expect(r.status).toBe(200);
    }

    const blocked = await getTrialExamGet(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-exams/${publicExam.id}`,
        {
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.77",
          },
        }
      ),
      { params: Promise.resolve({ examId: publicExam.id }) }
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("cache-control")).toBe("no-store");
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);

    // Submitting then unpublishing blocks subsequent GET result & POST unlock with 404
    const submitRes = await submitTrialPost(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-exams/${publicExam.id}/submit`,
        {
          method: "POST",
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.79",
            "content-type": "application/json",
          },
          body: JSON.stringify({ answers: { part1: { "1": "A" } } }),
        }
      ),
      { params: Promise.resolve({ examId: publicExam.id }) }
    );
    expect(submitRes.status).toBe(201);
    const submitJson = (await submitRes.json()) as {
      accessToken: string;
      result: { submissionId: string; answers: { part1?: Record<string, string | null> } };
    };
    expect(submitJson.result.answers.part1?.["1"]).toBe("A");

    await db.exam.update({
      where: { id: publicExam.id },
      data: { isPublished: false },
    });

    const unpubResultRes = await getTrialResultGet(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-submissions/${submitJson.result.submissionId}`,
        {
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.79",
            "x-trial-access-token": submitJson.accessToken,
          },
        }
      ),
      { params: Promise.resolve({ submissionId: submitJson.result.submissionId }) }
    );
    expect(unpubResultRes.status).toBe(404);

    const unpubUnlockRes = await unlockTrialPost(
      new Request(
        `https://${tenantA.slug}.webchambai.vn/api/public/trial-submissions/${submitJson.result.submissionId}/unlock`,
        {
          method: "POST",
          headers: {
            host: `${tenantA.slug}.webchambai.vn`,
            "x-forwarded-for": "198.51.100.79",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            accessToken: submitJson.accessToken,
            fullName: "Nguyễn Văn Test",
            phone: "0912345678",
            consentAccepted: true,
          }),
        }
      ),
      { params: Promise.resolve({ submissionId: submitJson.result.submissionId }) }
    );
    expect(unpubUnlockRes.status).toBe(404);
  });
});
