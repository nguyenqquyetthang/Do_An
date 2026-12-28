import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  CreditCard,
  Fingerprint,
  Lock,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trophy,
  Users,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FeaturedSpotlight } from "@/components/home/FeaturedSpotlight";
import { ProgramCard } from "@/components/shared/ProgramCard";
import { SectionHeading } from "@/components/shared/SectionHeading";
import { StatCard } from "@/components/shared/StatCard";
import { formatNumber } from "@/lib/format";
import { useLottery } from "@/store/lottery";

const steps = [
  {
    step: "01",
    title: "Chọn chương trình & số yêu thích",
    description: "Duyệt các giải thưởng đang mở, xem tỷ lệ tham gia thực tế và chọn những con số bạn ưng ý.",
    icon: Ticket,
    tone: "bg-teal-600 text-white shadow-sm",
  },
  {
    step: "02",
    title: "Thanh toán nhanh & an toàn",
    description: "Xác nhận đơn hàng bằng số dư tài khoản hoặc chuyển khoản QR, giữ số tức thì không trùng lặp.",
    icon: CreditCard,
    tone: "bg-orange-500 text-white shadow-sm",
  },
  {
    step: "03",
    title: "Công bố kết quả minh bạch",
    description: "Kết quả được niêm phong và đối chiếu công khai bằng hàm băm SHA-256.",
    icon: ShieldCheck,
    tone: "bg-emerald-600 text-white shadow-sm",
  },
];

