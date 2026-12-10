import { Router, type Request } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { config } from "./config";
import {
  claimAnonymousOwnership,
  consumePasswordResetToken,
  createEmailUser,
  createPasswordResetToken,
  findPasswordResetToken,
  findUserByEmailAddress,
  getUserByEmail,
  getUserById,
  isUniqueViolation,
  upsertGoogleUser,
} from "./db";
import {
  AUTH_COOKIE,
  authCookieOptions,
  clearAuthCookieOptions,
  signAuthToken,
} from "./jwt-auth";
import { passwordResetEmail, sendEmail } from "./mailer";
import { hashPassword, verifyPassword } from "./password";
import {
  generateResetToken,
  hashResetToken,
  isResetTokenUsable,
  looksLikeResetToken,
  resetPasswordLink,
  resetTokenExpiry,
} from "./passwordReset";

const OAUTH_STATE_COOKIE = "decodoc_oauth_state";

const registerSchema = z.object({
  email: z.string().email("Please enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
  displayName: z.string().trim().max(80).optional(),
});

const loginSchema = z.object({
  email: z.string().email("Please enter a valid email address."),
  password: z.string().min(1, "Please enter your password."),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
});

const resetPasswordSchema = z.object({
  token: z.string().min(1, "This reset link is invalid."),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
});

const RESET_LINK_INVALID = "This reset link is invalid or has expired. Request a new one.";

export const authRouter = Router();

/**
 * Accepts only same-site relative paths ("/library", "/paper/arxiv:1706.03762?tab=x").
 * Anything that could leave the site ("//evil.com", "/\\evil.com", absolute URLs) is rejected.
 */
export function safeReturnTo(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) return null;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point.
  if (trimmed.length > 500 || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed, "http://decodoc.invalid");
    if (parsed.origin !== "http://decodoc.invalid") return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

export function encodeOAuthState(state: string, returnTo: string | null): string {
  return returnTo ? `${state}:${encodeURIComponent(returnTo)}` : state;
}

export function decodeOAuthState(cookie: string | undefined): { state: string; returnTo: string | null } | null {
  if (!cookie) return null;
  const split = cookie.indexOf(":");
  if (split === -1) return { state: cookie, returnTo: null };
  let returnTo: string | null = null;
  try {
    returnTo = safeReturnTo(decodeURIComponent(cookie.slice(split + 1)));
  } catch {
    returnTo = null;
  }
  return { state: cookie.slice(0, split), returnTo };
}

/** Moves the visitor's anonymous private papers and jobs onto the account they just signed in to. */
async function claimSessionData(req: Request, userId: string): Promise<void> {
  const sessionId = req.anonymousSession?.id;
  if (!sessionId) return;
  try {
    await claimAnonymousOwnership(sessionId, userId);
  } catch (error) {
    // Signing in must not fail because the transfer did; the session still grants access.
    console.error("[DecoDoc Auth] Could not transfer anonymous papers to the account:", error);
  }
}

function publicUser(user: {
  id: string;
  email: string | null;
  displayName: string | null;
}) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
  };
}

async function setAuthCookie(
  res: import("express").Response,
  user: { id: string; email: string | null }
) {
  const token = await signAuthToken({ sub: user.id, email: user.email });
  res.cookie(AUTH_COOKIE, token, authCookieOptions());
}

authRouter.get("/config", (_req, res) => {
  res.json({
    google: Boolean(config.googleClientId && config.googleClientSecret),
  });
});

authRouter.get("/me", async (req, res, next) => {
  try {
    if (!req.authUser) {
      return res.status(401).json({ error: "NOT_AUTHENTICATED", message: "Not signed in." });
    }
    const user = await getUserById(req.authUser.id);
    if (!user) {
      return res.status(401).json({ error: "NOT_AUTHENTICATED", message: "Account not found." });
    }
    res.json(publicUser(user));
  } catch (error) {
    next(error);
  }
});

authRouter.post("/register", async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.errors[0]?.message ?? "Invalid registration details.";
      return res.status(400).json({ error: "VALIDATION_ERROR", message });
    }

    const { email, password, displayName } = parsed.data;
    const existing = await findUserByEmailAddress(email);
    if (existing) {
      return res.status(409).json({
        error: "EMAIL_IN_USE",
        message: "An account with this email already exists. Try signing in instead.",
      });
    }

    const user = await createEmailUser(email, await hashPassword(password), displayName);
    await claimSessionData(req, user.id);
    await setAuthCookie(res, user);
    res.status(201).json(publicUser(user));
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({
        error: "EMAIL_IN_USE",
        message: "An account with this email already exists. Try signing in instead.",
      });
    }
    next(error);
  }
});

authRouter.post("/login", async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.errors[0]?.message ?? "Invalid sign-in details.";
      return res.status(400).json({ error: "VALIDATION_ERROR", message });
    }

    const { email, password } = parsed.data;
    const user = await getUserByEmail(email);
    const passwordMatches = user?.passwordHash ? await verifyPassword(password, user.passwordHash) : false;
    if (!user || !user.passwordHash || !passwordMatches) {
      return res.status(401).json({
        error: "INVALID_CREDENTIALS",
        message: "Incorrect email or password.",
      });
    }

    await claimSessionData(req, user.id);
    await setAuthCookie(res, user);
    res.json(publicUser(user));
  } catch (error) {
    next(error);
  }
});

