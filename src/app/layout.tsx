import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Web Chấm Bài",
  description: "Hệ thống dạy học, chấm bài và quản lý lớp học",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi">
      <body className="antialiased bg-white text-slate-900">{children}</body>
    </html>
  );
}
