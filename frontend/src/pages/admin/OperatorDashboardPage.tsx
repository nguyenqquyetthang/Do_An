import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Download, Edit3, FileCheck2, Gift, History, Phone, Search, Trophy } from "lucide-react";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatCard } from "@/components/shared/StatCard";
import { formatDateTime } from "@/lib/format";
import { useLottery } from "@/store/lottery";
import { api } from "@/lib/api";

type Winner = Awaited<ReturnType<typeof api.operatorWinners>>[number];

const statuses = [
  ["pending", "Chưa liên hệ"],
  ["contacted", "Đã liên hệ"],
  ["verified", "Đã xác minh"],
  ["processing", "Đang xử lý"],
  ["awarded", "Đã trao giải"],
  ["failed", "Trao giải thất bại"],
  ["disputed", "Có tranh chấp"],
] as const;

const statusLabelMap = Object.fromEntries(statuses) as Record<string, string>;

const OperatorDashboardPage = () => {
  const { currentUser } = useLottery();
  const isAdmin = currentUser?.role === "ADMIN";
  const [stats, setStats] = useState<Awaited<ReturnType<typeof api.operatorStats>> | null>(null);
  const [winners, setWinners] = useState<Winner[]>([]);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof api.operatorDrawHistory>>>([]);
  const [programs, setPrograms] = useState<Awaited<ReturnType<typeof api.operatorPrograms>>>([]);
  const [overview, setOverview] = useState<Awaited<ReturnType<typeof api.operatorProgramOverview>> | null>(null);
  const [audit, setAudit] = useState<Awaited<ReturnType<typeof api.operatorAudit>>>([]);
  const [selectedProgramId, setSelectedProgramId] = useState("");
  const [winnerSearch, setWinnerSearch] = useState("");
  const [winnerStatusFilter, setWinnerStatusFilter] = useState("all");

  // Dialog state for updating winner claim status
  const [editingWinner, setEditingWinner] = useState<Winner | null>(null);
  const [editStatus, setEditStatus] = useState("pending");
  const [editEvidenceUrl, setEditEvidenceUrl] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [savingWinner, setSavingWinner] = useState(false);

  const load = () => {
    void Promise.all([
      api.operatorStats(),
      api.operatorWinners(),
      api.operatorDrawHistory(),
      api.operatorPrograms(),
      api.operatorAudit(),
    ])
      .then(([nextStats, nextWinners, nextHistory, nextPrograms, nextAudit]) => {
        setStats(nextStats);
        setWinners(nextWinners);
        setHistory(nextHistory);
        setPrograms(nextPrograms);
        setAudit(nextAudit);
        if (!selectedProgramId && nextPrograms[0]) setSelectedProgramId(String(nextPrograms[0].program_id));
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể tải dữ liệu quay thưởng."));
  };

  useEffect(load, []);

  useEffect(() => {
    if (!selectedProgramId) return;
    void api.operatorProgramOverview(selectedProgramId)
      .then(setOverview)
      .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể tải điều kiện chương trình."));
  }, [selectedProgramId]);

  const filteredWinners = useMemo(() => {
    const q = winnerSearch.trim().toLowerCase();
    return winners.filter((winner) => {
      if (winnerStatusFilter !== "all" && winner.claim_status !== winnerStatusFilter) return false;
      if (!q) return true;
      return (
        winner.winner_name.toLowerCase().includes(q) ||
        winner.winner_email.toLowerCase().includes(q) ||
        winner.ticket_number.toLowerCase().includes(q) ||
        winner.order_code.toLowerCase().includes(q) ||
        winner.program_name.toLowerCase().includes(q) ||
        winner.program_code.toLowerCase().includes(q)
      );
    });
  }, [winners, winnerSearch, winnerStatusFilter]);

  const openEditDialog = (winner: Winner, nextStatus?: string) => {
    setEditingWinner(winner);
    setEditStatus(nextStatus ?? winner.claim_status);
    setEditEvidenceUrl(winner.evidence_url ?? "");
    setEditNotes(winner.notes ?? "");
  };

  const saveWinnerStatus = async () => {
    if (!editingWinner || savingWinner) return;
    setSavingWinner(true);
    try {
      await api.updateWinnerStatus(editingWinner.winner_id, {
        status: editStatus,
        evidenceUrl: editEvidenceUrl.trim(),
        notes: editNotes.trim(),
      });
      toast.success("Đã cập nhật trạng thái trao giải và ghi audit log.");
      setEditingWinner(null);
      load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể cập nhật trạng thái.");
    } finally {
      setSavingWinner(false);
    }
  };

  const exportRecord = async (programId: number) => {
    try {
      const record = await api.drawRecord(String(programId));
      const blob = new Blob([JSON.stringify(record, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `bien-ban-quay-${programId}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể xuất biên bản.");
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <Badge variant="soft">
          <ClipboardCheck className="h-3 w-3" /> {isAdmin ? "ADMIN · GIÁM SÁT TRAO GIẢI" : "DRAW_OPERATOR"}
        </Badge>
        <h1 className="mt-3 text-2xl font-extrabold sm:text-[32px]">
          {isAdmin ? "Quản lý người trúng & trao thưởng" : "Điều hành quay thưởng"}
        </h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          {isAdmin
            ? "Giám sát toàn bộ người trúng thưởng, cập nhật quy trình xác minh – trao giải và xuất biên bản quay thưởng."
            : "Chỉ xem chương trình được phân công, nhập kết quả trúng thưởng và theo dõi trao giải."}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard
          label={isAdmin ? "Tổng chương trình" : "Chương trình được phân công"}
          value={stats?.assigned ?? 0}
          icon={ClipboardCheck}
        />
        <StatCard label="Đã có kết quả" value={stats?.drawn ?? 0} icon={Trophy} />
        <StatCard label="Chưa có kết quả" value={stats?.waiting ?? 0} icon={History} />
        <StatCard label="Tổng lượt trúng" value={stats?.prizes ?? 0} icon={Gift} />
        <StatCard label="Đã trao giải" value={stats?.awarded ?? 0} icon={Trophy} />
        <StatCard label="Đang xử lý" value={(stats?.pending ?? 0) + (stats?.processing ?? 0)} icon={Phone} />
      </div>

      <section className="rounded-xl border border-border bg-card shadow-e1">
        <div className="border-b border-border p-5">
          <h2 className="font-semibold">
            {isAdmin ? "Kiểm tra điều kiện quay thưởng" : "Chương trình được phân công"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Kiểm tra thể lệ, thời gian, giải thưởng và điều kiện trước khi công bố kết quả.
          </p>
        </div>
        <div className="grid gap-4 p-5 lg:grid-cols-[280px_1fr]">
          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {programs.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có chương trình nào.</p>
            ) : (
              programs.map((program) => (
                <Button
                  key={program.program_id}
                  variant={selectedProgramId === String(program.program_id) ? "default" : "outline"}
                  className="w-full justify-start truncate"
                  onClick={() => setSelectedProgramId(String(program.program_id))}
                >
                  <ClipboardCheck className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {program.program_code} · {program.program_name}
                  </span>
                </Button>
              ))
            )}
          </div>
          {overview ? (
            <div className="space-y-4 rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{overview.program_name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {overview.program_code} · Trạng thái: {overview.status}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => window.location.assign(`/quan-tri/quay-so?program=${overview.program_id}`)}
                >
                  <Trophy className="h-3.5 w-3.5" />
                  {isAdmin ? "Mở bàn quay số" : "Nhập kết quả"}
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-md bg-secondary/50 p-3 text-sm">
                  <p className="text-xs text-muted-foreground">Vé hợp lệ</p>
                  <p className="mt-1 font-semibold">
                    {overview.eligible_ticket_count} / {overview.total_tickets}
                  </p>
                </div>
                <div className="rounded-md bg-secondary/50 p-3 text-sm">
                  <p className="text-xs text-muted-foreground">Đơn chờ thanh toán</p>
                  <p className="mt-1 font-semibold">{overview.pending_order_count}</p>
                </div>
                <div className="rounded-md bg-secondary/50 p-3 text-sm">
                  <p className="text-xs text-muted-foreground">Thời gian quay</p>
                  <p className="mt-1 font-semibold">{formatDateTime(overview.draw_time ?? undefined)}</p>
                </div>
                <div className="rounded-md bg-secondary/50 p-3 text-sm">
                  <p className="text-xs text-muted-foreground">Số giải</p>
                  <p className="mt-1 font-semibold">
                    {overview.prizes.reduce((sum, prize) => sum + prize.quantity, 0)}
                  </p>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {([
                  ["Đã kết thúc chương trình", overview.checks.ended],
                  ["Không còn đơn chờ thanh toán", overview.checks.noPendingOrders],
                  ["Có vé đã thanh toán để đối chiếu", overview.checks.hasEligibleTickets],
                  ["Đã cấu hình giải thưởng", overview.checks.hasPrizes],
                  ["Chưa nhập kết quả", overview.checks.notDrawn],
                ] as const).map(([label, passed]) => (
                  <div
                    key={label}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                      passed
                        ? "border-emerald-500/30 text-emerald-600"
                        : "border-amber-500/30 text-amber-600"
                    }`}
                  >
                    <FileCheck2 className="h-4 w-4 shrink-0" />
                    {label}:{" "}
                    {passed
                      ? "Đạt"
                      : label === "Có vé đã thanh toán để đối chiếu"
                        ? "Chưa có vé"
                        : "Chưa đạt"}
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {overview.description || "Chưa có mô tả chương trình."}
              </p>
              <p className="text-xs text-muted-foreground">
                Thể lệ: {overview.rules || "Chưa cập nhật thể lệ."}
              </p>
            </div>
          ) : (
            <p className="p-6 text-sm text-muted-foreground">Chọn chương trình để xem bảng kiểm.</p>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card shadow-e1">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5">
          <div>
            <h2 className="font-semibold">Người thắng và trao giải</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Cập nhật quy trình: Chưa liên hệ → Đã liên hệ → Đã xác minh → Đang xử lý → Đã trao giải.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-60">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={winnerSearch}
                onChange={(event) => setWinnerSearch(event.target.value)}
                placeholder="Tìm tên, email, vé, mã đơn..."
                className="h-9 pl-8 text-xs"
              />
            </div>
            <Select value={winnerStatusFilter} onValueChange={setWinnerStatusFilter}>
              <SelectTrigger className="h-9 w-44 text-xs">
                <SelectValue placeholder="Trạng thái" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tất cả trạng thái</SelectItem>
                {statuses.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="divide-y divide-border">
          {filteredWinners.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              Chưa có người thắng phù hợp bộ lọc.
            </p>
          ) : (
            filteredWinners.map((winner) => (
              <div
                key={winner.winner_id}
                className="grid gap-4 p-5 lg:grid-cols-[1.2fr_1fr_auto] lg:items-center"
              >
                <div>
                  <p className="font-semibold">
                    {winner.program_code} · {winner.prize_name}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {winner.winner_name} · {winner.winner_email}
                    {winner.winner_phone ? ` · ${winner.winner_phone}` : ""} · vé{" "}
                    <span className="font-mono font-semibold text-foreground">{winner.ticket_number}</span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Đơn {winner.order_code} · trúng lúc {formatDateTime(winner.won_at)}
                  </p>
                  {winner.notes ? (
                    <p className="mt-1 text-xs text-foreground/80">Ghi chú: {winner.notes}</p>
                  ) : null}
                  {winner.evidence_url ? (
                    <a
                      href={winner.evidence_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-block text-xs text-primary underline"
                    >
                      Xem chứng từ trao giải
                    </a>
                  ) : null}
                </div>
                <div className="text-xs text-muted-foreground">
                  <p>
                    Trạng thái:{" "}
                    <Badge variant={winner.claim_status === "awarded" ? "verified" : "outline"}>
                      {statusLabelMap[winner.claim_status] ?? winner.claim_status}
                    </Badge>
                  </p>
                  <p className="mt-1">Liên hệ: {formatDateTime(winner.contacted_at ?? undefined)}</p>
                  <p>Xác minh: {formatDateTime(winner.verified_at ?? undefined)}</p>
                  <p>Trao giải: {formatDateTime(winner.awarded_at ?? undefined)}</p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button size="sm" variant="subtle" onClick={() => openEditDialog(winner)}>
                    <Edit3 className="h-3.5 w-3.5" />
                    Cập nhật
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void exportRecord(winner.program_id)}>
                    <Download className="h-3.5 w-3.5" />
                    Biên bản
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card shadow-e1">
        <div className="border-b border-border p-5">
          <h2 className="font-semibold">Lịch sử kết quả</h2>
          <p className="mt-1 text-xs text-muted-foreground">Biên bản chỉ đọc, không thể sửa kết quả.</p>
        </div>
        <div className="divide-y divide-border">
          {history.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">Chưa có lần quay nào.</p>
          ) : (
            history.map((draw) => (
              <div key={draw.draw_id} className="flex flex-wrap items-center justify-between gap-3 p-5">
                <div>
                  <p className="font-semibold">
                    {draw.program_code} · {draw.program_name}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {draw.draw_code} · {formatDateTime(draw.completed_at)} · {draw.winner_count} người trúng ·{" "}
                    {draw.algorithm_version}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => void exportRecord(draw.program_id)}>
                  <Download className="h-3.5 w-3.5" />
                  Xuất biên bản
                </Button>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card shadow-e1">
        <div className="border-b border-border p-5">
          <h2 className="font-semibold">Lịch sử hoạt động</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Các thao tác quay, cập nhật trao giải và công bố được ghi nhận.
          </p>
        </div>
        <div className="divide-y divide-border">
          {audit.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">Chưa có hoạt động.</p>
          ) : (
            audit.slice(0, 30).map((entry) => (
              <div key={entry.audit_id} className="flex items-center gap-3 p-4 text-sm">
                <History className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="font-medium">
                    {entry.action} · {entry.entity_type} {entry.entity_id ?? ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(entry.created_at)} · {entry.actor_name ?? entry.actor_username ?? "Hệ thống"}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <Dialog open={Boolean(editingWinner)} onOpenChange={(open) => !open && setEditingWinner(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cập nhật trạng thái trao giải</DialogTitle>
            <DialogDescription>
              {editingWinner
                ? `${editingWinner.winner_name} · Vé ${editingWinner.ticket_number} (${editingWinner.program_code})`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="winner-claim-status" className="mb-1.5 block text-xs">
                Trạng thái trao giải
              </Label>
              <Select value={editStatus} onValueChange={setEditStatus}>
                <SelectTrigger id="winner-claim-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statuses.map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="winner-evidence-url" className="mb-1.5 block text-xs">
                URL ảnh/biên bản xác nhận (tuỳ chọn)
              </Label>
              <Input
                id="winner-evidence-url"
                value={editEvidenceUrl}
                onChange={(event) => setEditEvidenceUrl(event.target.value)}
                placeholder="https://..."
              />
            </div>
            <div>
              <Label htmlFor="winner-notes" className="mb-1.5 block text-xs">
                Ghi chú liên hệ / xác minh / trao thưởng
              </Label>
              <Input
                id="winner-notes"
                value={editNotes}
                onChange={(event) => setEditNotes(event.target.value)}
                placeholder="VD: Đã gọi điện xác nhận CCCD và hẹn nhận giải..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditingWinner(null)} disabled={savingWinner}>
              Huỷ
            </Button>
            <Button onClick={() => void saveWinnerStatus()} disabled={savingWinner}>
              {savingWinner ? "Đang lưu..." : "Lưu cập nhật"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default OperatorDashboardPage;
