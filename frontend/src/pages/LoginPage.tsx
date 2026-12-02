import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Lock, Mail, ShieldAlert, UserRound } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLottery } from "@/store/lottery";
import { api } from "@/lib/api";

const LoginPage = () => {
  const [searchParams] = useSearchParams();
  const next = searchParams.get("next");
  const navigate = useNavigate();
  const { login } = useLottery();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRegistering, setIsRegistering] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [recoveryMode, setRecoveryMode] = useState<"username" | "password" | null>(null);
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryOtp, setRecoveryOtp] = useState("");
  const [recoveryCodeSent, setRecoveryCodeSent] = useState(false);
  const [recoveredUsername, setRecoveredUsername] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [confirmRecoveryPassword, setConfirmRecoveryPassword] = useState("");

  const submit = async (mail: string, pass: string) => {
    setIsSubmitting(true);
    try {
      if (isVerifyingOtp) {
        await api.verifyEmail(verificationEmail, otp);
        setEmail(verificationEmail);
        setOtp("");
        setIsVerifyingOtp(false);
        setIsRegistering(false);
        setError(null);
        toast.success("Gmail đã xác minh. Vui lòng đăng nhập để kích hoạt phiên.");
        return;
      }

      if (isRegistering) {
        if (pass !== confirmPassword) {
          setError("Mật khẩu nhập lại không khớp.");
          return;
        }
        const result = await api.register({
          fullName: name,
          username: username || mail.split("@")[0],
          email: mail,
          password: pass,
          confirmPassword,
        });
        setVerificationEmail(result.email);
        setIsVerifyingOtp(true);
        setError(null);
        toast.success("Đã gửi mã OTP đến Gmail của bạn.");
        return;
      }

      const result = await login(mail, pass);
      if (!result.ok) {
        setError(result.error ?? "Đăng nhập không thành công.");
        return;
      }
      setError(null);
      toast.success("Đăng nhập thành công.");
      if (result.userRole === "USER" && !result.profileComplete) {
        navigate("/tai-khoan?required=1", { replace: true });
        return;
      }
      const roleTarget = result.userRole === "ADMIN" || result.userRole === "ORGANIZER" || result.userRole === "DRAW_OPERATOR"
        ? "/quan-tri"
        : "/";
      navigate(next ?? roleTarget, { replace: true });
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Không thể hoàn tất yêu cầu.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const resendCode = async () => {
    try {
      const result = await api.resendVerificationCode(verificationEmail || email);
      setVerificationEmail(verificationEmail || email);
      setIsVerifyingOtp(true);
      setIsRegistering(false);
      setError(null);
      toast.success(result.message);
    } catch (resendError) {
      setError(resendError instanceof Error ? resendError.message : "Không thể gửi lại mã OTP.");
    }
  };

  const beginRecovery = (mode: "username" | "password") => {
    setRecoveryMode(mode);
    setRecoveryEmail(email.includes("@") ? email : "");
    setRecoveryOtp("");
    setRecoveryCodeSent(false);
    setRecoveredUsername("");
    setRecoveryPassword("");
    setConfirmRecoveryPassword("");
    setError(null);
  };

  const endRecovery = () => {
    setRecoveryMode(null);
    setRecoveryCodeSent(false);
    setRecoveredUsername("");
    setError(null);
  };

  const submitRecovery = async () => {
    if (!recoveryMode) return;
    setIsSubmitting(true);
    try {
      if (!recoveryCodeSent) {
        const result = await api.requestRecoveryOtp(
          recoveryEmail,
          recoveryMode === "username" ? "recover_username" : "reset_password",
        );
        setRecoveryCodeSent(true);
        setError(null);
        toast.message(result.message);
        return;
      }

      if (recoveryMode === "username") {
        const result = await api.recoverUsername(recoveryEmail, recoveryOtp);
        setRecoveredUsername(result.username);
        setError(null);
        toast.success("Đã xác minh OTP. Đây là tên tài khoản của bạn.");
        return;
      }

      if (recoveryPassword !== confirmRecoveryPassword) {
        setError("Mật khẩu nhập lại không khớp.");
        return;
      }
      await api.resetForgottenPassword({
        email: recoveryEmail,
        otp: recoveryOtp,
        newPassword: recoveryPassword,
        confirmPassword: confirmRecoveryPassword,
      });
      setEmail(recoveryEmail);
      setPassword("");
      endRecovery();
      toast.success("Đã đặt lại mật khẩu. Hãy đăng nhập bằng mật khẩu mới.");
    } catch (recoveryError) {
      setError(recoveryError instanceof Error ? recoveryError.message : "Không thể hoàn tất yêu cầu.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const resendRecoveryCode = async () => {
    if (!recoveryMode) return;
    try {
      const result = await api.requestRecoveryOtp(
        recoveryEmail,
        recoveryMode === "username" ? "recover_username" : "reset_password",
      );
      toast.message(result.message);
    } catch (recoveryError) {
      setError(recoveryError instanceof Error ? recoveryError.message : "Không thể gửi mã OTP.");
    }
  };

  return (
    <div className="container grid gap-10 py-14 lg:grid-cols-[0.95fr_1.05fr] lg:py-20">
      <div className="mx-auto w-full max-w-md">
        <Badge variant="soft" className="mb-5">
          <UserRound className="h-3 w-3" />
          Đăng nhập hệ thống
        </Badge>
        <h1 className="text-[32px] font-extrabold leading-tight tracking-[-0.025em]">
          Đăng nhập Lucky<span className="text-gradient-gold">Draw</span>
        </h1>
        <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
          Vai trò được xác thực ở tầng dữ liệu qua token, không chỉ dựa vào việc ẩn menu ở giao diện.
        </p>

        <form
          className="mt-8 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (recoveryMode) {
              void submitRecovery();
              return;
            }
            void submit(email, password);
          }}
        >
          {recoveryMode ? (
            <>
              <p className="rounded-md border border-border bg-secondary/30 px-3 py-2 text-[13px] text-muted-foreground">
                {recoveryCodeSent
                  ? "Nếu Gmail thuộc tài khoản đã xác minh, mã OTP sẽ có hiệu lực trong 10 phút."
                  : recoveryMode === "username"
                    ? "Nhập Gmail đã đăng ký. Mã OTP sẽ xác minh trước khi hiển thị tên tài khoản."
                    : "Nhập Gmail đã đăng ký. Sau khi xác minh OTP, bạn có thể đặt mật khẩu mới."}
              </p>
              <div>
                <Label htmlFor="recovery-email" className="mb-2 block text-[13px] text-muted-foreground">Gmail đăng ký</Label>
                <Input
                  id="recovery-email"
                  type="email"
                  autoComplete="email"
                  value={recoveryEmail}
                  onChange={(event) => setRecoveryEmail(event.target.value)}
                  readOnly={recoveryCodeSent}
                  placeholder="ban@gmail.com"
                  required
                />
              </div>
              {recoveryCodeSent && !recoveredUsername && (
                <>
                  <div>
                    <Label htmlFor="recovery-otp" className="mb-2 block text-[13px] text-muted-foreground">Mã OTP</Label>
                    <Input
                      id="recovery-otp"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={recoveryOtp}
                      onChange={(event) => setRecoveryOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="000000"
                      minLength={6}
                      maxLength={6}
                      required
                    />
                    <p className="mt-1 text-[11px] text-muted-foreground">Mã có hiệu lực trong 10 phút.</p>
                  </div>
                  {recoveryMode === "password" && (
                    <>
                      <div>
                        <Label htmlFor="recovery-password" className="mb-2 block text-[13px] text-muted-foreground">Mật khẩu mới</Label>
                        <Input
                          id="recovery-password"
                          type="password"
                          autoComplete="new-password"
                          value={recoveryPassword}
                          onChange={(event) => setRecoveryPassword(event.target.value)}
                          minLength={6}
                          maxLength={128}
                          required
                        />
                      </div>
                      <div>
                        <Label htmlFor="confirm-recovery-password" className="mb-2 block text-[13px] text-muted-foreground">Nhập lại mật khẩu mới</Label>
                        <Input
                          id="confirm-recovery-password"
                          type="password"
                          autoComplete="new-password"
                          value={confirmRecoveryPassword}
                          onChange={(event) => setConfirmRecoveryPassword(event.target.value)}
                          minLength={6}
                          maxLength={128}
                          required
                        />
                      </div>
                    </>
                  )}
                </>
              )}
              {recoveredUsername && (
                <p role="status" className="rounded-md border border-gold/40 bg-gold/10 px-4 py-3 text-[14px]">
                  Tên tài khoản của bạn: <strong className="font-mono-nums">{recoveredUsername}</strong>
                </p>
              )}
            </>
          ) : (
            <>
              {isVerifyingOtp ? (
                <div className="space-y-4">
                  <p className="rounded-md border border-border bg-secondary/30 px-3 py-2 text-[13px] text-muted-foreground">
                    Nhập mã 6 chữ số đã gửi đến <span className="font-medium text-foreground">{verificationEmail}</span>.
                    Mã có hiệu lực trong 10 phút.
                  </p>
                  <div>
                    <Label htmlFor="verification-otp" className="mb-2 block text-[13px] text-muted-foreground">Mã OTP</Label>
                    <Input
                      id="verification-otp"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={otp}
                      onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="000000"
                      minLength={6}
                      maxLength={6}
                      required
                    />
                  </div>
                </div>
              ) : isRegistering && <div>
                <Label htmlFor="name" className="mb-2 block text-[13px] text-muted-foreground">Họ và tên</Label>
                <Input id="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Nguyễn Văn An" required minLength={2} />
              </div>}
              {!isVerifyingOtp && isRegistering && <div>
                <Label htmlFor="username" className="mb-2 block text-[13px] text-muted-foreground">Tên đăng nhập</Label>
                <Input id="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="nguyenvanan" minLength={3} required />
              </div>}
              {!isVerifyingOtp && <div>
                <Label htmlFor="email" className="mb-2 block text-[13px] text-muted-foreground">
                  {isRegistering ? "Gmail" : "Gmail hoặc tên tài khoản"}
                </Label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="email"
                    type={isRegistering ? "email" : "text"}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder={isRegistering ? "ban@gmail.com" : "ban@gmail.com hoặc tên tài khoản"}
                    className="pl-9"
                    autoComplete={isRegistering ? "email" : "username"}
                    required
                  />
                </div>
              </div>}

              {!isVerifyingOtp && <div>
                <Label htmlFor="password" className="mb-2 block text-[13px] text-muted-foreground">
                  Mật khẩu
                </Label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="••••••••"
                    className="pl-9"
                    autoComplete="current-password"
                    required
                  />
                </div>
              </div>}

              {!isVerifyingOtp && isRegistering && <div>
                <Label htmlFor="confirm-password" className="mb-2 block text-[13px] text-muted-foreground">
                  Nhập lại mật khẩu
                </Label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="confirm-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Nhập lại mật khẩu"
                    className="pl-9"
                    autoComplete="new-password"
                    required
                  />
                </div>
              </div>}
            </>
          )}

          {error ? (
            <p className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/12 px-3 py-2.5 text-[12px] text-destructive-text">
              <ShieldAlert className="h-3.5 w-3.5" />
              {error}
            </p>
          ) : null}

          <Button type="submit" size="lg" className="w-full" disabled={isSubmitting || Boolean(recoveredUsername)}>
            {isSubmitting
              ? "Đang xử lý..."
              : recoveryMode
                ? !recoveryCodeSent ? "Gửi mã OTP" : recoveryMode === "username" ? "Xác minh OTP" : "Đặt lại mật khẩu"
                : isVerifyingOtp ? "Xác minh Gmail" : isRegistering ? "Gửi mã OTP" : "Đăng nhập"}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </form>
        {recoveryMode ? (
          <div className="mt-2 flex flex-col gap-1">
            {recoveryCodeSent && !recoveredUsername && (
              <Button type="button" variant="link" onClick={resendRecoveryCode}>Gửi lại mã OTP</Button>
            )}
            <Button type="button" variant="link" onClick={endRecovery}>Quay lại đăng nhập</Button>
          </div>
        ) : isVerifyingOtp ? (
          <div className="mt-2 flex flex-col gap-1">
            <Button type="button" variant="link" onClick={resendCode}>Gửi lại mã OTP</Button>
            <Button type="button" variant="link" onClick={() => { setIsVerifyingOtp(false); setIsRegistering(false); setError(null); }}>
              Quay lại đăng nhập
            </Button>
          </div>
        ) : (
          <>
            <Button type="button" variant="link" className="mt-2 w-full" onClick={() => { setIsRegistering((value) => !value); setError(null); }}>
              {isRegistering ? "Đã có tài khoản? Đăng nhập" : "Chưa có tài khoản? Đăng ký người mua"}
            </Button>
            {!isRegistering && error?.includes("chưa được kích hoạt") && (
              <Button type="button" variant="link" className="w-full" onClick={resendCode}>
                Gửi lại mã xác minh Gmail
              </Button>
            )}
            {!isRegistering && (
              <div className="mt-2 flex justify-center gap-4">
                <Button type="button" variant="link" onClick={() => beginRecovery("username")}>Quên tên tài khoản?</Button>
                <Button type="button" variant="link" onClick={() => beginRecovery("password")}>Quên mật khẩu?</Button>
              </div>
            )}
          </>
        )}

        <p className="mt-5 rounded-md border border-border bg-card px-4 py-3 text-[12px] leading-relaxed text-muted-foreground">
          Tài khoản <span className="font-mono-nums text-foreground">ADMIN</span> không thể tự đăng ký qua
          giao diện; chỉ tài khoản được cấp trong cơ sở dữ liệu mới có quyền quản trị toàn hệ thống.
        </p>
      </div>

      <div>
        <div className="mt-6 rounded-xl border border-border bg-secondary/30 p-5">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Thông tin đăng nhập được xác thực trực tiếp với PostgreSQL qua backend API. Mật khẩu không được
            gửi hoặc kiểm tra trong frontend.
          </p>
          <Button asChild variant="outline" size="sm" className="mt-4">
            <Link to="/chuong-trinh">Tiếp tục xem chương trình</Link>
          </Button>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
