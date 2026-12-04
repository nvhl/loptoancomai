"use client";

import { useEffect, useState } from "react";
import {
  Building2,
  Loader2,
  Pencil,
  Plus,
  Power,
  Trash2,
} from "lucide-react";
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

export function BankAccountsPanel({
  bankAccounts,
  onRefresh,
}: BankAccountsPanelProps) {
  const [selectedBin, setSelectedBin] = useState(VIETNAM_BANKS[5]?.bin ?? "970422");
  const [customBankName, setCustomBankName] = useState(
    VIETNAM_BANKS[5]?.shortName ?? "MB"
  );
  const [accountNumber, setAccountNumber] = useState("");
  const [accountHolder, setAccountHolder] = useState("");
  const [monthlyTargetCap, setMonthlyTargetCap] = useState("");
  const [priorityOrder, setPriorityOrder] = useState(String(bankAccounts.length));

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
      setPriorityOrder(String(bankAccounts.length + 1));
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

      <section className="rounded-xl border border-[#E4E3DD] bg-white p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
            Thêm tài khoản ngân hàng VietQR
          </h2>
          <p className="mt-1 text-xs text-[#52525B]">
            Hệ thống hỗ trợ xoay vòng tự động theo trần thu mỗi tháng (ROTATE_BY_CAP) và ghim tài khoản 72 giờ cho từng học sinh.
          </p>
        </div>

        <form
          onSubmit={handleCreateBank}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <div>
            <label
              htmlFor="bank-select"
              className="block text-xs font-semibold text-[#18181B]"
            >
              Ngân hàng (Napas BIN)
            </label>
            <select
              id="bank-select"
              value={selectedBin}
              onChange={(e) => handleSelectBank(e.target.value)}
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
            >
              {VIETNAM_BANKS.map((bank) => (
                <option key={bank.bin} value={bank.bin}>
                  {bank.shortName} ({bank.bin}) — {bank.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="bank-account-number"
              className="block text-xs font-semibold text-[#18181B]"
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
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono text-sm text-[#18181B]"
            />
          </div>

          <div>
            <label
              htmlFor="bank-account-holder"
              className="block text-xs font-semibold text-[#18181B]"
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
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm uppercase text-[#18181B]"
            />
          </div>

          <div>
            <label
              htmlFor="bank-monthly-cap"
              className="block text-xs font-semibold text-[#18181B]"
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
              placeholder="Để trống = không giới hạn"
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#18181B]"
            />
          </div>

          <div>
            <label
              htmlFor="bank-priority"
              className="block text-xs font-semibold text-[#18181B]"
            >
              Thứ tự ưu tiên (nhỏ ưu tiên trước)
            </label>
            <input
              id="bank-priority"
              type="number"
              min={0}
              value={priorityOrder}
              onChange={(e) => setPriorityOrder(e.target.value)}
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#18181B]"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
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
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#18181B]">
            Danh sách tài khoản ({bankAccounts.length})
          </h3>
          <span className="text-xs text-[#52525B]">
            Tải tháng = Đã duyệt + Chờ duyệt + Đang ghim QR (&lt; 72 giờ)
          </span>
        </div>

        {bankAccounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-10 text-center">
            <Building2 className="mx-auto h-8 w-8 text-[#52525B]/50" />
            <p className="mt-2 text-sm font-medium text-[#18181B]">
              Chưa có tài khoản ngân hàng nào
            </p>
            <p className="mt-1 text-xs text-[#52525B]">
              Thêm ít nhất 1 tài khoản để hệ thống sinh mã VietQR tự động cho học sinh.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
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
                  className={`rounded-xl border bg-white p-4 transition-colors ${
                    bank.isActive
                      ? "border-[#E4E3DD]"
                      : "border-[#E4E3DD] bg-[#F8F7F4]/70 opacity-80"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                          {bank.bankShortName}
                        </span>
                        <span className="font-mono text-xs text-[#52525B]">
                          Ưu tiên #{bank.priorityOrder}
                        </span>
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${
                            bank.isActive
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                              : "border-[#E4E3DD] bg-[#F4F4F0] text-[#52525B]"
                          }`}
                        >
                          {bank.isActive ? "Đang hoạt động" : "Tạm dừng"}
                        </span>
                      </div>

                      <p className="mt-2 font-mono text-base font-bold tracking-tight text-[#18181B] tabular-nums">
                        {bank.accountNumber}
                      </p>
                      <p className="text-xs font-medium text-[#52525B]">
                        {bank.accountHolder} · BIN {bank.bankBin}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          editingBankId === bank.id
                            ? setEditingBankId(null)
                            : startEditingBank(bank)
                        }
                        className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5 text-[#52525B]" />
                        <span>{editingBankId === bank.id ? "Đóng" : "Sửa"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleActive(bank)}
                        title={bank.isActive ? "Tạm dừng tài khoản" : "Kích hoạt lại"}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50"
                      >
                        <Power className="h-3.5 w-3.5 text-[#52525B]" />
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
                        className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {editingBankId === bank.id && (
                    <form
                      onSubmit={(e) => void handleSaveBankEdit(e, bank.id)}
                      className="mt-4 space-y-3 rounded-xl border border-[#BFDBFE] bg-[#F8F7F4] p-3.5"
                    >
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor={`edit-bank-bin-${bank.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
                          >
                            Ngân hàng (Napas BIN)
                          </label>
                          <select
                            id={`edit-bank-bin-${bank.id}`}
                            value={editBin}
                            onChange={(e) => handleSelectEditBank(e.target.value)}
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs text-[#18181B]"
                          >
                            {VIETNAM_BANKS.map((item) => (
                              <option key={item.bin} value={item.bin}>
                                {item.shortName} ({item.bin})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-bank-number-${bank.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
                          >
                            Số tài khoản
                          </label>
                          <input
                            id={`edit-bank-number-${bank.id}`}
                            type="text"
                            required
                            value={editAccountNumber}
                            onChange={(e) => setEditAccountNumber(e.target.value)}
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 font-mono text-xs text-[#18181B]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-bank-holder-${bank.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
                          >
                            Tên chủ tài khoản
                          </label>
                          <input
                            id={`edit-bank-holder-${bank.id}`}
                            type="text"
                            required
                            value={editAccountHolder}
                            onChange={(e) => setEditAccountHolder(e.target.value)}
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs uppercase text-[#18181B]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-bank-cap-${bank.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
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
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 font-mono text-xs text-[#18181B] tabular-nums"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-bank-priority-${bank.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
                          >
                            Thứ tự ưu tiên
                          </label>
                          <input
                            id={`edit-bank-priority-${bank.id}`}
                            type="number"
                            min={0}
                            value={editPriorityOrder}
                            onChange={(e) => setEditPriorityOrder(e.target.value)}
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 font-mono text-xs text-[#18181B] tabular-nums"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setEditingBankId(null)}
                          className="min-h-[44px] sm:min-h-[40px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F2F0EA]"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
                        >
                          {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>Lưu</span>
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="mt-4 space-y-2 border-t border-[#E4E3DD] pt-3">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-[#52525B]">Tải tháng hiện tại</span>
                      <span className="font-mono font-semibold text-[#18181B]">
                        {formatVnd(bank.totalTrackedLoad)}
                        {cap !== null ? ` / ${formatVnd(cap)}` : " (Không trần)"}
                      </span>
                    </div>

                    {cap !== null && (
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#F2F0EA]">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isOverCap ? "bg-[#B45309]" : "bg-[#1D4ED8]"
                          }`}
                          style={{ width: `${ratio}%` }}
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] tabular-nums">
                      <div className="rounded-md bg-[#ECFDF5] px-2 py-1.5 text-[#047857]">
                        <div className="opacity-80">Đã duyệt</div>
                        <div className="font-mono font-semibold">
                          {formatVnd(bank.approvedAmount)}
                        </div>
                      </div>
                      <div className="rounded-md bg-[#FFFBEB] px-2 py-1.5 text-[#B45309]">
                        <div className="opacity-80">Chờ duyệt</div>
                        <div className="font-mono font-semibold">
                          {formatVnd(bank.pendingAmount)}
                        </div>
                      </div>
                      <div className="rounded-md bg-[#F8F7F4] px-2 py-1.5 text-[#52525B]">
                        <div className="opacity-80">Ghim QR 72h</div>
                        <div className="font-mono font-semibold">
                          {formatVnd(bank.activePinnedUnpaidAmount)}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (busyId === null) setConfirmDeleteBank(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E4E3DD] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="delete-bank-confirm-title"
              className="text-base font-bold text-[#18181B]"
            >
              Xác nhận xóa tài khoản ngân hàng?
            </h3>
            <p className="mt-2 text-sm text-[#52525B]">
              Tài khoản{" "}
              <strong className="font-mono text-[#18181B]">
                {confirmDeleteBank.bankShortName} ·{" "}
                {confirmDeleteBank.accountNumber}
              </strong>{" "}
              ({confirmDeleteBank.accountHolder}) sẽ bị xóa vĩnh viễn nếu chưa được gắn vào lớp hoặc hóa đơn nào.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => setConfirmDeleteBank(null)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void handleDeleteBank(confirmDeleteBank)}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[38px]"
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
