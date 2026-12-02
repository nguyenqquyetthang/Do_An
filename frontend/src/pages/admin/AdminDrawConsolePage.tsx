import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  ClipboardCheck,
  Dice5,
  FileCheck2,
  Fingerprint,
  Lock,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HashChip } from "@/components/shared/HashChip";
import { SectionHeading } from "@/components/shared/SectionHeading";
import { buildRandomness, type DrawnNumber } from "@/lib/draw";
import { formatDateTime, formatNumber, formatTicketNumber } from "@/lib/format";
import { useLottery } from "@/store/lottery";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";

const randomSeed = () => {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `LD-${new Date().getFullYear()}-${hex.slice(0, 4).toUpperCase()}-${hex.slice(4, 12)}`;
};

type OperatorProgramResult = Awaited<ReturnType<typeof api.operatorProgramResults>>[number];
type OperatorNumberResolution = Awaited<ReturnType<typeof api.resolveOperatorNumber>>;

const OperatorResultEntry = () => {
  const [searchParams] = useSearchParams();
  const [programs, setPrograms] = useState<Awaited<ReturnType<typeof api.operatorPrograms>>>([]);
  const [programId, setProgramId] = useState(searchParams.get("program") ?? "");
  const [overview, setOverview] = useState<Awaited<ReturnType<typeof api.operatorProgramOverview>> | null>(null);
  const [savedResults, setSavedResults] = useState<OperatorProgramResult[]>([]);
  const [announcedNumbers, setAnnouncedNumbers] = useState<Record<string, string>>({});
  const [resolvedNumbers, setResolvedNumbers] = useState<Record<string, OperatorNumberResolution>>({});
  const [loading, setLoading] = useState(true);
  const [loadingProgram, setLoadingProgram] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api.operatorPrograms()
      .then((nextPrograms) => {
        setPrograms(nextPrograms);
        const requestedProgram = searchParams.get("program");
        setProgramId(
          requestedProgram && nextPrograms.some((program) => String(program.program_id) === requestedProgram)
            ? requestedProgram
            : String(nextPrograms[0]?.program_id ?? ""),
        );
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể tải chương trình được phân công."))
      .finally(() => setLoading(false));
  }, [searchParams]);

  useEffect(() => {
    if (!programId) {
      setOverview(null);
      setSavedResults([]);
      return;
    }
    let active = true;
    setLoadingProgram(true);
    setOverview(null);
    setSavedResults([]);
    setAnnouncedNumbers({});
    setResolvedNumbers({});
    void api.operatorProgramOverview(programId)
      .then(async (nextOverview) => {
        const nextResults = nextOverview.checks.notDrawn ? [] : await api.operatorProgramResults(programId);
        if (!active) return;
        setOverview(nextOverview);
        setSavedResults(nextResults);
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể tải thông tin chương trình."))
      .finally(() => {
        if (active) setLoadingProgram(false);
      });
    return () => {
      active = false;
    };
  }, [programId]);

  const slots = (overview?.prizes ?? []).flatMap((prize) =>
    Array.from({ length: prize.quantity }, (_, index) => ({
      key: `${prize.prizeId}-${index}`,
      prizeId: prize.prizeId,
      prizeName: prize.name,
      index: index + 1,
    })),
  );
  const checksPassed = Boolean(
    overview?.checks.ended
    && overview.checks.noPendingOrders
    && overview.checks.hasPrizes
    && overview.checks.notDrawn,
  );
  const allNumbersResolved = slots.length > 0 && slots.every((slot) => {
    const number = announcedNumbers[slot.key]?.trim();
    return Boolean(number && resolvedNumbers[slot.key]?.ticket_number === number);
  });

  const resolveNumber = async (slotKey: string) => {
    const rawNumber = announcedNumbers[slotKey]?.trim();
    if (!rawNumber) return;
    const number = rawNumber.padStart(String(overview?.total_tickets ?? 0).length, "0");
    if (number !== rawNumber) {
      setAnnouncedNumbers((current) => ({ ...current, [slotKey]: number }));
    }
    const duplicate = Object.entries(announcedNumbers).some(
      ([key, value]) => key !== slotKey
        && value.trim().padStart(String(overview?.total_tickets ?? 0).length, "0") === number,
    );
    if (duplicate) {
      toast.error("Mỗi số trúng chỉ được nhập cho một giải.");
      return;
    }
    try {
      const resolution = await api.resolveOperatorNumber(programId, number);
      setResolvedNumbers((current) => ({ ...current, [slotKey]: resolution }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể tra cứu số trúng thưởng.");
    }
  };

  const submitResults = async () => {
    if (!overview || !allNumbersResolved || !checksPassed) return;
    setSaving(true);
    try {
      const entries = slots.map((slot) => ({
        prizeId: slot.prizeId,
        announcedNumber: announcedNumbers[slot.key].trim(),
      }));
      const result = await api.submitOperatorResults(programId, entries);
      const [nextOverview, nextResults] = await Promise.all([
        api.operatorProgramOverview(programId),
        api.operatorProgramResults(programId),
      ]);
      setOverview(nextOverview);
      setSavedResults(nextResults);
      toast.success(`Đã lưu kết quả: ${result.winner_count} người trúng, ${result.no_winner_count} số không có vé hợp lệ.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể lưu kết quả trúng thưởng.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeading
        eyebrow="Điều hành kết quả"
        title="Nhập số trúng công bố trực tiếp"
        description="Nhập số được công bố trên sóng cho từng giải. Hệ thống sẽ dò vé đã thanh toán và hiện thông tin người trúng, hoặc báo không có người trúng."
      />

      <section className="rounded-xl border border-border bg-card p-5 shadow-e1">
        <Label htmlFor="operator-program" className="mb-2 block text-[13px] text-muted-foreground">Chương trình được phân công</Label>
        {loading ? <p className="text-sm text-muted-foreground">Đang tải chương trình...</p> : programs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Bạn chưa được phân công chương trình nào.</p>
        ) : (
          <Select value={programId} onValueChange={setProgramId}>
            <SelectTrigger id="operator-program" className="max-w-2xl border-input bg-secondary/40">
              <SelectValue placeholder="Chọn chương trình" />
            </SelectTrigger>
            <SelectContent>
              {programs.map((program) => (
                <SelectItem key={program.program_id} value={String(program.program_id)}>
                  {program.program_code} · {program.program_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </section>

      {loadingProgram ? <p className="p-8 text-center text-sm text-muted-foreground">Đang tải thông tin chương trình...</p> : overview ? (
        <>
          <section className="space-y-5 rounded-xl border border-border bg-card p-5 shadow-e1">
            <div>
              <h2 className="font-semibold">{overview.program_name}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{overview.program_code} · Trạng thái: {overview.status}</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-md bg-secondary/50 p-3 text-sm"><p className="text-xs text-muted-foreground">Vé đã thanh toán hợp lệ</p><p className="mt-1 font-semibold">{overview.eligible_ticket_count}</p></div>
              <div className="rounded-md bg-secondary/50 p-3 text-sm"><p className="text-xs text-muted-foreground">Đơn chờ thanh toán</p><p className="mt-1 font-semibold">{overview.pending_order_count}</p></div>
              <div className="rounded-md bg-secondary/50 p-3 text-sm"><p className="text-xs text-muted-foreground">Số kết quả cần nhập</p><p className="mt-1 font-semibold">{slots.length}</p></div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {([
                ["Chương trình đã kết thúc", overview.checks.ended],
                ["Không còn đơn chờ thanh toán", overview.checks.noPendingOrders],
                ["Có vé đã thanh toán hợp lệ", overview.checks.hasEligibleTickets],
                ["Đã cấu hình giải thưởng", overview.checks.hasPrizes],
                ["Chưa nhập kết quả", overview.checks.notDrawn],
              ] as const).map(([label, passed]) => (
                <div key={label} className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${passed ? "border-emerald-500/30 text-emerald-600" : "border-amber-500/30 text-amber-600"}`}>
                  <FileCheck2 className="h-4 w-4" />{label}: {passed ? "Đạt" : label === "Có vé đã thanh toán hợp lệ" ? "Không có vé — vẫn có thể lưu kết quả không người trúng" : "Chưa đạt"}
                </div>
              ))}
            </div>
            {overview.checks.notDrawn && slots.length > 0 ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-sm font-medium"><Users className="h-4 w-4" />Nhập số được công bố trên sóng theo từng giải</div>
                {slots.map((slot) => (
                  <div key={slot.key} className="grid gap-2 sm:grid-cols-[minmax(180px,0.8fr)_minmax(240px,1.2fr)] sm:items-center">
                    <Label htmlFor={`winner-${slot.key}`}>{slot.prizeName}{slots.filter((item) => item.prizeId === slot.prizeId).length > 1 ? ` · Lượt ${slot.index}` : ""}</Label>
                    <div className="space-y-2">
                      <Input
                        id={`winner-${slot.key}`}
                        value={announcedNumbers[slot.key] ?? ""}
                        inputMode="numeric"
                        placeholder="Nhập số được công bố"
                        onChange={(event) => {
                          const value = event.target.value;
                          setAnnouncedNumbers((current) => ({ ...current, [slot.key]: value }));
                          setResolvedNumbers((current) => {
                            const next = { ...current };
                            delete next[slot.key];
                            return next;
                          });
                        }}
                        onBlur={() => void resolveNumber(slot.key)}
                      />
                      {resolvedNumbers[slot.key] && resolvedNumbers[slot.key].ticket_number === announcedNumbers[slot.key]?.trim() ? (
                        resolvedNumbers[slot.key].matched ? (
                          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs">
                            <p className="font-semibold text-emerald-600">Đã tìm thấy người trúng: {resolvedNumbers[slot.key].winner_name}</p>
                            <p className="mt-1 text-muted-foreground">Email: {resolvedNumbers[slot.key].winner_email || "Chưa có"} · Điện thoại: {resolvedNumbers[slot.key].winner_phone || "Chưa có"} · Đơn: {resolvedNumbers[slot.key].order_code}</p>
                          </div>
                        ) : (
                          <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-600">Không có vé đã thanh toán mang số này — kết quả sẽ được lưu là không có người trúng.</p>
                        )
                      ) : null}
                    </div>
                  </div>
                ))}
                <Button onClick={() => void submitResults()} disabled={!checksPassed || !allNumbersResolved || saving}>
                  <ClipboardCheck className="h-4 w-4" />{saving ? "Đang lưu..." : "Xác nhận và lưu kết quả"}
                </Button>
              </div>
            ) : null}
          </section>

          {!overview.checks.notDrawn ? (
            <section className="rounded-xl border border-border bg-card shadow-e1">
              <div className="border-b border-border p-5">
                <h2 className="font-semibold">Kết quả đã lưu</h2>
                <p className="mt-1 text-xs text-muted-foreground">Kết quả đã được khóa, không thể nhập lại.</p>
              </div>
              <div className="divide-y divide-border">
                {savedResults.length === 0 ? <p className="p-6 text-sm text-muted-foreground">Chưa có kết quả được lưu.</p> : savedResults.map((result) => (
                  <div key={result.result_id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div>
                      <p className="font-medium">{result.prize_name ?? "Giải thưởng"} · số trúng {result.announced_number}</p>
                      {result.is_winner ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {result.winner_name} · Email: {result.winner_email || "Chưa có"} · Điện thoại: {result.winner_phone || "Chưa có"} · Đơn: {result.order_code || "—"}
                        </p>
                      ) : <p className="mt-1 text-xs text-amber-600">Không có người sở hữu vé đã thanh toán mang số này.</p>}
                    </div>
                    {result.is_winner ? <Badge variant="soft">{result.claim_status}</Badge> : <Badge variant="warning">Không có người trúng</Badge>}
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
};

const AutomatedDrawConsolePage = () => {
  const [searchParams] = useSearchParams();
  const { programs, ledgers, previewDraw, publishResults, getProgram } = useLottery();

  const drawablePrograms = programs.filter(
    (program) =>
      program.status === "ended" ||
      program.status === "closed" ||
      program.status === "published",
  );

  const initial = searchParams.get("program") ?? drawablePrograms[0]?.id ?? "";
  const [programId, setProgramId] = useState(initial);
  const [seed, setSeed] = useState("");
  const [preview, setPreview] = useState<DrawnNumber[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (!programId && drawablePrograms.length > 0) {
      const requested = searchParams.get("program");
      setProgramId(
        requested && drawablePrograms.some((item) => item.id === requested)
          ? requested
          : drawablePrograms[0].id,
      );
    }
  }, [drawablePrograms, programId, searchParams]);

  const program = getProgram(programId);

  useEffect(() => {
    setSeed(program?.publicSeed ?? "");
    setPreview([]);
  }, [programId, program?.publicSeed]);

  const eligible = ledgers[programId]?.sold.size ?? 0;
  const randomness = useMemo(
    () => (program && seed.trim() ? buildRandomness(program.commitHash, seed.trim()) : ""),
    [program, seed],
  );

  const generate = () => {
    if (!program) return;
    if (seed.trim().length < 8) {
      toast.error("Public seed cần tối thiểu 8 ký tự để đảm bảo entropy.");
      return;
    }
    setPreview(previewDraw(program.id, seed.trim()));
    toast.success("Đã tạo kết quả tạm thời. Chưa có gì được công bố.");
  };

  const confirmPublish = async () => {
    if (!program || publishing) return;
    setPublishing(true);
    try {
      const result = await publishResults(program.id, seed.trim());
      if (!result.ok) {
        toast.error("error" in result ? result.error : "Không thể công bố kết quả quay thưởng.");
        return;
      }
      setConfirmOpen(false);
      const publishedProgram = "program" in result ? result.program : undefined;
      const count = publishedProgram?.drawResults?.length ?? publishedProgram?.winners?.length ?? preview.length;
      toast.success(`Đã công bố ${count} kết quả trúng thưởng cho ${program.code}.`);
      setPreview([]);
    } finally {
      setPublishing(false);
    }
  };

  if (!drawablePrograms.length) {
    return (
      <div className="rounded-xl border border-dashed border-input/60 px-6 py-16 text-center">
        <Wand2 className="mx-auto h-8 w-8 text-muted-foreground" />
        <p className="mt-4 text-[15px] font-semibold">Chưa có chương trình nào sẵn sàng quay</p>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Khoá bán hoặc đợi chương trình hết thời gian mở bán để đưa vào bàn quay số.
        </p>
      </div>
    );
  }

  const published = program?.status === "published";
  const winners = program?.winners ?? [];

  return (
    <div className="space-y-6">
      <SectionHeading
        eyebrow="Quay số & công bố"
        title="Bàn quay số"
        description="Tạo kết quả tất định từ commitment và public seed, xem trước rồi mới công bố."
      />

      <div className="rounded-xl border border-border bg-card p-5 shadow-e1">
        <div className="grid gap-4 lg:grid-cols-[1fr_auto]">
          <div>
            <Label className="mb-2 block text-[13px] text-muted-foreground">Chương trình</Label>
            <Select value={programId} onValueChange={setProgramId}>
              <SelectTrigger className="border-input bg-secondary/40">
                <SelectValue placeholder="Chọn chương trình đã khoá bán" />
              </SelectTrigger>
              <SelectContent>
                {drawablePrograms.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.code} · {item.prizeName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="rounded-md border border-border bg-secondary/40 px-4 py-2.5">
              <p className="text-[11px] uppercase tracking-[0.1em] text-muted-foreground">Số vé hợp lệ</p>
              <p className="font-mono-nums mt-0.5 text-lg font-bold">{formatNumber(eligible)}</p>
            </div>
            <div className="rounded-md border border-border bg-secondary/40 px-4 py-2.5">
              <p className="text-[11px] uppercase tracking-[0.1em] text-muted-foreground">Trạng thái</p>
              <p className="mt-1">
                <Badge variant={published ? "verified" : "warning"}>
                  {published ? "Đã công bố" : "Sẵn sàng quay"}
                </Badge>
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_1.1fr]">
        <div className="rounded-xl border border-gold/25 bg-gradient-panel p-6 shadow-e2">
          <div className="flex items-center gap-2">
            <Fingerprint className="h-4 w-4 text-gold" />
            <h2 className="text-[15px] font-semibold">Thông tin minh bạch</h2>
          </div>

          <div className="mt-4 space-y-3">
            <HashChip label="Commitment (đã công bố khi tạo chương trình)" value={program?.commitHash ?? ""} />
            {randomness ? (
              <HashChip label="Randomness = SHA-256(commitment ‖ seed)" value={randomness} tone="verified" />
            ) : null}
          </div>

          <div className="mt-5">
            <Label htmlFor="seed" className="mb-2 block text-[13px] text-muted-foreground">
              Public seed
            </Label>
            <div className="flex gap-2">
              <Input
                id="seed"
                value={seed}
                onChange={(event) => setSeed(event.target.value)}
                placeholder="Nhập hoặc tạo public seed"
                className="font-mono-nums"
                disabled={published}
              />
              <Button
                variant="outline"
                onClick={() => setSeed(randomSeed())}
                disabled={published}
                aria-label="Tạo seed ngẫu nhiên"
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
              Public seed được công bố công khai. Kết quả là hàm tất định của commitment và seed nên người
              dùng có thể tự tính lại.
            </p>
          </div>

          <div className="mt-5 flex flex-col gap-3 sm:flex-row">
            <Button className="flex-1" onClick={generate} disabled={published || !seed.trim()}>
              <Wand2 className="h-4 w-4" />
              Tạo kết quả
            </Button>
            <Button
              variant="verified"
              className="flex-1"
              onClick={() => setConfirmOpen(true)}
              disabled={published || !seed.trim() || preview.length === 0}
            >
              <Radio className="h-4 w-4" />
              Công bố
            </Button>
          </div>

          {published ? (
            <p className="mt-4 flex items-start gap-2 rounded-md border border-verified/30 bg-verified/10 px-4 py-3 text-[12px] leading-relaxed text-muted-foreground">
              <Lock className="mt-0.5 h-3.5 w-3.5 text-verified-text" />
              Kết quả đã công bố là bất biến. Hệ thống chặn mọi thay đổi kết quả và ghi lại thao tác công bố
              trong audit log.
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-border bg-card p-6 shadow-e1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[15px] font-semibold">
              {published ? "Kết quả đã công bố" : "Kết quả xem trước"}
            </h2>
            {preview.length > 0 && !published ? (
              <Badge variant="warning">Chưa công bố — chỉ hiển thị cục bộ</Badge>
            ) : null}
            {published ? (
              <Badge variant="verified">
                <ShieldCheck className="h-3 w-3" />
                {formatDateTime(program?.publishedAt)}
              </Badge>
            ) : null}
          </div>

          <div className="mt-5 space-y-3">
            {(published ? winners : preview).map((item, index) => (
              <div
                key={`${item.termId}-${item.number}-${index}`}
                className={cn(
                  "flex items-center justify-between gap-4 rounded-lg border px-4 py-3",
                  published ? "border-verified/35 bg-verified/10" : "border-gold/30 bg-primary/10",
                )}
              >
                <div>
                  <p className="text-[13px] font-medium">{item.termLabel}</p>
                  {"ownerName" in item ? (
                    <p className="mt-0.5 text-[12px] text-muted-foreground">{String(item.ownerName)}</p>
                  ) : (
                    <p className="mt-0.5 text-[12px] text-muted-foreground">Dải số {program?.totalNumbers} vé</p>
                  )}
                </div>
                <span
                  className={cn(
                    "font-mono-nums text-2xl font-extrabold tracking-[-0.02em]",
                    published ? "animate-reveal text-gradient-gold" : "text-gold",
                  )}
                >
                  {formatTicketNumber(item.number, program?.numberLength ?? 4)}
                </span>
              </div>
            ))}

            {(published ? winners.length : preview.length) === 0 ? (
              <div className="rounded-lg border border-dashed border-input/60 px-4 py-12 text-center">
                <Dice5 className="mx-auto h-7 w-7 text-muted-foreground" />
                <p className="mt-3 text-[13px] text-muted-foreground">
                  Nhập public seed và bấm “Tạo kết quả” để xem trước danh sách trúng thưởng.
                </p>
              </div>
            ) : null}
          </div>

          {preview.length > 0 && !published ? (
            <p className="mt-5 flex items-start gap-2 text-[12px] leading-relaxed text-muted-foreground">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 text-gold" />
              Kết quả xem trước chưa được lưu. Chỉ khi bấm “Công bố”, kết quả mới được ghi vào hệ thống và
              xuất hiện trên trang kết quả công khai.
            </p>
          ) : null}
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-verified-text" />
              Công bố kết quả {program?.code}?
            </DialogTitle>
            <DialogDescription>
              Sau khi công bố, kết quả không thể chỉnh sửa. Public seed sẽ được niêm yết cùng commitment để
              bất kỳ ai cũng có thể tái kiểm chứng.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-md border border-border bg-secondary/30 px-4 py-3">
            <p className="text-[11px] uppercase tracking-[0.1em] text-muted-foreground">Public seed</p>
            <p className="font-mono-nums mt-1 text-[13px]">{seed}</p>
            <p className="mt-3 text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
              Số vé hợp lệ
            </p>
            <p className="font-mono-nums mt-1 text-[13px]">{formatNumber(eligible)}</p>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={publishing}>
              Huỷ
            </Button>
            <Button variant="verified" onClick={() => void confirmPublish()} disabled={publishing}>
              {publishing ? "Đang công bố..." : "Xác nhận công bố"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

const AdminDrawConsolePage = () => {
  const { currentUser } = useLottery();
  return currentUser?.role === "DRAW_OPERATOR"
    ? <OperatorResultEntry />
    : <AutomatedDrawConsolePage />;
};

export default AdminDrawConsolePage;
