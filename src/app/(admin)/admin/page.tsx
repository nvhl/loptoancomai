import { BookOpen, CheckCircle2, FileText, Wallet } from "lucide-react";

const UPCOMING_MODULES = [
  {
    title: "Quản lý Khóa học & Lớp",
    description:
      "Tạo khóa học, chia nhiều ca học với mã lớp riêng, import danh sách học sinh từ Excel và tổ chức cây Kỳ - Chương - Bài.",
    phase: "Phase 2",
    icon: BookOpen,
  },
  {
    title: "Tạo đề PDF",
    description:
      "Tải lên file PDF đề thi, dán nhanh đáp án 3 phần bằng regex chuẩn GDPT 2018 và cài đặt lịch mở/đóng theo từng ca.",
    phase: "Phase 3",
    icon: FileText,
  },
  {
    title: "Duyệt học phí VietQR",
    description:
      "Quản lý đa tài khoản ngân hàng, sinh mã VietQR tự động theo hạn mức và duyệt ảnh chuyển khoản một chạm.",
    phase: "Phase 5",
    icon: Wallet,
  },
] as const;

export default function AdminDashboardPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Nền tảng Phase 1 đã sẵn sàng
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
          Bảng điều khiển Giáo viên
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Hệ thống xác thực tài khoản, phân quyền phiên đăng nhập và lưu trữ tệp
          riêng tư Cloudflare R2 đã hoạt động ổn định. Các phân hệ nghiệp vụ
          tiếp theo sẽ được kích hoạt theo lộ trình bên dưới.
        </p>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {UPCOMING_MODULES.map((mod) => {
          const Icon = mod.icon;
          return (
            <div
              key={mod.title}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <Icon className="h-5 w-5" />
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                  {mod.phase}
                </span>
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900">
                {mod.title}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                {mod.description}
              </p>
            </div>
          );
        })}
      </section>
    </div>
  );
}