const HomePage = () => {
  const { programs, orders, users, ledgers } = useLottery();

  const activePrograms = programs
    .filter((program) => program.status === "active")
    .sort((a, b) => new Date(a.endAt).getTime() - new Date(b.endAt).getTime());
  const featured =
    [...activePrograms].sort((a, b) => b.prizeValue - a.prizeValue)[0] ?? activePrograms[0] ?? programs[0];
  const showcasePrograms = (activePrograms.length > 0 ? activePrograms : programs).slice(0, 6);

  const soldTotal = Object.values(ledgers).reduce((sum, ledger) => sum + ledger.sold.size, 0);

  return (
    <div>
      {/* HERO */}
      <section className="relative overflow-hidden border-b border-border bg-[#FFFDF9]">
        <img
          src="/images/hero-bg.svg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-95"
        />
        <div className="container relative grid items-center gap-12 py-14 lg:grid-cols-[1.05fr_1fr] lg:py-20">
          <div className="animate-rise">
            <Badge variant="soft" className="mb-5 border-teal-200 bg-teal-50/90 px-3 py-1.5 text-[11px] text-teal-800">
              <Sparkles className="h-3.5 w-3.5 text-teal-600" />
              LuckyDraw
            </Badge>
            <h1 className="text-[38px] font-extrabold leading-[1.13] tracking-[-0.03em] text-foreground sm:text-[54px]">
              Cơ hội nhận thưởng,
              <br />
              <span className="bg-gradient-to-r from-teal-600 via-emerald-600 to-orange-500 bg-clip-text text-transparent">
                tham gia thật dễ dàng.
              </span>
            </h1>
            <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-muted-foreground">
              Khám phá các chương trình quà tặng hấp dẫn, chọn con số dự thưởng của riêng bạn và theo dõi kết quả công khai theo thời gian thực.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Button asChild size="xl">
                <Link to="/chuong-trinh">
                  <Ticket className="h-4 w-4" />
                  Chọn số dự thưởng
                </Link>
              </Button>
              <Button asChild size="xl" variant="outline" className="bg-white/90">
                <Link to="/ket-qua">
                  <Trophy className="h-4 w-4 text-amber-500" />
                  Xem kết quả
                </Link>
              </Button>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] font-medium text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Xác thực SHA-256
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Giữ số tức thì
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Công khai người trúng
              </span>
            </div>

            <dl className="mt-9 grid max-w-lg grid-cols-3 gap-3">
              {[
                { label: "Chương trình", value: formatNumber(programs.length) },
                { label: "Đơn hàng", value: formatNumber(orders.length) },
                { label: "Người dùng", value: formatNumber(users.length) },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-border bg-white/85 px-4 py-3 shadow-e1 backdrop-blur-sm"
                >
                  <dt className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                    {item.label}
                  </dt>
                  <dd className="font-mono-nums mt-1 text-xl font-bold text-foreground">{item.value}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="animate-rise">
            <FeaturedSpotlight program={featured} />
          </div>
        </div>
      </section>

      {/* KPI */}
      <section className="border-b border-border bg-background">
        <div className="container grid gap-4 py-10 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard
            label="Số dự thưởng phát hành"
            value={soldTotal}
            icon={Trophy}
            hint="Tổng số vé đã được chọn trên toàn hệ thống"
          />
          <StatCard
            label="Người dùng tham gia"
            value={users.length}
            icon={Users}
            hint="Bao gồm người mua vé và nhà tổ chức"
          />
          <StatCard
            label="Tổng giá trị giải thưởng"
            value={programs.reduce((sum, program) => sum + program.prizeValue, 0) / 1_000_000}
            suffix="tr điểm"
            icon={BadgeCheck}
            decimals={1}
            hint="Tổng giá trị trên các chương trình hiện có"
          />
        </div>
      </section>

      {/* CHƯƠNG TRÌNH ĐANG MỞ */}
      {showcasePrograms.length > 0 ? (
        <section className="border-b border-border bg-white py-14 lg:py-16">
          <div className="container">
            <SectionHeading
              eyebrow="Đang diễn ra"
              title="Chương trình nổi bật"
              description="Chọn chương trình phù hợp và đặt giữ những con số may mắn trước khi khóa sổ."
              action={
                <Button asChild variant="outline">
                  <Link to="/chuong-trinh">
                    Xem tất cả chương trình
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              }
            />
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {showcasePrograms.map((program) => (
                <ProgramCard key={program.id} program={program} />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/* CƠ CHẾ MINH BẠCH SHA-256 */}
      <section className="border-b border-border bg-gradient-to-br from-[#FFFDF9] via-teal-50/40 to-orange-50/35 py-14 lg:py-16">
        <div className="container grid items-center gap-10 lg:grid-cols-2">
          <div>
            <Badge className="border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-50">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Cam kết công bằng
            </Badge>
            <h2 className="mt-4 text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">
              Công bố kết quả với cơ chế
              <span className="text-primary"> Commitment-First SHA-256</span>
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              Trước khi mở bán, hệ thống tạo mã băm niêm phong công khai. Sau khi kết thúc thời gian nhận số, kết quả được công bố kèm chuỗi đối chiếu để bất kỳ ai cũng có thể tự kiểm chứng.
            </p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-white p-4 shadow-e1">
                <Lock className="h-5 w-5 text-blue-600" />
                <h3 className="mt-2.5 text-sm font-bold">Không thể chỉnh sửa</h3>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  Mã cam kết được khóa từ lúc tạo chương trình.
                </p>
              </div>
              <div className="rounded-xl border border-border bg-white p-4 shadow-e1">
                <Fingerprint className="h-5 w-5 text-emerald-600" />
                <h3 className="mt-2.5 text-sm font-bold">Tự kiểm chứng 100%</h3>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  Đối chiếu trực tiếp kết quả bằng mã SHA-256 công khai.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-white p-6 shadow-e3">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-bold text-foreground">Hồ sơ xác thực kết quả</p>
                  <p className="text-[12px] text-muted-foreground">Quy trình niêm phong 4 bước</p>
                </div>
              </div>
              <Badge variant="verified">Đã xác minh</Badge>
            </div>
            <div className="mt-5 space-y-3">
              {[
                { label: "1. Tạo mã niêm phong (Commitment Hash)", status: "Hoàn tất trước mở bán", color: "bg-blue-500" },
                { label: "2. Khóa bảng số & chốt danh sách vé", status: "Tự động đúng giờ", color: "bg-indigo-500" },
                { label: "3. Công bố Seed & đối chiếu kết quả", status: "Minh bạch thời gian thực", color: "bg-violet-500" },
                { label: "4. Đối chiếu SHA-256 & trao giải", status: "Ai cũng kiểm tra được", color: "bg-emerald-500" },
              ].map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/60 px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${row.color}`} />
                    <span className="text-[13px] font-semibold text-foreground">{row.label}</span>
                  </div>
                  <span className="hidden text-[12px] font-medium text-muted-foreground sm:inline">
                    {row.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* QUY TRÌNH 3 BƯỚC */}
      <section className="bg-white py-14 lg:py-16">
        <div className="container">
          <SectionHeading
            eyebrow="Cách hoạt động"
            title="Tham gia chỉ với 3 bước đơn giản"
            description="Quy trình rõ ràng, bảo vệ quyền lợi người tham gia và công khai kết quả đối chiếu."
          />
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {steps.map((item) => (
              <div
                key={item.step}
                className="relative rounded-2xl border border-border bg-gradient-to-b from-white to-slate-50/70 p-6 shadow-e1 transition-all duration-200 hover:-translate-y-1 hover:shadow-e2"
              >
                <div className="flex items-center justify-between">
                  <span className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${item.tone}`}>
                    <item.icon className="h-5 w-5" />
                  </span>
                  <span className="font-mono-nums text-3xl font-extrabold text-slate-200">{item.step}</span>
                </div>
                <h3 className="mt-5 text-base font-bold text-foreground">{item.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{item.description}</p>
              </div>
            ))}
          </div>

          {/* CTA BANNER */}
          <div className="mt-14 overflow-hidden rounded-3xl bg-gradient-to-r from-teal-600 via-emerald-600 to-teal-700 p-8 text-white shadow-e3 sm:p-10">
            <div className="flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
              <div className="max-w-xl">
                <h3 className="text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">
                  Sẵn sàng chọn con số may mắn của bạn?
                </h3>
                <p className="mt-2 text-sm text-teal-50 sm:text-base">
                  Xem ngay các chương trình đang mở hoặc kiểm tra danh sách người trúng thưởng mới nhất.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Button asChild size="lg" className="bg-white text-teal-800 shadow-none hover:bg-teal-50">
                  <Link to="/chuong-trinh">
                    Khám phá ngay
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className="border-white/30 bg-white/10 text-white hover:bg-white/20 hover:border-white/50"
                >
                  <Link to="/nguoi-thang">Người trúng thưởng</Link>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default HomePage;
