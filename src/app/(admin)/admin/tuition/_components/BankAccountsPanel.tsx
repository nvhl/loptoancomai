"use client";

import { useEffect, useState } from "react";
import {
  Building2,
  Loader2,
  Pencil,
  Plus,
  Power,
  Trash2,
  X,
} from "lucide-react";
import { Select } from "@/components/ui/Select";
import { VIETNAM_BANKS } from "@/modules/tuition/banks";
import {
  type BankAccountDto,
  extractApiError,
  formatVnd,
} from "./types";

interface BankAccountsPanelProps {
  bankAccounts: BankAccountDto[];
  onRefresh: () => Promise<void>;
}

function getNextBankPriority(bankAccounts: BankAccountDto[]): string {
  const maxPriority = bankAccounts.reduce(
    (max, item) => Math.max(max, item.priorityOrder),
    0
  );
  return String(maxPriority + 1);
}

export function BankAccountsPanel({
  bankAccounts,
  onRefresh,
}: BankAccountsPanelProps) {
  const [showCreateForm, setShowCreateForm] = useState(
    bankAccounts.length === 0
  );
  const [selectedBin, setSelectedBin] = useState(VIETNAM_BANKS[5]?.bin ?? "970422");
  const [customBankName, setCustomBankName] = useState(
    VIETNAM_BANKS[5]?.shortName ?? "MB"
  );
  const [accountNumber, setAccountNumber] = useState("");
  const [accountHolder, setAccountHolder] = useState("");
  const [monthlyTargetCap, setMonthlyTargetCap] = useState("");
  const [priorityOrder, setPriorityOrder] = useState(() =>
    getNextBankPriority(bankAccounts)
  );

  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  // Inline edit state (#35)
  const [editingBankId, setEditingBankId] = useState<string | null>(null);
  const [editBin, setEditBin] = useState("");
  const [editShortName, setEditShortName] = useState("");
  const [editAccountNumber, setEditAccountNumber] = useState("");
  const [editAccountHolder, setEditAccountHolder] = useState("");
  const [editMonthlyCap, setEditMonthlyCap] = useState("");
  const [editPriorityOrder, setEditPriorityOrder] = useState("0");

  // Delete confirmation modal state (#35)
  const [confirmDeleteBank, setConfirmDeleteBank] =
    useState<BankAccountDto | null>(null);

  useEffect(() => {
    if (!confirmDeleteBank) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && busyId === null) {
        setConfirmDeleteBank(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDeleteBank, busyId]);

  function startEditingBank(bank: BankAccountDto) {
    setEditingBankId(bank.id);
    setEditBin(bank.bankBin);
    setEditShortName(bank.bankShortName);
    setEditAccountNumber(bank.accountNumber);
    setEditAccountHolder(bank.accountHolder);
    setEditMonthlyCap(
      bank.monthlyTargetCap !== null ? String(bank.monthlyTargetCap) : ""
    );
    setEditPriorityOrder(String(bank.priorityOrder));
    setErrorMessage(null);
    setFeedbackMessage(null);
  }

  function handleSelectEditBank(bin: string) {
    setEditBin(bin);
    const matched = VIETNAM_BANKS.find((b) => b.bin === bin);
    if (matched) {
      setEditShortName(matched.shortName);
    }
  }

  async function handleSaveBankEdit(
    event: React.FormEvent<HTMLFormElement>,
    bankId: string
  ) {
    event.preventDefault();
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyId(bankId);

    try {
      const capStr = editMonthlyCap.trim();
      const capNumber = capStr ? Number.parseInt(capStr, 10) : null;
      if (capStr && (!Number.isFinite(capNumber) || (capNumber ?? 0) <= 0)) {
        setErrorMessage("Trần thu tháng phải là số nguyên dương (VND) hoặc để trống.");
        return;
      }

      const priority = Number.parseInt(editPriorityOrder.trim() || "0", 10);
      if (!Number.isFinite(priority) || priority < 0) {
        setErrorMessage("Thứ tự ưu tiên phải là số nguyên không âm.");
        return;
      }

      const res = await fetch(`/api/admin/bank-accounts/${bankId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bankBin: editBin,
          bankShortName: editShortName.trim(),
          accountNumber: editAccountNumber.trim(),
          accountHolder: editAccountHolder.trim().toUpperCase(),
          monthlyTargetCap: capNumber,
          priorityOrder: priority,
        }),
      });

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể cập nhật tài khoản ngân hàng.")
        );
        return;
      }

      setEditingBankId(null);
      await onRefresh();
      setFeedbackMessage("Đã cập nhật thông tin tài khoản ngân hàng.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Đã xảy ra lỗi khi cập nhật tài khoản."
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleSelectBank(bin: string) {
    setSelectedBin(bin);
    const matched = VIETNAM_BANKS.find((b) => b.bin === bin);
    if (matched) {
      setCustomBankName(matched.shortName);
    }
  }

  async function handleCreateBank(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setFeedbackMessage(null);
    setSubmitting(true);

    try {
      const capNumber = monthlyTargetCap.trim()
        ? Number.parseInt(monthlyTargetCap.trim(), 10)
        : null;
      const priority = Number.parseInt(priorityOrder.trim() || "0", 10);

      const res = await fetch("/api/admin/bank-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bankBin: selectedBin,
          bankShortName: customBankName,
          accountNumber: accountNumber.trim(),
          accountHolder: accountHolder.trim().toUpperCase(),
          monthlyTargetCap: Number.isFinite(capNumber) ? capNumber : null,
          priorityOrder: Number.isFinite(priority) && priority >= 0 ? priority : 0,
          isActive: true,
        }),
      });

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể thêm tài khoản ngân hàng.")
        );
        return;
      }

      setAccountNumber("");
      setAccountHolder("");
      setMonthlyTargetCap("");
      setPriorityOrder(String(Math.max(Number(getNextBankPriority(bankAccounts)), priority + 1)));
      setShowCreateForm(false);
      await onRefresh();
      setFeedbackMessage("Đã thêm tài khoản ngân hàng nhận học phí.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Đã xảy ra lỗi khi thêm tài khoản."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleActive(bank: BankAccountDto) {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyId(bank.id);

    try {
      const res = await fetch(`/api/admin/bank-accounts/${bank.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !bank.isActive }),
      });

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể cập nhật trạng thái tài khoản.")
        );
        return;
      }

      await onRefresh();
      setFeedbackMessage(
        bank.isActive
          ? `Đã tạm dừng tài khoản ${bank.bankShortName} · ${bank.accountNumber}.`
          : `Đã kích hoạt lại tài khoản ${bank.bankShortName} · ${bank.accountNumber}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi cập nhật tài khoản."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteBank(bank: BankAccountDto) {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyId(bank.id);

    try {
      const res = await fetch(`/api/admin/bank-accounts/${bank.id}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể xóa tài khoản ngân hàng này.")
        );
        return;
      }

      await onRefresh();
      setConfirmDeleteBank(null);
      setFeedbackMessage("Đã xóa tài khoản ngân hàng chưa sử dụng.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi xóa tài khoản ngân hàng."
      );
    } finally {
      setBusyId(null);
      setConfirmDeleteBank(null);
    }
  }

  return (
    <div className="space-y-6">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          {errorMessage}
        </div>
      )}

      {feedbackMessage && (
        <div
          role="status"
          className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm text-[#047857]"
        >
          {feedbackMessage}
        </div>
      )}

      <section className="wdh-card overflow-hidden">
        <div
          className={`flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between ${
            showCreateForm ? "wdh-panel-head" : "bg-white"
          }`}
        >
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-[#0F172A]">
              Thêm tài khoản ngân hàng VietQR
            </h2>
            <p className="mt-0.5 text-xs text-[#475569]">
              Hỗ trợ xoay vòng tự động theo trần thu mỗi tháng và ghim tài khoản 72 giờ cho từng học sinh.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMessage(null);
              setShowCreateForm((prev) => {
                const next = !prev;
                if (next) {
                  setPriorityOrder(getNextBankPriority(bankAccounts));
                }
                return next;
              });
            }}
            className={`inline-flex min-h-[44px] w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors sm:min-h-[36px] sm:w-auto ${
              showCreateForm
                ? "border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]"
                : "bg-[#1D4ED8] text-white shadow-xs hover:bg-[#1E40AF]"
            }`}
          >
            {showCreateForm ? (
              <>
                <X className="h-3.5 w-3.5" />
                <span>Đóng biểu mẫu</span>
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                <span>Thêm tài khoản mới</span>
              </>
            )}
          </button>
        </div>

        {showCreateForm && (
          <form
            onSubmit={handleCreateBank}
            className="grid min-w-0 items-end gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3"
          >
            <div className="min-w-0 sm:col-span-2 lg:col-span-2">
              <label
                htmlFor="bank-select"
                className="block text-xs font-semibold text-[#334155]"
              >
                Ngân hàng (Napas BIN)
              </label>
              <Select
                id="bank-select"
                value={selectedBin}
                onChange={(e) => handleSelectBank(e.target.value)}
                className="wdh-input mt-1.5 min-h-[44px] w-full min-w-0 px-3 py-2 text-sm sm:min-h-[40px]"
              >
                {VIETNAM_BANKS.map((bank) => (
                  <option key={bank.bin} value={bank.bin}>
                    {bank.shortName} ({bank.bin}) — {bank.name}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label
                htmlFor="bank-account-number"
                className="block text-xs font-semibold text-[#334155]"
              >
                Số tài khoản
              </label>
              <input
                id="bank-account-number"
                type="text"
                required
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder="VD: 0123456789"
                className="wdh-input mt-1.5 min-h-[44px] w-full px-3 py-2 font-mono text-sm sm:min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="bank-account-holder"
                className="block text-xs font-semibold text-[#334155]"
              >
                Tên chủ tài khoản
              </label>
              <input
                id="bank-account-holder"
                type="text"
                required
                value={accountHolder}
                onChange={(e) => setAccountHolder(e.target.value)}
                placeholder="VD: NGUYEN THI MAI"
                className="wdh-input mt-1.5 min-h-[44px] w-full px-3 py-2 text-sm uppercase sm:min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="bank-monthly-cap"
                className="block text-xs font-semibold text-[#334155]"
              >
                Trần thu tháng dương lịch (VND, tùy chọn)
              </label>
              <input
                id="bank-monthly-cap"
                type="number"
                min={100000}
                step={100000}
                value={monthlyTargetCap}
                onChange={(e) => setMonthlyTargetCap(e.target.value)}
                placeholder="Không giới hạn"
                className="wdh-input mt-1.5 min-h-[44px] w-full px-3 py-2 font-sans text-sm tabular-nums sm:min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="bank-priority"
                className="block text-xs font-semibold text-[#334155]"
              >
                Thứ tự ưu tiên (nhỏ ưu tiên trước)
              </label>
              <input
                id="bank-priority"
                type="number"
                min={0}
                value={priorityOrder}
                onChange={(e) => setPriorityOrder(e.target.value)}
                className="wdh-input mt-1.5 min-h-[44px] w-full px-3 py-2 font-sans text-sm tabular-nums sm:min-h-[40px]"
              />
            </div>

            <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#1D4ED8] px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60 sm:w-auto"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span>Thêm tài khoản ngân hàng</span>
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#18181B] tabular-nums">
            Danh sách tài khoản ({bankAccounts.length})
          </h3>
          <span className="text-xs text-[#52525B]">
            Tải tháng = Đã duyệt + Chờ duyệt + Đang ghim QR (&lt; 72 giờ)
          </span>
        </div>

        {bankAccounts.length === 0 ? (
          <div className="wdh-card border-dashed px-6 py-10 text-center">
            <Building2 className="mx-auto h-8 w-8 text-[#475569]/60" />
            <p className="mt-2 text-sm font-semibold text-[#0F172A]">
              Chưa có tài khoản ngân hàng nào
            </p>
            <p className="mt-1 text-xs text-[#475569]">
              Thêm ít nhất 1 tài khoản để hệ thống sinh mã VietQR tự động cho học sinh.
            </p>
          </div>
        ) : (
          <div className="grid min-w-0 gap-4 xl:grid-cols-2">
            {bankAccounts.map((bank) => {
              const cap = bank.monthlyTargetCap;
              const ratio =
                cap && cap > 0
                  ? Math.min(100, Math.round((bank.totalTrackedLoad / cap) * 100))
                  : 0;
              const isOverCap = cap !== null && bank.totalTrackedLoad >= cap;
              const isBusy = busyId === bank.id;

              return (
                <article
                  key={bank.id}
                  className={`wdh-card min-w-0 overflow-hidden transition-colors ${
                    bank.isActive ? "" : "opacity-75"
                  }`}
                >
                  {/* Structured card header: consistent single-row height across short/long bank names */}
                  <div className="wdh-panel-head flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:flex-nowrap">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="inline-flex shrink-0 items-center rounded-md bg-[#EFF6FF] px-2 py-0.5 text-xs font-bold text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]">
                        {bank.bankShortName}
                      </span>
                      <span className="shrink-0 whitespace-nowrap font-sans text-xs font-medium text-[#475569] tabular-nums">
                        Ưu tiên #{bank.priorityOrder}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          bank.isActive
                            ? "bg-[#ECFDF5] text-[#047857]"
                            : "bg-[#E2E8F0] text-[#475569]"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            bank.isActive ? "bg-[#10B981]" : "bg-[#64748B]"
                          }`}
                        />
                        {bank.isActive ? "Hoạt động" : "Tạm dừng"}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          editingBankId === bank.id
                            ? setEditingBankId(null)
                            : startEditingBank(bank)
                        }
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 sm:min-h-[32px]"
                      >
                        {editingBankId === bank.id ? (
                          <X className="h-3.5 w-3.5 text-[#475569]" />
                        ) : (
                          <Pencil className="h-3.5 w-3.5 text-[#475569]" />
                        )}
                        <span>{editingBankId === bank.id ? "Đóng" : "Sửa"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleActive(bank)}
                        title={bank.isActive ? "Tạm dừng tài khoản" : "Kích hoạt lại"}
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 sm:min-h-[32px]"
                      >
                        <Power className="h-3.5 w-3.5 text-[#475569]" />
                        <span>{bank.isActive ? "Tắt" : "Bật"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setErrorMessage(null);
                          setFeedbackMessage(null);
                          setConfirmDeleteBank(bank);
                        }}
                        aria-label={`Xóa tài khoản ${bank.accountNumber}`}
                        className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#FECACA] bg-white px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50 sm:min-h-[32px] sm:min-w-[32px]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="p-4">
                    <div>
                      <p className="font-mono text-lg font-bold tracking-tight text-[#0F172A] tabular-nums">
                        {bank.accountNumber}
                      </p>
                      <p className="mt-0.5 font-sans text-xs font-medium text-[#475569] tabular-nums">
                        {bank.accountHolder} · BIN {bank.bankBin}
                      </p>
                    </div>

                  {editingBankId === bank.id && (
                    <form
                      onSubmit={(e) => void handleSaveBankEdit(e, bank.id)}
                      className="mt-4 space-y-3 rounded-xl border border-[#BFDBFE] bg-[#F8FAFC] p-3.5"
                    >
                      <div className="grid min-w-0 items-end gap-3 sm:grid-cols-2">
                        <div className="min-w-0">
                          <label
                            htmlFor={`edit-bank-bin-${bank.id}`}
                            className="block text-xs font-semibold text-[#334155]"
                          >
                            Ngân hàng (Napas BIN)
                          </label>
                          <Select
                            id={`edit-bank-bin-${bank.id}`}
                            value={editBin}
                            onChange={(e) => handleSelectEditBank(e.target.value)}
                            className="wdh-input mt-1 min-h-[44px] w-full px-2.5 py-1.5 text-xs sm:min-h-[40px]"
                            chevronClassName="h-3.5 w-3.5"
                          >
                            {VIETNAM_BANKS.map((item) => (
                              <option key={item.bin} value={item.bin}>
                                {item.shortName} ({item.bin})
                              </option>
                            ))}
                          </Select>
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-bank-number-${bank.id}`}
                            className="block text-xs font-semibold text-[#334155]"
                          >
                            Số tài khoản
                          </label>
                          <input
                            id={`edit-bank-number-${bank.id}`}
                            type="text"
                            required
                            value={editAccountNumber}
                            onChange={(e) => setEditAccountNumber(e.target.value)}
                            className="wdh-input mt-1 min-h-[44px] w-full px-2.5 py-1.5 font-mono text-xs sm:min-h-[40px]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-bank-holder-${bank.id}`}
                            className="block text-xs font-semibold text-[#334155]"
                          >
                            Tên chủ tài khoản
                          </label>
                          <input
                            id={`edit-bank-holder-${bank.id}`}
                            type="text"
                            required
                            value={editAccountHolder}
                            onChange={(e) => setEditAccountHolder(e.target.value)}
                            className="wdh-input mt-1 min-h-[44px] w-full px-2.5 py-1.5 text-xs uppercase sm:min-h-[40px]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-bank-cap-${bank.id}`}
                            className="block text-xs font-semibold text-[#334155]"
                          >
                            Trần thu tháng (VND, trống = không trần)
                          </label>
                          <input
                            id={`edit-bank-cap-${bank.id}`}
                            type="number"
                            min={100000}
                            step={100000}
                            value={editMonthlyCap}
                            onChange={(e) => setEditMonthlyCap(e.target.value)}
                            className="wdh-input mt-1 min-h-[44px] w-full px-2.5 py-1.5 font-sans text-xs tabular-nums sm:min-h-[40px]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-bank-priority-${bank.id}`}
                            className="block text-xs font-semibold text-[#334155]"
                          >
                            Thứ tự ưu tiên
                          </label>
                          <input
                            id={`edit-bank-priority-${bank.id}`}
                            type="number"
                            min={0}
                            value={editPriorityOrder}
                            onChange={(e) => setEditPriorityOrder(e.target.value)}
                            className="wdh-input mt-1 min-h-[44px] w-full px-2.5 py-1.5 font-sans text-xs tabular-nums sm:min-h-[40px]"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setEditingBankId(null)}
                          className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] sm:min-h-[38px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60 sm:min-h-[38px]"
                        >
                          {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>Lưu</span>
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="mt-4 space-y-2 border-t border-[#E2E8F0] pt-3">
                    <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="text-[#475569]">Tải tháng hiện tại</span>
                      <span className="whitespace-nowrap font-sans font-semibold text-[#0F172A]">
                        {formatVnd(bank.totalTrackedLoad)}
                        {cap !== null ? ` / ${formatVnd(cap)}` : " (Không trần)"}
                      </span>
                    </div>

                    {cap !== null && (
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isOverCap ? "bg-[#B45309]" : "bg-[#1D4ED8]"
                          }`}
                          style={{ width: `${ratio}%` }}
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2 pt-1 text-xs tabular-nums sm:grid-cols-3">
                      <div className="flex items-center justify-between rounded-lg border border-[#A7F3D0]/70 bg-[#ECFDF5] px-2.5 py-1.5 text-[#047857] sm:block">
                        <div className="opacity-85">Đã duyệt</div>
                        <div className="whitespace-nowrap font-sans font-semibold">
                          {formatVnd(bank.approvedAmount)}
                        </div>
                      </div>
                      <div className="flex items-center justify-between rounded-lg border border-[#FDE68A]/80 bg-[#FFFBEB] px-2.5 py-1.5 text-[#B45309] sm:block">
                        <div className="opacity-85">Chờ duyệt</div>
                        <div className="whitespace-nowrap font-sans font-semibold">
                          {formatVnd(bank.pendingAmount)}
                        </div>
                      </div>
                      <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-[#475569] sm:block">
                        <div>Ghim QR 72h</div>
                        <div className="whitespace-nowrap font-sans font-semibold text-[#0F172A]">
                          {formatVnd(bank.activePinnedUnpaidAmount)}
                        </div>
                      </div>
                    </div>
                  </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {confirmDeleteBank && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-bank-confirm-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => {
            if (busyId === null) setConfirmDeleteBank(null);
          }}
        >
          <div
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h3
                id="delete-bank-confirm-title"
                className="text-base font-bold text-[#0F172A]"
              >
                Xác nhận xóa tài khoản ngân hàng?
              </h3>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-[#475569]">
                Tài khoản{" "}
                <strong className="font-mono text-[#0F172A]">
                  {confirmDeleteBank.bankShortName} ·{" "}
                  {confirmDeleteBank.accountNumber}
                </strong>{" "}
                ({confirmDeleteBank.accountHolder}) sẽ bị xóa vĩnh viễn nếu chưa được gắn vào lớp hoặc hóa đơn nào.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => setConfirmDeleteBank(null)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void handleDeleteBank(confirmDeleteBank)}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[38px]"
              >
                {busyId === confirmDeleteBank.id && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Xác nhận xóa</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
