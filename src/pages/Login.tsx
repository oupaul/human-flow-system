import { useLoginMode } from "@/hooks/useLoginMode";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthContext";
import { ApiError } from "@/lib/apiClient";
import { authApi, GoogleSsoStatus, MicrosoftSsoStatus } from "@/services/authApi";
import { GoogleSsoError, randomNonce, renderGoogleButton } from "@/lib/googleSso";
import { MicrosoftSsoError, startMicrosoftLogin } from "@/lib/microsoftSso";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import ThemeToggle from "@/components/ThemeToggle";

const SSO_ERROR_KEYS = new Set([
  "no_account",
  "invalid_state",
  "invalid_request",
  "token_exchange_failed",
  "profile_fetch_failed",
  "no_email",
  "server_error",
  "microsoft_error",
  "not_configured",
  "needs_https",
  "wrong_domain",
  "email_not_verified",
  "google_unreachable",
]);

const Login = () => {
  const { t } = useTranslation(["auth", "common"]);
  const { user, login, completeSsoLogin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sso, setSso] = useState<MicrosoftSsoStatus>({ enabled: false, tenantId: null, clientId: null });
  const ssoEnabled = sso.enabled;
  const [google, setGoogle] = useState<GoogleSsoStatus>({ enabled: false, clientId: null, hostedDomain: null });
  const googleButton = useRef<HTMLDivElement>(null);
  const googleNonce = useRef(randomNonce());
  const { i18n } = useTranslation();
  const { ssoOnly } = useLoginMode();
  const [adminForm, setAdminForm] = useState(false);   // 僅單一登入時，管理員要用密碼登入就點「管理員登入」
  const showPasswordForm = !(ssoOnly && (ssoEnabled || google.enabled)) || adminForm;

  useEffect(() => {
    authApi.getMicrosoftSsoStatus().then(setSso);
    authApi.getGoogleSsoStatus().then(setGoogle);
  }, []);

  const showSsoError = (code: string) => setError(t(`auth:login.sso.errors.${SSO_ERROR_KEYS.has(code) ? code : "invalid_request"}`));

  // Google 登入按鈕：Google 官方元件取得 id_token 後交給後端驗證（網域、信箱已驗證等都在後端檢查）
  useEffect(() => {
    if (!google.enabled || !google.clientId || !googleButton.current || user) return;
    const clientId = google.clientId;
    renderGoogleButton(googleButton.current, clientId, googleNonce.current, async (idToken) => {
      setError(null);
      try {
        const token = await authApi.exchangeGoogleIdToken(idToken, googleNonce.current);
        const loggedIn = await completeSsoLogin(token);
        if (!loggedIn) return showSsoError("invalid_request");
        navigate(loggedIn.role === "employee" ? "/my" : "/", { replace: true });
      } catch (err) {
        showSsoError(err instanceof ApiError && err.code ? err.code : "server_error");
      }
    }, i18n.resolvedLanguage).catch((err) => showSsoError(err instanceof GoogleSsoError ? err.code : "invalid_request"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google, user]);

  useEffect(() => {
    const ssoError = searchParams.get("ssoError");
    if (!ssoError) return;
    const key = SSO_ERROR_KEYS.has(ssoError) ? ssoError : "invalid_request";
    setError(t(`auth:login.sso.errors.${key}`));
  }, [searchParams, t]);

  if (user) {
    const redirectTo = user.role === "employee"
      ? "/my"
      : (location.state as { from?: string } | null)?.from || "/";
    return <Navigate to={redirectTo} replace />;
  }

  const handleMicrosoftLogin = async () => {
    if (!sso.tenantId || !sso.clientId) return;
    setError(null);
    try {
      await startMicrosoftLogin(sso.tenantId, sso.clientId);
    } catch (err) {
      const code = err instanceof MicrosoftSsoError ? err.code : "invalid_request";
      setError(t(`auth:login.sso.errors.${SSO_ERROR_KEYS.has(code) ? code : "invalid_request"}`));
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const loggedInUser = await login(username, password);
      navigate(loggedInUser.role === "employee" ? "/my" : "/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("auth:login.defaultError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-gray-100 px-4">
      <div className="absolute right-4 top-4 flex items-center gap-1">
        <ThemeToggle />
        <LanguageSwitcher className="border-input bg-background" />
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{t("auth:login.title")}</CardTitle>
          <CardDescription>{t(showPasswordForm ? "auth:login.description" : "auth:login.ssoOnlyDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          {showPasswordForm && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="username">{t("auth:login.usernameLabel")}</Label>
              <Input
                id="username"
                autoComplete="username"
                autoCapitalize="none"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
              <p className="text-xs text-muted-foreground">{t("auth:login.usernameHint")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("auth:login.passwordLabel")}</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? t("auth:login.loggingIn") : t("auth:login.loginButton")}
            </Button>
          </form>
          )}
          {(ssoEnabled || google.enabled) && (
            <>
              {showPasswordForm && (
              <div className="relative my-4">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-white px-2 text-muted-foreground">{t("auth:login.sso.divider")}</span>
                </div>
              </div>
              )}
              <div className="space-y-2">
                {ssoEnabled && (
                  <Button type="button" variant="outline" className="w-full" onClick={handleMicrosoftLogin}>
                    {t("auth:login.sso.button")}
                  </Button>
                )}
                {google.enabled && <div ref={googleButton} className="flex min-h-[44px] w-full justify-center" />}
              </div>
              {ssoOnly && !adminForm && (
                <div className="mt-4 space-y-2 text-center">
                  <p className="text-xs text-muted-foreground">{t("auth:login.ssoOnlyHint")}</p>
                  <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setAdminForm(true)}>{t("auth:login.adminLogin")}</button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Login;
