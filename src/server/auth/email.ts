import { writeFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { Resend } from "resend";

export type MagicLinkData = {
  email: string;
  url: string;
  token: string;
  metadata?: Record<string, unknown>;
};

export type MagicLinkEmail = {
  to: string[];
  from: string;
  subject: string;
  text: string;
  html: string;
};

export type EmailSender = (message: MagicLinkEmail) => Promise<void>;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

/**
 * R3 browser-proof seam.
 *
 * There is no existing Magic Link browser fixture. This transport is usable
 * only with an explicit absolute capture path and a loopback Better Auth URL.
 * It captures the genuine Better Auth-generated one-time URL; it does not mint
 * a token, alter callback ownership, or bypass Better Auth verification.
 */
export function createBrowserGateMagicLinkCaptureTransport(input: {
  captureFile: string;
  baseURL: string;
}) {
  const captureFile = input.captureFile.trim();
  if (!captureFile || !isAbsolute(captureFile)) throw new Error("AUTH_CONFIGURATION_UNAVAILABLE");

  let origin: string;
  try {
    const base = new URL(input.baseURL);
    if (!["http:", "https:"].includes(base.protocol) || !isLoopbackHostname(base.hostname)) throw new Error();
    origin = base.origin;
  } catch {
    throw new Error("AUTH_CONFIGURATION_UNAVAILABLE");
  }

  return {
    async sendMagicLink(data: MagicLinkData): Promise<void> {
      try {
        const link = new URL(data.url);
        if (link.origin !== origin) throw new Error();
        await writeFile(
          captureFile,
          JSON.stringify({ email: data.email, url: data.url }),
          { encoding: "utf8", mode: 0o600 },
        );
      } catch {
        throw new Error("AUTH_EMAIL_DELIVERY_FAILED");
      }
    },
  };
}

function isChineseMagicLink(data: MagicLinkData): boolean {
  if (data.metadata?.locale === "zh-Hans" || data.metadata?.locale === "zh") return true;
  try {
    const parsed = new URL(data.url);
    if (parsed.pathname === "/zh" || parsed.pathname.startsWith("/zh/")) return true;
    for (const param of ["callbackURL", "newUserCallbackURL", "errorCallbackURL"]) {
      const value = parsed.searchParams.get(param);
      if (!value) continue;
      if (value === "/zh" || value.startsWith("/zh/") || value.startsWith("/zh?")) return true;
      try {
        const nested = new URL(value, parsed.origin);
        if (nested.pathname === "/zh" || nested.pathname.startsWith("/zh/")) return true;
      } catch {
        // Ignore malformed callback parameter when inferring locale.
      }
    }
  } catch {
    // Fallback to English if URL cannot be parsed.
  }
  return false;
}

export function createMagicLinkEmailTransport(
  send: EmailSender,
  from = "Quick I Ching <noreply@example.com>",
) {
  return {
    async sendMagicLink(data: MagicLinkData): Promise<void> {
      try {
        const safeURL = escapeHtml(data.url);
        const zh = isChineseMagicLink(data);

        if (zh) {
          const textContent = [
            "登录 Quick I Ching",
            "",
            "我们收到了登录你 Quick I Ching 账户的请求。",
            "",
            "请点击下方一次性安全链接完成登录：",
            data.url,
            "",
            "安全提示：此链接 10 分钟内有效，且仅可使用一次。如果这不是你本人的操作，请放心忽略此邮件。",
            "",
            "— Quick I Ching 安全中心",
            "https://www.quickiching.com/zh",
          ].join("\n");

          const htmlContent = `<!DOCTYPE html>
<html lang="zh-Hans">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>登录 Quick I Ching</title>
</head>
<body style="margin: 0; padding: 0; background-color: #0d0b14; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; color: #f5f2eb;">
  <div style="display: none; max-height: 0; overflow: hidden; font-size: 1px; line-height: 1px; color: #fff; opacity: 0;">
    你的 Quick I Ching 一次性登录链接，10 分钟内有效。
  </div>
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #0d0b14; padding: 40px 20px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 520px; background-color: #171324; border: 1px solid rgba(235, 178, 85, 0.25); border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
          <tr>
            <td style="padding: 32px 32px 16px; text-align: center;">
              <p style="margin: 0; font-size: 11px; letter-spacing: 0.15em; color: #ebb255; font-weight: 600;">Quick I Ching · 安全验证</p>
              <h1 style="margin: 12px 0 0; font-size: 24px; font-weight: 400; color: #ffffff; letter-spacing: -0.02em;">登录你的账户</h1>
            </td>
          </tr>
          <tr>
            <td style="padding: 0 32px 24px; font-size: 14px; line-height: 1.6; color: #b8b2a7; text-align: center;">
              <p style="margin: 0 0 24px;">点击下方按钮即可安全登录 Quick I Ching，你当前的解卦进度将会保留。</p>
              <table border="0" cellspacing="0" cellpadding="0" style="margin: 0 auto;">
                <tr>
                  <td align="center" style="border-radius: 8px; background: linear-gradient(135deg, #ebb255, #c88a2c);">
                    <a href="${safeURL}" target="_blank" style="display: inline-block; padding: 14px 32px; font-size: 15px; font-weight: 600; color: #0d0b14; text-decoration: none; border-radius: 8px;">
                      登录 Quick I Ching
                    </a>
                  </td>
                </tr>
              </table>
              <div style="margin-top: 28px; padding: 16px; background-color: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 8px; text-align: left;">
                <p style="margin: 0; font-size: 12px; line-height: 1.5; color: #8e887d;">
                  <strong style="color: #ebb255;">安全提示：</strong>此一次性登录链接 <strong>10 分钟</strong>内有效，且仅可使用一次。如果你未请求此邮件，请放心忽略。
                </p>
              </div>
              <p style="margin: 24px 0 0; font-size: 11px; line-height: 1.5; color: #6e685f; word-break: break-all; text-align: left;">
                如果按钮无法点击，请复制下方链接到浏览器地址栏打开：<br>
                <a href="${safeURL}" style="color: #ebb255; text-decoration: underline;">${safeURL}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding: 16px 32px; background-color: rgba(0,0,0,0.2); border-top: 1px solid rgba(255,255,255,0.05); text-align: center; font-size: 11px; color: #5c564c;">
              <p style="margin: 0;">Quick I Ching · 易经古慧，现代清明</p>
              <p style="margin: 4px 0 0;"><a href="https://www.quickiching.com/zh" style="color: #5c564c; text-decoration: underline;">www.quickiching.com/zh</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

          await send({
            to: [data.email],
            from,
            subject: "你的 Quick I Ching 登录链接",
            text: textContent,
            html: htmlContent,
          });
          return;
        }

        const textContent = [
          "Sign in to Quick I Ching",
          "",
          "We received a request to sign in to your Quick I Ching account.",
          "",
          "Use the link below to securely sign in:",
          data.url,
          "",
          "Security Notice: This link is valid for 10 minutes and can only be used once. If you did not request this email, please safely disregard it.",
          "",
          "— Quick I Ching Security",
          "https://www.quickiching.com",
        ].join("\n");

        const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Sign in to Quick I Ching</title>
</head>
<body style="margin: 0; padding: 0; background-color: #0d0b14; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f5f2eb;">
  <div style="display: none; max-height: 0; overflow: hidden; font-size: 1px; line-height: 1px; color: #fff; opacity: 0;">
    Your one-time sign-in link for Quick I Ching. Valid for 10 minutes.
  </div>
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #0d0b14; padding: 40px 20px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 520px; background-color: #171324; border: 1px solid rgba(235, 178, 85, 0.25); border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
          <tr>
            <td style="padding: 32px 32px 16px; text-align: center;">
              <p style="margin: 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.15em; color: #ebb255; font-weight: 600;">Quick I Ching · Security</p>
              <h1 style="margin: 12px 0 0; font-size: 24px; font-weight: 400; color: #ffffff; letter-spacing: -0.02em;">Sign in to your account</h1>
            </td>
          </tr>
          <tr>
            <td style="padding: 0 32px 24px; font-size: 14px; line-height: 1.6; color: #b8b2a7; text-align: center;">
              <p style="margin: 0 0 24px;">Click the button below to sign in to Quick I Ching. Your reading session will be preserved.</p>
              <table border="0" cellspacing="0" cellpadding="0" style="margin: 0 auto;">
                <tr>
                  <td align="center" style="border-radius: 8px; background: linear-gradient(135deg, #ebb255, #c88a2c);">
                    <a href="${safeURL}" target="_blank" style="display: inline-block; padding: 14px 32px; font-size: 15px; font-weight: 600; color: #0d0b14; text-decoration: none; border-radius: 8px;">
                      Sign in to Quick I Ching
                    </a>
                  </td>
                </tr>
              </table>
              <div style="margin-top: 28px; padding: 16px; background-color: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 8px; text-align: left;">
                <p style="margin: 0; font-size: 12px; line-height: 1.5; color: #8e887d;">
                  <strong style="color: #ebb255;">Security Notice:</strong> This one-time link is valid for <strong>10 minutes</strong> and can only be used once. If you did not request this email, please disregard it.
                </p>
              </div>
              <p style="margin: 24px 0 0; font-size: 11px; line-height: 1.5; color: #6e685f; word-break: break-all; text-align: left;">
                Having trouble with the button? Copy and paste this URL into your browser:<br>
                <a href="${safeURL}" style="color: #ebb255; text-decoration: underline;">${safeURL}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding: 16px 32px; background-color: rgba(0,0,0,0.2); border-top: 1px solid rgba(255,255,255,0.05); text-align: center; font-size: 11px; color: #5c564c;">
              <p style="margin: 0;">Quick I Ching · Ancient Wisdom, Modern Clarification</p>
              <p style="margin: 4px 0 0;"><a href="https://www.quickiching.com" style="color: #5c564c; text-decoration: underline;">www.quickiching.com</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

        await send({
          to: [data.email],
          from,
          subject: "Your Quick I Ching sign-in link",
          text: textContent,
          html: htmlContent,
        });
      } catch {
        throw new Error("AUTH_EMAIL_DELIVERY_FAILED");
      }
    },
  };
}

export function createResendMagicLinkTransport(apiKey: string, from: string) {
  const resend = new Resend(apiKey);
  return createMagicLinkEmailTransport(async (message) => {
    const result = await resend.emails.send({ ...message, from });
    if (result.error) throw new Error("AUTH_EMAIL_DELIVERY_FAILED");
  }, from);
}