authRouter.post("/forgot-password", async (req, res, next) => {
  try {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.errors[0]?.message ?? "Please enter a valid email address.";
      return res.status(400).json({ error: "VALIDATION_ERROR", message });
    }

    // Same response whether or not the account exists, so emails can't be probed.
    const user = await getUserByEmail(parsed.data.email);
    if (user?.email) {
      const token = generateResetToken();
      await createPasswordResetToken(user.id, hashResetToken(token), resetTokenExpiry());
      // Not awaited: the reply time shouldn't depend on the mail provider.
      void sendEmail(passwordResetEmail(user.email, resetPasswordLink(config.clientOrigin, token))).catch(
        (error: unknown) => {
          console.error("[DecoDoc Auth] Could not send the password reset email:", error);
        }
      );
    }

    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/reset-password", async (req, res, next) => {
  try {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.errors[0]?.message ?? "Invalid reset details.";
      return res.status(400).json({ error: "VALIDATION_ERROR", message });
    }

    const { token, password } = parsed.data;
    if (!looksLikeResetToken(token)) {
      return res.status(400).json({ error: "RESET_TOKEN_INVALID", message: RESET_LINK_INVALID });
    }

    const record = await findPasswordResetToken(hashResetToken(token));
    if (!record || !isResetTokenUsable(record)) {
      return res.status(400).json({ error: "RESET_TOKEN_INVALID", message: RESET_LINK_INVALID });
    }

    const user = await consumePasswordResetToken(record.id, record.userId, await hashPassword(password));
    if (!user) {
      return res.status(400).json({ error: "RESET_TOKEN_INVALID", message: RESET_LINK_INVALID });
    }

    await claimSessionData(req, user.id);
    await setAuthCookie(res, user);
    res.json(publicUser(user));
  } catch (error) {
    next(error);
  }
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(AUTH_COOKIE, clearAuthCookieOptions());
  res.json({ ok: true });
});

authRouter.get("/google", (req, res) => {
  if (!config.googleClientId || !config.googleClientSecret) {
    return res.redirect(
      `${config.clientOrigin}/sign-in?error=${encodeURIComponent("Google sign-in is not available right now.")}`
    );
  }

  const state = randomBytes(24).toString("hex");
  const returnTo = safeReturnTo(req.query.returnTo);
  res.cookie(OAUTH_STATE_COOKIE, encodeOAuthState(state, returnTo), { ...authCookieOptions(), maxAge: 10 * 60 * 1000 });

  const redirectUri = `${config.apiPublicUrl}/api/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    access_type: "online",
    prompt: "select_account",
    state,
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

authRouter.get("/google/callback", async (req, res) => {
  try {
    const { code, state, error } = req.query;
    const saved = decodeOAuthState(req.cookies?.[OAUTH_STATE_COOKIE] as string | undefined);
    res.clearCookie(OAUTH_STATE_COOKIE, clearAuthCookieOptions());

    if (error || !code || typeof code !== "string") {
      return res.redirect(
        `${config.clientOrigin}/sign-in?error=${encodeURIComponent("Google sign-in was cancelled.")}`
      );
    }

    if (!state || !saved || state !== saved.state) {
      return res.redirect(
        `${config.clientOrigin}/sign-in?error=${encodeURIComponent("Sign-in session expired. Please try again.")}`
      );
    }

    const redirectUri = `${config.apiPublicUrl}/api/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      return res.redirect(
        `${config.clientOrigin}/sign-in?error=${encodeURIComponent("Google sign-in failed. Please try again.")}`
      );
    }

    const tokens = (await tokenRes.json()) as { access_token?: string };
    if (!tokens.access_token) {
      return res.redirect(
        `${config.clientOrigin}/sign-in?error=${encodeURIComponent("Google sign-in failed. Please try again.")}`
      );
    }

    const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!profileRes.ok) {
      return res.redirect(
        `${config.clientOrigin}/sign-in?error=${encodeURIComponent("Could not read your Google profile.")}`
      );
    }

    const profile = (await profileRes.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      email_verified?: boolean;
    };

    if (!profile.sub || !profile.email || profile.email_verified !== true) {
      return res.redirect(
        `${config.clientOrigin}/sign-in?error=${encodeURIComponent("Google did not confirm this email address.")}`
      );
    }

    const user = await upsertGoogleUser(profile.sub, profile.email, profile.name ?? null);
    await claimSessionData(req, user.id);
    await setAuthCookie(res, user);
    res.redirect(`${config.clientOrigin}${saved.returnTo ?? "/"}`);
  } catch {
    res.redirect(
      `${config.clientOrigin}/sign-in?error=${encodeURIComponent("Something went wrong with Google sign-in.")}`
    );
  }
});
