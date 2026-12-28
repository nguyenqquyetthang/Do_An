import { Link } from "react-router-dom";
import { ArrowRight, Clock, Sparkles, Ticket, TrendingUp } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { CountdownRing } from "@/components/shared/CountdownRing";
import { PrizeArt } from "@/components/shared/PrizeArt";
import { useLottery } from "@/store/lottery";
import { formatNumber, formatPoints } from "@/lib/format";
import type { Program } from "@/data/types";

export function FeaturedSpotlight({ program }: { program?: Program }) {
  const { programStats } = useLottery();

  if (!program) {
    return (
      <div className="relative overflow-hidden rounded-2xl border border-border bg-white p-6 shadow-e3 sm:p-7">
        <div
          className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-blue-500/10 blur-3xl"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute -bottom-16 -left-16 h-56 w-56 rounded-full bg-violet-500/10 blur-3xl"
          aria-hidden
        />
        <div className="relative flex items-center justify-between gap-3">
          <Badge className="border border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-50">
            <Sparkles className="h-3 w-3 text-orange-500" />
            Sẵn sàng tham gia
          </Badge>
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
            SHA-256 Verified
          </span>
        </div>

        <div className="relative mt-5 rounded-xl border border-teal-100 bg-gradient-to-br from-teal-50/90 via-emerald-50/60 to-amber-50/70 p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-teal-700">
                Bảng chọn số trực quan
              </p>
              <h3 className="mt-1 text-lg font-bold text-foreground">Chưa có chương trình đang mở</h3>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-teal-600 shadow-e1 ring-1 ring-teal-100">
              <Ticket className="h-5 w-5" />
            </span>
          </div>

          <div className="mt-4 grid grid-cols-5 gap-2">
            {["01", "08", "16", "24", "39"].map((num, idx) => (
              <div
                key={num}
                className={
                  idx === 2
                    ? "flex h-10 items-center justify-center rounded-lg bg-gradient-gold font-mono-nums text-sm font-bold text-white shadow-e2"
                    : "flex h-10 items-center justify-center rounded-lg border border-teal-200/80 bg-white/90 font-mono-nums text-sm font-semibold text-slate-700"
                }
              >
                {num}
              </div>
            ))}
          </div>
          <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
            Các chương trình sẽ tự động hiển thị tại đây ngay khi kết nối dữ liệu và được Admin phê duyệt mở bán.
          </p>
        </div>

        <div className="relative mt-5 flex flex-col gap-3 sm:flex-row">
          <Button asChild className="flex-1">
            <Link to="/chuong-trinh">
              <Ticket className="h-4 w-4" />
              Xem danh sách chương trình
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/ket-qua">
              Xem kết quả
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const stats = programStats(program.id);
  const remaining = Math.max(0, program.totalNumbers - stats.sold);
  const startAt = new Date(program.startAt).getTime();
  const endAt = new Date(program.endAt).getTime();

  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-e3 sm:p-6">
      <div
        className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-primary/10 blur-3xl"
        aria-hidden
      />
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <Badge className="border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-50">
          <Sparkles className="h-3 w-3 text-amber-600" />
          Giải thưởng nổi bật
        </Badge>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 font-mono-nums text-[12px] font-medium text-muted-foreground">
          {program.code}
        </span>
      </div>

      <div className="relative mt-4 grid gap-5 sm:grid-cols-[1.1fr_0.9fr]">
        <PrizeArt program={program} size="md" className="h-full min-h-[176px]" />

        <div className="flex flex-col gap-4">
          <div>
            <h3 className="text-xl font-bold leading-tight tracking-[-0.015em]">{program.prizeName}</h3>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Giá trị giải thưởng{" "}
              <span className="font-mono-nums font-semibold text-gold">{formatPoints(program.prizeValue)}</span>
            </p>
          </div>

          <CountdownRing
            target={endAt}
            total={Math.max(1, endAt - startAt)}
            label="Còn lại"
            size={124}
            className="items-start"
          />

          <div className="grid grid-cols-2 gap-3 text-[12px]">
            <div className="rounded-md border border-border bg-background/60 px-3 py-2">
              <p className="text-muted-foreground">Giá mỗi số</p>
              <p className="font-mono-nums mt-0.5 text-sm font-semibold">
                {formatPoints(program.ticketPrice)}
              </p>
            </div>
            <div className="rounded-md border border-border bg-background/60 px-3 py-2">
              <p className="text-muted-foreground">Số còn trống</p>
              <p className="font-mono-nums mt-0.5 text-sm font-semibold">{formatNumber(remaining)}</p>
            </div>
          </div>
        </div>
      </div>

      <div className="relative mt-5">
        <div className="mb-2 flex items-center justify-between text-[12px] text-muted-foreground">
          <span className="font-mono-nums">
            Đã đặt {formatNumber(stats.sold)} / {formatNumber(program.totalNumbers)} số
          </span>
          <span className="flex items-center gap-1.5 font-mono-nums">
            <TrendingUp className="h-3.5 w-3.5" />
            {stats.progress}%
          </span>
        </div>
        <Progress value={stats.progress} />
      </div>

      <div className="relative mt-5 flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg" className="flex-1">
          <Link to={`/chuong-trinh/${program.id}/chon-so`}>
            <Ticket className="h-4 w-4" />
            Chọn số dự thưởng
          </Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link to={`/chuong-trinh/${program.id}`}>
            Xem chương trình
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      </div>

      <div className="relative mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Clock className="h-3.5 w-3.5" />
          Quay sau khi khoá bán
        </span>
      </div>
    </div>
  );
}
