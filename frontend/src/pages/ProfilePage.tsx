import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, UserRound } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RequireLogin } from "@/components/shared/RequireLogin";
import { useLottery } from "@/store/lottery";
import { api } from "@/lib/api";

type AddressUnit = { code: string; name: string; type: string };
type AddressProvince = AddressUnit;
type AddressDistrict = AddressUnit;
type AddressWard = AddressUnit;
type AddressResponse<T> = { success: boolean; data: T[] };

const addressApi = "https://www.tinhthanhpho.com/api/v1";

async function loadAddressUnits<T>(path: string, signal: AbortSignal): Promise<T[]> {
  const response = await fetch(`${addressApi}${path}`, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const result = await response.json() as AddressResponse<T>;
  if (!result.success || !Array.isArray(result.data)) {
    throw new Error("Invalid address data response.");
  }
  return result.data;
}

const ProfilePage = () => {
  const { currentUser, updateProfile, changeUsername } = useLottery();
  const [name, setName] = useState(currentUser?.name ?? "");
  const [phone, setPhone] = useState(currentUser?.phone ?? "");
  const [address, setAddress] = useState(currentUser?.address ?? "");
  const [province, setProvince] = useState(currentUser?.province ?? "");
  const [district, setDistrict] = useState(currentUser?.district ?? "");
  const [ward, setWard] = useState(currentUser?.ward ?? "");
  const [provinces, setProvinces] = useState<AddressProvince[]>([]);
  const [districts, setDistricts] = useState<AddressDistrict[]>([]);
  const [wards, setWards] = useState<AddressWard[]>([]);
  const [addressLoadError, setAddressLoadError] = useState<string | null>(null);
  const [preferredContactMethod, setPreferredContactMethod] = useState<"email" | "phone" | "zalo">(
    currentUser?.preferredContactMethod ?? "phone",
  );
  const [saving, setSaving] = useState(false);
  const [username, setUsername] = useState(currentUser?.username ?? "");
  const [newUsername, setNewUsername] = useState(currentUser?.username ?? "");
  const [usernameOtp, setUsernameOtp] = useState("");
  const [usernameOtpRequested, setUsernameOtpRequested] = useState(false);
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [passwordOtp, setPasswordOtp] = useState("");
  const [passwordOtpRequested, setPasswordOtpRequested] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    if (!currentUser) return;
    setName(currentUser.name);
    setUsername(currentUser.username ?? "");
    setNewUsername(currentUser.username ?? "");
    setPhone(currentUser.phone ?? "");
    setAddress(currentUser.address ?? "");
    setProvince(currentUser.province ?? "");
    setDistrict(currentUser.district ?? "");
    setWard(currentUser.ward ?? "");
    setPreferredContactMethod(currentUser.preferredContactMethod ?? "phone");
  }, [currentUser]);

  useEffect(() => {
    const controller = new AbortController();
    void loadAddressUnits<AddressProvince>("/provinces?limit=100", controller.signal)
      .then((result) => {
        setProvinces(result);
        const selected = result.find((item) => item.name === province || `${item.type} ${item.name}` === province);
        if (selected) setProvince(selected.name);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setAddressLoadError("Không thể tải danh sách tỉnh/thành phố. Vui lòng tải lại trang.");
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!province || !provinces.length) return;
    const selectedProvince = provinces.find((item) => item.name === province);
    if (!selectedProvince) {
      setDistricts([]);
      setWards([]);
      return;
    }

    const controller = new AbortController();
    setAddressLoadError(null);
    void loadAddressUnits<AddressDistrict>(
      `/provinces/${selectedProvince.code}/districts?limit=100`,
      controller.signal,
    )
      .then((result) => {
        setDistricts(result);
        const selected = result.find((item) => item.name === district || `${item.type} ${item.name}` === district);
        if (selected) setDistrict(selected.name);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setDistricts([]);
        setWards([]);
        setAddressLoadError("Không thể tải danh sách quận/huyện. Vui lòng thử chọn lại tỉnh/thành phố.");
      });
    return () => controller.abort();
  }, [province, provinces]);

  useEffect(() => {
    if (!district || !districts.length) return;
    const selectedDistrict = districts.find((item) => item.name === district);
    if (!selectedDistrict) {
      setWards([]);
      return;
    }

    const controller = new AbortController();
    setAddressLoadError(null);
    void loadAddressUnits<AddressWard>(
      `/districts/${selectedDistrict.code}/wards?limit=100`,
      controller.signal,
    )
      .then((result) => {
        setWards(result);
        const selected = result.find((item) => item.name === ward || `${item.type} ${item.name}` === ward);
        if (selected) setWard(selected.name);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setWards([]);
        setAddressLoadError("Không thể tải danh sách phường/xã. Vui lòng thử chọn lại quận/huyện.");
      });
    return () => controller.abort();
  }, [district, districts]);

  if (!currentUser) return <RequireLogin title="Đăng nhập để quản lý tài khoản" description="Cập nhật thông tin liên hệ và bảo vệ tài khoản mua vé của bạn." />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    const result = await updateProfile({
      fullName: name,
      phone: preferredContactMethod === "email" ? "" : phone,
      address,
      province,
      district,
      ward,
      preferredContactMethod,
    });
    setSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success("Đã cập nhật thông tin cá nhân.");
  };

  const requestUsernameOtp = async () => {
    if (!/^[A-Za-z0-9_.-]{3,50}$/.test(newUsername)) {
      toast.error("Tên tài khoản cần từ 3–50 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.");
      return;
    }
    if (newUsername === username) {
      toast.error("Tên tài khoản mới phải khác tên hiện tại.");
      return;
    }
    try {
      await api.requestSecurityOtp("change_username");
      setUsernameOtpRequested(true);
      setUsernameOtp("");
      toast.success(`Đã gửi mã OTP đến ${currentUser.email}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể gửi mã OTP.");
    }
  };

  const saveUsername = async (event: React.FormEvent) => {
    event.preventDefault();
    setUsernameSaving(true);
    const result = await changeUsername(newUsername, usernameOtp);
    setUsernameSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setUsername(result.username ?? newUsername);
    setNewUsername(result.username ?? newUsername);
    setUsernameOtp("");
    setUsernameOtpRequested(false);
    toast.success("Đã đổi tên tài khoản sau khi xác minh OTP.");
  };

  const requestPasswordOtp = async () => {
    try {
      await api.requestSecurityOtp("change_password");
      setPasswordOtpRequested(true);
      setPasswordOtp("");
      toast.success(`Đã gửi mã OTP đến ${currentUser.email}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể gửi mã OTP.");
    }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error("Mật khẩu nhập lại không khớp.");
      return;
    }
    setPasswordSaving(true);
    try {
      await api.changePassword({ otp: passwordOtp, newPassword, confirmPassword });
      setPasswordOtp("");
      setPasswordOtpRequested(false);
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Đã đổi mật khẩu sau khi xác minh OTP.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể đổi mật khẩu.");
    } finally {
      setPasswordSaving(false);
    }
  };

  return (
    <div className="container max-w-3xl py-10">
      <Badge variant="soft"><UserRound className="h-3 w-3" /> Tài khoản người mua</Badge>
      <h1 className="mt-4 text-2xl font-extrabold sm:text-[30px]">Quản lý tài khoản</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">Chọn riêng thông tin cá nhân hoặc thay đổi tài khoản và mật khẩu.</p>
      <Tabs defaultValue="personal" className="mt-8">
        <TabsList className="h-auto flex-wrap gap-1 rounded-md bg-secondary/60 p-1">
          <TabsTrigger value="personal">Thông tin cá nhân</TabsTrigger>
          <TabsTrigger value="security">Thay đổi tài khoản / mật khẩu</TabsTrigger>
        </TabsList>
        <TabsContent value="personal" className="space-y-5">
          {currentUser.role === "USER" && !currentUser.profileComplete && (
            <p role="status" className="rounded-md border border-gold/40 bg-gold/10 px-4 py-3 text-[13px]">
              Vui lòng hoàn thiện số điện thoại, địa chỉ và phương thức liên lạc trước khi mua vé.
            </p>
          )}
          <form onSubmit={submit} className="space-y-5 rounded-xl border border-border bg-card p-6 shadow-e1">
            <div>
              <Label htmlFor="profile-name">Họ và tên</Label>
              <Input id="profile-name" className="mt-2" value={name} onChange={(event) => setName(event.target.value)} required minLength={2} />
            </div>
            <div>
              <Label htmlFor="profile-contact-method">Phương thức liên lạc ưu tiên</Label>
              <Select value={preferredContactMethod} onValueChange={(value: "email" | "phone" | "zalo") => setPreferredContactMethod(value)}>
                <SelectTrigger id="profile-contact-method" className="mt-2">
                  <SelectValue placeholder="Chọn phương thức liên lạc" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="email">Email</SelectItem>
                  <SelectItem value="phone">Điện thoại</SelectItem>
                  <SelectItem value="zalo">Zalo</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {preferredContactMethod === "email" ? (
              <div>
                <Label htmlFor="profile-email">Địa chỉ email liên hệ</Label>
                <Input id="profile-email" className="mt-2" type="email" value={currentUser.email} readOnly required />
                <p className="mt-1.5 text-[11px] text-muted-foreground">Sử dụng email đã xác minh của tài khoản.</p>
              </div>
            ) : (
              <div>
                <Label htmlFor="profile-phone">{preferredContactMethod === "zalo" ? "Số điện thoại Zalo" : "Số điện thoại"}</Label>
                <Input
                  id="profile-phone"
                  className="mt-2"
                  type="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="09xx xxx xxx"
                  pattern="(?:\\+84\\s?|0)[0-9\\s().-]{8,14}"
                  title="Nhập số điện thoại Việt Nam hợp lệ."
                  required
                  minLength={9}
                  maxLength={20}
                />
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="profile-province">Tỉnh / thành phố</Label>
                <Select value={province || undefined} onValueChange={(value) => { setProvince(value); setDistricts([]); setWards([]); setDistrict(""); setWard(""); setAddressLoadError(null); }}>
                  <SelectTrigger id="profile-province" className="mt-2"><SelectValue placeholder="Chọn tỉnh/thành phố" /></SelectTrigger>
                  <SelectContent>{provinces.map((item) => <SelectItem key={item.code} value={item.name}>{item.type} {item.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="profile-district">Quận / huyện</Label>
                <Select value={district || undefined} onValueChange={(value) => { setDistrict(value); setWards([]); setWard(""); setAddressLoadError(null); }} disabled={!province || !districts.length}>
                  <SelectTrigger id="profile-district" className="mt-2"><SelectValue placeholder="Chọn quận/huyện" /></SelectTrigger>
                  <SelectContent>{districts.map((item) => <SelectItem key={item.code} value={item.name}>{item.type} {item.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="profile-ward">Phường / xã</Label>
                <Select value={ward || undefined} onValueChange={setWard} disabled={!district || !wards.length}>
                  <SelectTrigger id="profile-ward" className="mt-2"><SelectValue placeholder="Chọn phường/xã" /></SelectTrigger>
                  <SelectContent>{wards.map((item) => <SelectItem key={item.code} value={item.name}>{item.type} {item.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="profile-address">Số nhà, tên đường</Label>
              <Input id="profile-address" className="mt-2" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Ví dụ: 12 Nguyễn Trãi" maxLength={500} required />
              <p className="mt-1.5 text-[11px] text-muted-foreground">Chọn địa chỉ hành chính trong danh sách phía trên; nhập số nhà và tên đường tại đây.</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Danh mục địa chỉ: <a href="https://www.tinhthanhpho.com/" target="_blank" rel="noreferrer" className="underline">TinhThanhPho.com</a>
              </p>
            </div>
            {addressLoadError && <p role="alert" className="text-sm text-destructive">{addressLoadError}</p>}
            <div className="flex items-center justify-end border-t border-border pt-5">
              <Button type="submit" disabled={saving || Boolean(addressLoadError) || !provinces.length || !districts.length || !wards.length}>{saving ? "Đang lưu..." : "Lưu thông tin cá nhân"} <CheckCircle2 className="h-4 w-4" /></Button>
            </div>
          </form>
        </TabsContent>
        <TabsContent value="security">
          <section className="space-y-5 rounded-xl border border-border bg-card p-6 shadow-e1">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><KeyRound className="h-4 w-4 text-gold" /> Tài khoản và mật khẩu</h2>
          <p className="mt-1 text-[12px] text-muted-foreground">
            Mọi thay đổi đều cần mã OTP gửi đến Gmail đã đăng ký: <span className="font-medium text-foreground">{currentUser.email}</span>
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Tên tài khoản này cũng có thể dùng để đăng nhập; Gmail đăng ký là địa chỉ nhận mã xác minh.
          </p>
        </div>
        <form onSubmit={saveUsername} className="space-y-4 border-t border-border pt-5">
          <h3 className="text-sm font-semibold">Đổi tên tài khoản</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="current-username">Tên tài khoản hiện tại</Label>
              <Input id="current-username" className="mt-2" value={username} readOnly />
            </div>
            <div>
              <Label htmlFor="new-username">Tên tài khoản mới</Label>
              <Input
                id="new-username"
                className="mt-2"
                autoComplete="username"
                value={newUsername}
                onChange={(event) => setNewUsername(event.target.value)}
                minLength={3}
                maxLength={50}
                pattern="[A-Za-z0-9_.-]+"
                required
              />
            </div>
          </div>
          {usernameOtpRequested && (
            <div>
              <Label htmlFor="username-otp">Mã OTP</Label>
              <Input
                id="username-otp"
                className="mt-2"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={usernameOtp}
                onChange={(event) => setUsernameOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                minLength={6}
                maxLength={6}
                required
              />
              <p className="mt-1 text-[11px] text-muted-foreground">Mã có hiệu lực 10 phút, tối đa 5 lần nhập.</p>
              <Button type="button" variant="link" className="h-auto px-0 py-1 text-xs" onClick={requestUsernameOtp}>
                Gửi lại OTP
              </Button>
            </div>
          )}
          {usernameOtpRequested ? (
            <Button type="submit" disabled={usernameSaving || usernameOtp.length !== 6}>
              {usernameSaving ? "Đang xác minh..." : "Xác minh OTP và đổi tên"}
            </Button>
          ) : (
            <Button type="button" onClick={requestUsernameOtp} disabled={newUsername === username}>
              Gửi OTP đến Gmail
            </Button>
          )}
        </form>

        <form onSubmit={changePassword} className="space-y-4 border-t border-border pt-5">
          <h3 className="text-sm font-semibold">Đổi mật khẩu</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="new-password">Mật khẩu mới</Label>
              <Input
                id="new-password"
                className="mt-2"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                minLength={6}
                maxLength={128}
                required
              />
            </div>
            <div>
              <Label htmlFor="confirm-password">Nhập lại mật khẩu mới</Label>
              <Input
                id="confirm-password"
                className="mt-2"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                minLength={6}
                maxLength={128}
                required
              />
            </div>
          </div>
          {passwordOtpRequested && (
            <div>
              <Label htmlFor="password-otp">Mã OTP</Label>
              <Input
                id="password-otp"
                className="mt-2"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={passwordOtp}
                onChange={(event) => setPasswordOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                minLength={6}
                maxLength={6}
                required
              />
              <p className="mt-1 text-[11px] text-muted-foreground">Mã có hiệu lực 10 phút, tối đa 5 lần nhập.</p>
              <Button type="button" variant="link" className="h-auto px-0 py-1 text-xs" onClick={requestPasswordOtp}>
                Gửi lại OTP
              </Button>
            </div>
          )}
          {passwordOtpRequested ? (
            <Button type="submit" disabled={passwordSaving || passwordOtp.length !== 6}>
              {passwordSaving ? "Đang xác minh..." : "Xác minh OTP và đổi mật khẩu"}
            </Button>
          ) : (
            <Button type="button" onClick={requestPasswordOtp}>Gửi OTP đến Gmail</Button>
          )}
        </form>
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default ProfilePage;
