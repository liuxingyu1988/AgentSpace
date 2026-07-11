"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setupPasswordAction } from "@/features/auth/actions";
import { useLanguage } from "@/features/i18n/language-provider";
import { translateAuthError } from "./auth-error-messages";

export type SetupTokenStatus = "valid" | "invalid";

type FeedbackState =
  | { tone: "idle" }
  | { tone: "error"; message: string };

export function SetupPasswordScreen({
  token,
  status,
}: {
  token: string;
  status: SetupTokenStatus;
}) {
  const { tx } = useLanguage();
  const router = useRouter();
  const [feedback, setFeedback] = useState<FeedbackState>({ tone: "idle" });
  const [isPending, startTransition] = useTransition();

  if (status !== "valid") {
    return (
      <main className="auth-shell auth-shell--entry">
        <section className="auth-card">
          <div className="auth-card__intro">
            <p className="auth-card__eyebrow">{tx("设置密码", "Set your password")}</p>
            <h2>{tx("链接已失效", "This link is no longer valid")}</h2>
            <p>
              {tx(
                "链接已失效，请联系运营方重新发送。",
                "This setup link is invalid, expired, or already used. Please ask your operator to send a new one.",
              )}
            </p>
          </div>
          <div className="auth-actions auth-actions--stack">
            <a className="auth-button" href="/">
              {tx("返回登录", "Back to sign in")}
            </a>
          </div>
        </section>
      </main>
    );
  }

  function handleSubmit(formData: FormData): void {
    setFeedback({ tone: "idle" });
    startTransition(async () => {
      try {
        const result = await setupPasswordAction(formData);
        if (!result.ok) {
          setFeedback({ tone: "error", message: translateAuthError(result.error, tx) });
          return;
        }
        router.push(result.redirectPath ?? "/");
        router.refresh();
      } catch (error) {
        const message = error instanceof Error
          ? translateAuthError(error.message, tx)
          : tx("请求失败，请稍后重试。", "Request failed. Please try again.");
        setFeedback({ tone: "error", message });
      }
    });
  }

  return (
    <main className="auth-shell auth-shell--entry">
      <section className="auth-card">
        <div className="auth-card__intro">
          <p className="auth-card__eyebrow">{tx("设置密码", "Set your password")}</p>
          <h2>{tx("设置你的登录密码", "Set your sign-in password")}</h2>
          <p>
            {tx(
              "运营方已为你创建账号，请设置登录密码。设置完成后将自动进入工作区。",
              "Your operator has provisioned your account. Set a sign-in password to finish and enter the workspace.",
            )}
          </p>
        </div>

        <form
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault();
            handleSubmit(new FormData(event.currentTarget));
          }}
        >
          <input name="token" type="hidden" value={token} />

          <label className="auth-field">
            <span>{tx("密码", "Password")}</span>
            <input
              autoComplete="new-password"
              name="password"
              placeholder={tx("输入密码", "Enter password")}
              required
              type="password"
            />
          </label>

          <label className="auth-field">
            <span>{tx("确认密码", "Confirm password")}</span>
            <input
              autoComplete="new-password"
              name="confirmPassword"
              placeholder={tx("再次输入密码", "Re-enter password")}
              required
              type="password"
            />
          </label>

          <div className="auth-actions auth-actions--stack">
            <button className="auth-button" disabled={isPending} type="submit">
              {isPending ? tx("处理中...", "Working...") : tx("设置密码并进入", "Set password and continue")}
            </button>
            {feedback.tone === "error" ? (
              <p className="auth-feedback" role="alert">
                {feedback.message}
              </p>
            ) : null}
          </div>
        </form>
      </section>
    </main>
  );
}
