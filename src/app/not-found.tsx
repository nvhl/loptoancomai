import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function NotFoundPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#EEF2F7] px-4 py-16">
      <div className="wdh-card w-full max-w-md p-8 text-center">
        <span className="inline-flex rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1 text-xs font-bold text-[#1D4ED8]">
          Lỗi 404
        </span>
        <h1 className="mt-3.5 text-2xl font-bold tracking-[-0.02em] text-[#0F172A]">
          Không tìm thấy trang
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#475569]">
          Đường dẫn bạn truy cập không tồn tại hoặc không khả dụng trên tên miền
          hiện tại.
        </p>
        <div className="mt-6">
          <Link
            href="/"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 text-sm font-semibold text-white transition hover:bg-[#1E40AF]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Về trang chủ</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
