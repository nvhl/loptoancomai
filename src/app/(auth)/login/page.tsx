import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { AuthShell } from "../_components/AuthShell";
import { LoginForm } from "../_components/LoginForm";

export const dynamic = "force-dynamic";

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: "Đăng nhập bằng Google hiện chưa được cấu hình trên hệ thống.",
  google_denied: "Bạn đã hủy đăng nhập bằng Google.",
  google_invalid_state: "Phiên xác thực Google đã hết hạn. Vui lòng thử lại.",
  account_disabled: "Tài khoản của bạn đã bị tạm khóa. Vui lòng liên hệ giáo viên.",
  google_token_failed: "Không thể xác thực với Google. Vui lòng thử lại.",
  google_userinfo_failed: "Không lấy được thông tin tài khoản Google. Vui lòng thử lại.",
  google_auth_failed: "Không thể đăng nhập bằng Google. Vui lòng thử lại.",
};

interface LoginPageProps {
  searchParams?: Promise<{ error?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const session = await getCurrentSession();
  const redirectTo = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/login",
  });
  if (redirectTo) {
    redirect(redirectTo);
  }

  const resolvedParams = searchParams ? await searchParams : undefined;
  const errorCode = resolvedParams?.error;
  const initialError = errorCode
    ? (GOOGLE_ERROR_MESSAGES[errorCode] ?? "Đăng nhập không thành công. Vui lòng thử lại.")
    : null;

  return (
    <AuthShell
      title="Đăng nhập"
      subtitle="Vào lớp học, làm bài kiểm tra và xem kết quả chấm bài."
      footer={
        <>
          Chưa có tài khoản?{" "}
          <Link
            href="/register"
            className="font-semibold text-blue-600 hover:text-blue-700 hover:underline"
          >
            Đăng ký học sinh mới
          </Link>
        </>
      }
    >
      <LoginForm initialError={initialError} />
    </AuthShell>
  );
}
