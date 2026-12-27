import type { ReactNode } from "react";

export const metadata = {
  title: "Diana API",
  description: "Diana internal API and diagnostics",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
