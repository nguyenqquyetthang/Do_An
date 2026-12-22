import { Link } from "react-router-dom";
import {
  BadgeCheck,
  ShieldCheck,
  Ticket,
  Trophy,
  Users,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FeaturedSpotlight } from "@/components/home/FeaturedSpotlight";
import { StatCard } from "@/components/shared/StatCard";
import { formatNumber } from "@/lib/format";
import { useLottery } from "@/store/lottery";

const HomePage = () => {
  const { programs, orders, users, ledgers } = useLottery();

  const activePrograms = programs
    .filter((program) => program.status === "active")
    .sort((a, b) => new Date(a.endAt).getTime() - new Date(b.endAt).getTime());
  const featured =
    [...activePrograms].sort((a, b) => b.prizeValue - a.prizeValue)[0] ?? activePrograms[0] ?? programs[0];

  const soldTotal = Object.values(ledgers).reduce((sum, ledger) => sum + ledger.sold.size, 0);

  return (
    <div>
      {/* HERO */}
      <section className="surface-hero relative overflow-hidden border-b border-border">
        <div className="surface-grid-lines absolute inset-0 opacity-[0.35]" aria-hidden />
        <div
          className="pointer-events-none absolute -top-40 left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-primary/10 blur-3xl"
          aria-hidden
        />
        <div className="container relative grid items-start gap-12 py-14 lg:grid-cols-[1fr_1.05fr] lg:py-20">
          <div className="animate-rise">
            <Badge variant="soft" className="mb-6">
              <ShieldCheck className="h-3 w-3" />
              LuckyDraw · Chương trình quay số
            </Badge>
            <h1 className="text-[38px] font-extrabold leading-[1.16] tracking-[-0.03em] sm:text-[52px]">
              Cơ hội nhận thưởng,
              <br />
              <span className="text-gradient-gold">tham gia thật dễ dàng.</span>
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
              Khám phá các chương trình và chọn số dự thưởng phù hợp với bạn.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Button asChild size="xl">
                <Link to="/chuong-trinh">
                  <Ticket className="h-4 w-4" />
                  Chọn số dự thưởng
                </Link>
              </Button>
              <Button asChild size="xl" variant="outline">
                <Link to="/ket-qua">
                  <Trophy className="h-4 w-4" />
                  Xem kết quả
                </Link>
              </Button>
            </div>
            <dl className="mt-10 grid max-w-lg grid-cols-3 gap-4 border-t border-border pt-6">
              {[
                { label: "Chương trình", value: formatNumber(programs.length) },
                { label: "Đơn hàng", value: formatNumber(orders.length) },
                { label: "Người dùng", value: formatNumber(users.length) },
              ].map((item) => (
                <div key={item.label}>
                  <dt className="text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                    {item.label}
                  </dt>
                  <dd className="font-mono-nums mt-1 text-xl font-bold">{item.value}</dd>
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
        <div className="container grid gap-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Số dự thưởng phát hành"
            value={soldTotal}
            icon={Trophy}
            hint="Tổng số vé trên toàn hệ thống"
          />
          <StatCard
            label="Người dùng"
            value={users.length}
            icon={Users}
            hint="Bao gồm người mua vé và nhà tổ chức"
          />
          <StatCard
            label="Giá trị giải thưởng"
            value={programs.reduce((sum, program) => sum + program.prizeValue, 0) / 1_000_000}
            suffix="tr điểm"
            icon={BadgeCheck}
            decimals={1}
            hint="Tổng trên các chương trình hiện có"
          />
        </div>
      </section>

    </div>
  );
};

export default HomePage;
