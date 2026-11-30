"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { InvoiceStatus } from "@prisma/client";
import { Building2, CalendarDays, ClipboardCheck } from "lucide-react";
import { BankAccountsPanel } from "./BankAccountsPanel";
import { BillingCyclesPanel } from "./BillingCyclesPanel";
import {
  TuitionReviewTable,
  type TuitionFilterState,
} from "./TuitionReviewTable";
import type {
  AdminTuitionInvoiceDto,
  AdminTuitionSummaryDto,
  BankAccountDto,
  BillingCycleDto,
  TuitionClassOptionDto,
} from "./types";

interface TuitionAdminWorkspaceProps {
  initialClassGroups: TuitionClassOptionDto[];
  initialBankAccounts: BankAccountDto[];
  initialBillingCycles: BillingCycleDto[];
  initialInvoices: AdminTuitionInvoiceDto[];
  initialSummary: AdminTuitionSummaryDto;
}

type AdminTuitionTab = "review" | "cycles" | "banks";

export function TuitionAdminWorkspace({
  initialClassGroups,
  initialBankAccounts,
  initialBillingCycles,
  initialInvoices,
  initialSummary,
}: TuitionAdminWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<AdminTuitionTab>("review");
  const [bankAccounts, setBankAccounts] =
    useState<BankAccountDto[]>(initialBankAccounts);
  const [billingCycles, setBillingCycles] =
    useState<BillingCycleDto[]>(initialBillingCycles);
  const [invoices, setInvoices] =
    useState<AdminTuitionInvoiceDto[]>(initialInvoices);
  const [summary, setSummary] =
    useState<AdminTuitionSummaryDto>(initialSummary);

  const [filters, setFilters] = useState<TuitionFilterState>({
    classGroupId: "",
    billingCycleId: "",
    billingMode: "",
    status: InvoiceStatus.PENDING_REVIEW,
    search: "",
  });

  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const invoiceSeqRef = useRef(0);
  const invoiceAbortRef = useRef<AbortController | null>(null);
  const bankSeqRef = useRef(0);
  const bankAbortRef = useRef<AbortController | null>(null);
  const cycleSeqRef = useRef(0);
  const cycleAbortRef = useRef<AbortController | null>(null);
  const isFirstRenderRef = useRef(true);

  const fetchInvoices = useCallback(async (activeFilters: TuitionFilterState) => {
    const seq = ++invoiceSeqRef.current;
    invoiceAbortRef.current?.abort();
    const controller = new AbortController();
    invoiceAbortRef.current = controller;

    setLoadingInvoices(true);
    try {
      const params = new URLSearchParams();
      if (activeFilters.classGroupId) {
        params.set("classGroupId", activeFilters.classGroupId);
      }
      if (activeFilters.billingCycleId) {
        params.set("billingCycleId", activeFilters.billingCycleId);
      }
      if (activeFilters.billingMode) {
        params.set("billingMode", activeFilters.billingMode);
      }
      if (activeFilters.status && activeFilters.status !== "ALL") {
        params.set("status", activeFilters.status);
      }
      if (activeFilters.search.trim()) {
        params.set("search", activeFilters.search.trim());
      }

      const query = params.toString();
      const res = await fetch(
        `/api/admin/tuition/invoices${query ? `?${query}` : ""}`,
        { cache: "no-store", signal: controller.signal }
      );
      if (seq !== invoiceSeqRef.current || !res.ok) return;

      const data = (await res.json()) as {
        invoices: AdminTuitionInvoiceDto[];
        summary: AdminTuitionSummaryDto;
      };
      if (seq !== invoiceSeqRef.current) return;

      setInvoices(data.invoices);
      setSummary(data.summary);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
    } finally {
      if (invoiceAbortRef.current === controller) {
        invoiceAbortRef.current = null;
      }
      if (seq === invoiceSeqRef.current) {
        setLoadingInvoices(false);
      }
    }
  }, []);

  const refreshBankAccounts = useCallback(async () => {
    const seq = ++bankSeqRef.current;
    bankAbortRef.current?.abort();
    const controller = new AbortController();
    bankAbortRef.current = controller;

    try {
      const res = await fetch("/api/admin/bank-accounts", {
        cache: "no-store",
        signal: controller.signal,
      });
      if (seq !== bankSeqRef.current || !res.ok) return;
      const data = (await res.json()) as { bankAccounts: BankAccountDto[] };
      if (seq !== bankSeqRef.current) return;
      setBankAccounts(data.bankAccounts ?? []);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
    } finally {
      if (bankAbortRef.current === controller) {
        bankAbortRef.current = null;
      }
    }
  }, []);

  const refreshBillingCycles = useCallback(async () => {
    const seq = ++cycleSeqRef.current;
    cycleAbortRef.current?.abort();
    const controller = new AbortController();
    cycleAbortRef.current = controller;

    try {
      const monthlyClasses = initialClassGroups.filter(
        (g) => g.billingMode === "MONTHLY"
      );
      const results = await Promise.all(
        monthlyClasses.map(async (group) => {
          const res = await fetch(
            `/api/admin/class-groups/${group.id}/billing-cycles`,
            { cache: "no-store", signal: controller.signal }
          );
          if (!res.ok) return [] as BillingCycleDto[];
          const data = (await res.json()) as {
            billingCycles: BillingCycleDto[];
          };
          return data.billingCycles ?? [];
        })
      );
      if (seq !== cycleSeqRef.current) return;
      const merged = results
        .flat()
        .sort((a, b) => b.periodMonth.localeCompare(a.periodMonth));
      setBillingCycles(merged);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
    } finally {
      if (cycleAbortRef.current === controller) {
        cycleAbortRef.current = null;
      }
    }
  }, [initialClassGroups]);

  const refreshAllData = useCallback(async () => {
    await Promise.all([
      fetchInvoices(filters),
      refreshBankAccounts(),
      refreshBillingCycles(),
    ]);
  }, [fetchInvoices, filters, refreshBankAccounts, refreshBillingCycles]);

  useEffect(() => {
    return () => {
      bankSeqRef.current += 1;
      bankAbortRef.current?.abort();
      cycleSeqRef.current += 1;
      cycleAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    void fetchInvoices(filters);
    return () => {
      invoiceSeqRef.current += 1;
      invoiceAbortRef.current?.abort();
    };
  }, [filters, fetchInvoices]);

  function handleSelectCycleToReview(
    classGroupId: string,
    billingCycleId: string
  ) {
    setFilters((prev) => ({
      ...prev,
      classGroupId,
      billingCycleId,
      status: "ALL",
    }));
    setActiveTab("review");
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#18181B]">
            Quản lý đóng học phí &amp; VietQR
          </h1>
          <p className="mt-1 text-sm text-[#52525B]">
            Theo dõi trạng thái thanh toán, kiểm tra ảnh minh chứng chuyển khoản, phát hành đợt thu hàng tháng và điều phối đa tài khoản ngân hàng.
          </p>
        </div>
      </header>

      {/* Tab switcher */}
      <div
        role="tablist"
        aria-label="Phân hệ quản lý học phí"
        className="flex flex-wrap gap-2 border-b border-[#E4E3DD] pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "review"}
          onClick={() => setActiveTab("review")}
          className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
            activeTab === "review"
              ? "bg-[#1D4ED8] text-white"
              : "border border-[#E4E3DD] bg-white text-[#18181B] hover:bg-[#F2F0EA]"
          }`}
        >
          <ClipboardCheck className="h-4 w-4" />
          <span>Duyệt học phí</span>
          {summary.pendingReview > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${
                activeTab === "review"
                  ? "bg-white/20 text-white"
                  : "bg-[#FFFBEB] text-[#B45309] ring-1 ring-[#FDE68A]"
              }`}
            >
              {summary.pendingReview} chờ
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "cycles"}
          onClick={() => setActiveTab("cycles")}
          className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
            activeTab === "cycles"
              ? "bg-[#1D4ED8] text-white"
              : "border border-[#E4E3DD] bg-white text-[#18181B] hover:bg-[#F2F0EA]"
          }`}
        >
          <CalendarDays className="h-4 w-4" />
          <span>Phát hành đợt thu tháng</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "banks"}
          onClick={() => setActiveTab("banks")}
          className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
            activeTab === "banks"
              ? "bg-[#1D4ED8] text-white"
              : "border border-[#E4E3DD] bg-white text-[#18181B] hover:bg-[#F2F0EA]"
          }`}
        >
          <Building2 className="h-4 w-4" />
          <span>Tài khoản ngân hàng ({bankAccounts.length})</span>
        </button>
      </div>

      {activeTab === "review" && (
        <TuitionReviewTable
          invoices={invoices}
          summary={summary}
          classGroups={initialClassGroups}
          billingCycles={billingCycles}
          filters={filters}
          loading={loadingInvoices}
          onFiltersChange={setFilters}
          onRefresh={refreshAllData}
        />
      )}

      {activeTab === "cycles" && (
        <BillingCyclesPanel
          classGroups={initialClassGroups}
          billingCycles={billingCycles}
          onRefresh={refreshAllData}
          onSelectCycleToReview={handleSelectCycleToReview}
        />
      )}

      {activeTab === "banks" && (
        <BankAccountsPanel
          bankAccounts={bankAccounts}
          onRefresh={refreshBankAccounts}
        />
      )}
    </div>
  );
}
