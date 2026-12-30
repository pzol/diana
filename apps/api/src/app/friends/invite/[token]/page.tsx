import { FriendInviteTokenSchema } from "@diana/contracts";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Friend Invite — Diana",
  description: "Open this invite in the Diana app to connect with your friend.",
};

export default async function FriendInviteLandingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const parsed = FriendInviteTokenSchema.safeParse(token);

  if (!parsed.success) {
    return (
      <main
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          backgroundColor: "#0b0f14",
          color: "#f1f5f9",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        <section
          style={{
            maxWidth: "420px",
            width: "100%",
            backgroundColor: "#141a22",
            border: "1px solid #243041",
            borderRadius: "16px",
            padding: "28px 24px",
            textAlign: "center",
          }}
        >
          <h1 style={{ margin: "0 0 12px", fontSize: "22px", fontWeight: 700 }}>Invalid invite link</h1>
          <p style={{ margin: 0, fontSize: "15px", lineHeight: 1.5, color: "#94a3b8" }}>
            This friend invite link is malformed or no longer valid. Ask your friend to share a fresh link from Diana.
          </p>
        </section>
      </main>
    );
  }

  const deepLinkUrl = `diana://friends/invite/${parsed.data}`;

  return (
    <>
      <meta httpEquiv="refresh" content={`0;url=${deepLinkUrl}`} />
      <main
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          backgroundColor: "#0b0f14",
          color: "#f1f5f9",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        <section
          style={{
            maxWidth: "420px",
            width: "100%",
            backgroundColor: "#141a22",
            border: "1px solid #243041",
            borderRadius: "16px",
            padding: "28px 24px",
            textAlign: "center",
          }}
        >
          <h1 style={{ margin: "0 0 12px", fontSize: "22px", fontWeight: 700 }}>
            You&apos;re invited to be friends on Diana
          </h1>
          <p style={{ margin: "0 0 24px", fontSize: "15px", lineHeight: 1.5, color: "#94a3b8" }}>
            Tap the button below to open this invite in the Diana app and choose whether to share your food log.
          </p>
          <a
            href={deepLinkUrl}
            style={{
              display: "inline-block",
              width: "100%",
              boxSizing: "border-box",
              padding: "14px 20px",
              borderRadius: "12px",
              backgroundColor: "#22c55e",
              color: "#052e16",
              fontSize: "16px",
              fontWeight: 700,
              textDecoration: "none",
            }}
          >
            Open in Diana
          </a>
          <p style={{ margin: "20px 0 0", fontSize: "13px", lineHeight: 1.5, color: "#64748b" }}>
            Don&apos;t have Diana installed yet? Install Diana on your phone, sign in, and tap this link again to
            accept.
          </p>
        </section>
      </main>
    </>
  );
}
