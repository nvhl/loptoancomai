import { BookOpen, KeyRound, Sparkles } from "lucide-react";

export default function StudentDashboardPage() {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
          <Sparkles className="h-3.5 w-3.5" />
          Chào mừng bạn đến với Góc học tập
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
          Lớp học của tôi
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Tài khoản học sinh của bạn đã được kích hoạt thành công. Trong Phase
          2, bạn sẽ có thể nhập Mã lớp do giáo viên cung cấp để tham gia lớp
          học, xem bài giảng và làm đề kiểm tra trực tuyến.
        </p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            <KeyRound className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            Bước tiếp theo: Tham gia lớp bằng Mã lớp
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Chuẩn bị sẵn Mã lớp học từ cô giáo để đăng ký vào đúng ca học và
            nhận thông báo lịch mở đề ngay khi tính năng Lớp học được mở ở Phase
            2.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <BookOpen className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            Tài liệu &amp; Phòng thi trực tuyến
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Mỗi tài khoản học sinh hỗ trợ tối đa 2 thiết bị đăng nhập đồng thời
            và tự động lưu nháp bài làm để đảm bảo an toàn khi thi.
          </p>
        </div>
      </section>
    </div>
  );
}
