import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Edit3, ExternalLink, Lock, PlayCircle, PlusCircle, Send, Wand2, XCircle } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ProgramStatusBadge } from "@/components/shared/StatusBadge";
import { SectionHeading } from "@/components/shared/SectionHeading";
import { formatDateTime, formatNumber, formatPoints } from "@/lib/format";
import { useLottery } from "@/store/lottery";
import type { ProgramStatus } from "@/data/types";
import { api } from "@/lib/api";

const AdminProgramsPage = () => {
  const { programs, programStats, setProgramStatus, submitProgram, currentUser } = useLottery();
  const [filter, setFilter] = useState<"all" | ProgramStatus>("all");
  const [operators, setOperators] = useState<Awaited<ReturnType<typeof api.adminDrawOperators>>>([]);
  const [assignedOperators, setAssignedOperators] = useState<Record<string, string>>({});

  useEffect(() => {
    if (currentUser?.role !== "ADMIN") return;
    void api.adminDrawOperators().then(setOperators).catch((error) => toast.error(error instanceof Error ? error.message : "Không thể tải danh sách ban tổ chức."));
  }, [currentUser?.role]);

  useEffect(() => {
    setAssignedOperators((previous) => {
      const next = { ...previous };
      programs.forEach((program) => {
        if (program.drawOperatorId) next[program.id] = program.drawOperatorId;
      });
      return next;
    });
  }, [programs]);

  const visible = programs.filter((program) => filter === "all" || program.status === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading
          eyebrow="Quản lý chương trình"
          title={currentUser?.role === "ADMIN" ? "Duyệt chương trình" : "Chương trình của tôi"}
          description={currentUser?.role === "ADMIN"
            ? "Xem xét hồ sơ, duyệt chuyển sang sắp diễn ra hoặc từ chối kèm lý do."
            : "Tạo bản nháp, gửi duyệt, theo dõi trạng thái và doanh số chương trình."}
        />
        <Button asChild>
          <Link to="/quan-tri/chuong-trinh/tao-moi">
            <PlusCircle className="h-4 w-4" />
            Tạo chương trình
          </Link>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-e1">
        <Select value={filter} onValueChange={(value) => setFilter(value as "all" | ProgramStatus)}>
          <SelectTrigger className="w-full border-input bg-card sm:w-64">
            <SelectValue placeholder="Trạng thái" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tất cả trạng thái</SelectItem>
            <SelectItem value="draft">Bản nháp</SelectItem>
            <SelectItem value="pending_review">Chờ duyệt</SelectItem>
            <SelectItem value="rejected">Bị từ chối</SelectItem>
            <SelectItem value="upcoming">Sắp mở</SelectItem>
            <SelectItem value="active">Đang diễn ra</SelectItem>
            <SelectItem value="ended">Đã kết thúc</SelectItem>
            <SelectItem value="closed">Đã khoá bán</SelectItem>
            <SelectItem value="published">Đã công bố</SelectItem>
            <SelectItem value="suspended">Tạm dừng</SelectItem>
          </SelectContent>
        </Select>
        <Badge variant="outline">{visible.length} chương trình</Badge>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-e1">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Mã</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Tên chương trình</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Thời gian</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Vé đã bán</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Giá / số</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Trạng thái</TableHead>
              {currentUser?.role === "ADMIN" && <TableHead className="text-[12px] uppercase tracking-[0.08em]">Ban tổ chức quay</TableHead>}
              {currentUser?.role === "ADMIN" && <TableHead className="text-[12px] uppercase tracking-[0.08em]">Phê duyệt</TableHead>}
              <TableHead className="text-right text-[12px] uppercase tracking-[0.08em]">Thao tác</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((program) => {
              const stats = programStats(program.id);
              return (
                <TableRow key={program.id}>
                  <TableCell className="font-mono-nums text-[13px]">{program.code}</TableCell>
                  <TableCell>
                    <span className="text-[13px] font-medium">{program.prizeName}</span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">{program.name}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                    {formatDateTime(program.startAt)}
                    <span className="mt-1 block">{formatDateTime(program.endAt)}</span>
                  </TableCell>
                  <TableCell className="font-mono-nums text-[13px]">
                    {formatNumber(stats.sold)} / {formatNumber(program.totalNumbers)}
                  </TableCell>
                  <TableCell className="font-mono-nums text-[13px]">
                    {formatPoints(program.ticketPrice)}
                  </TableCell>
                  <TableCell>
                    <ProgramStatusBadge status={program.status} />
                    {program.status === "rejected" && (
                      <span className="mt-1 block max-w-48 text-[11px] text-destructive">
                        {program.rejectionReason || "Chưa có lý do được ghi nhận."}
                      </span>
                    )}
                  </TableCell>
                  {currentUser?.role === "ADMIN" && <TableCell>
                    <Select
                      value={assignedOperators[program.id] ?? undefined}
                      onValueChange={(value) => void api.assignDrawOperator(program.id, Number(value))
                        .then(() => {
                          setAssignedOperators((previous) => ({ ...previous, [program.id]: value }));
                          toast.success("Đã phân công ban tổ chức quay thưởng.");
                        })
                        .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể phân công."))}
                    >
                      <SelectTrigger className="w-48"><SelectValue placeholder="Chọn tài khoản" /></SelectTrigger>
                      <SelectContent>
                        {operators.map((operator) => <SelectItem key={operator.user_id} value={String(operator.user_id)}>{operator.full_name} · {operator.username}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </TableCell>}
                  {currentUser?.role === "ADMIN" && <TableCell>
                    {program.status === "pending_review" ? (
                      <div className="flex min-w-40 flex-col gap-2">
                        <Button
                          size="sm"
                          disabled={!assignedOperators[program.id]}
                          title={!assignedOperators[program.id] ? "Hãy chọn ban tổ chức quay thưởng trước" : undefined}
                          onClick={() => {
                            void setProgramStatus(program.id, "upcoming")
                              .then(() => toast.success(`${program.code} đã được duyệt và chuyển sang sắp mở.`))
                              .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể duyệt."));
                          }}
                        >
                          <PlayCircle className="h-3.5 w-3.5" />
                          Duyệt chương trình này
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            const reason = window.prompt(`Nhập lý do từ chối chương trình ${program.code}:`);
                            if (!reason?.trim()) return;
                            void setProgramStatus(program.id, "rejected", reason.trim())
                              .then(() => toast.success(`${program.code} đã bị từ chối.`))
                              .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể từ chối."));
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Từ chối chương trình này
                        </Button>
                      </div>
                    ) : (
                      <span className="text-[12px] text-muted-foreground">Không cần duyệt</span>
                    )}
                  </TableCell>}
                  <TableCell className="text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      {currentUser?.role === "ORGANIZER" && (program.status === "draft" || program.status === "rejected") && (
                        <Button asChild size="sm" variant="outline"><Link to={`/quan-tri/chuong-trinh/${program.id}/chinh-sua`}><Edit3 className="h-3.5 w-3.5" />Chỉnh sửa</Link></Button>
                      )}
                      {currentUser?.role === "ORGANIZER" && (program.status === "draft" || program.status === "rejected") && (
                        <Button
                          size="sm"
                          onClick={() => void submitProgram(program.id)
                            .then(() => toast.success(`${program.code} đã gửi Admin duyệt.`))
                            .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể gửi duyệt."))}
                        >
                          <Send className="h-3.5 w-3.5" />
                          Gửi duyệt
                        </Button>
                      )}
                      {currentUser?.role === "ADMIN" && ["upcoming", "active", "closed"].includes(program.status) && (
                        <Button size="sm" variant="danger" onClick={() => {
                          void setProgramStatus(program.id, "suspended").then(() => toast.success(`${program.code} đã được tạm dừng.`)).catch((error) => toast.error(error instanceof Error ? error.message : "Không thể tạm dừng."));
                        }}>
                          <Lock className="h-3.5 w-3.5" /> Tạm dừng
                        </Button>
                      )}
                      {currentUser?.role === "ADMIN" && program.status === "published" && (
                        <Button size="sm" variant="outline" onClick={() => {
                          const reason = window.prompt("Nhập lý do yêu cầu xử lý/quay lại:");
                          if (reason?.trim()) void import("@/lib/api").then(({ api }) => api.adminRerunRequest(program.id, reason.trim())).then(() => toast.success("Đã lập yêu cầu, kết quả cũ vẫn được giữ nguyên.")).catch((error) => toast.error(error instanceof Error ? error.message : "Không thể lập yêu cầu."));
                        }}>Yêu cầu xử lý lại</Button>
                      )}
                      {currentUser?.role === "ADMIN" && program.status === "active" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            void setProgramStatus(program.id, "closed")
                              .then(() => toast.success(`${program.code} đã khoá bán.`))
                              .catch((error) => toast.error(error instanceof Error ? error.message : "Không thể khoá bán."));
                          }}
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Khoá bán
                        </Button>
                      )}
                      {(currentUser?.role === "ADMIN" || currentUser?.role === "DRAW_OPERATOR")
                        && (program.status === "ended" || program.status === "closed" || program.status === "published") && (
                        <Button asChild size="sm" variant="subtle">
                          <Link to={`/quan-tri/quay-so?program=${program.id}`}>
                            <Wand2 className="h-3.5 w-3.5" />
                            Bàn quay số
                          </Link>
                        </Button>
                      )}
                      <Button asChild size="sm" variant="ghost">
                        <Link to={`/chuong-trinh/${program.id}`}>
                          Xem
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};

export default AdminProgramsPage;
