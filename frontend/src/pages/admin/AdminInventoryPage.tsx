import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, Ban, ChevronLeft, ChevronRight, Lock, MousePointerClick, RefreshCw, Search, Ticket } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { SectionHeading } from "@/components/shared/SectionHeading";
import { StatCard } from "@/components/shared/StatCard";
import { api, type ApiAdminTicket } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { useLottery } from "@/store/lottery";

const PAGE_SIZE = 20;

type TicketStatusFilter = "all" | "available" | "held" | "sold" | "void";

const statusLabels: Record<string, string> = {
  available: "Còn trống",
  held: "Đang giữ",
  sold: "Đã bán",
  void: "Không khả dụng",
  unavailable: "Không khả dụng",
};

const statusVariants: Record<string, "outline" | "held" | "verified" | "danger"> = {
  available: "outline",
  held: "held",
  sold: "verified",
  void: "danger",
  unavailable: "danger",
};

const AdminInventoryPage = () => {
  const { programs } = useLottery();
  const [programId, setProgramId] = useState(programs[0]?.id ?? "");
  const [stateFilter, setStateFilter] = useState<TicketStatusFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(0);
  const [tickets, setTickets] = useState<ApiAdminTicket[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!programId && programs.length > 0) {
      setProgramId(programs[0].id);
    }
  }, [programs, programId]);

  const program = programs.find((item) => item.id === programId) ?? programs[0];

  const loadTickets = async (targetProgramId: string) => {
    setLoading(true);
    try {
      const data = await api.programTicketsAdmin(targetProgramId);
      setTickets(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể tải danh sách vé.");
      setTickets([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!program?.id) return;
    void loadTickets(program.id);
  }, [program?.id]);

  const stats = useMemo(() => {
    let sold = 0;
    let held = 0;
    let available = 0;
    let unavailable = 0;
    for (const ticket of tickets) {
      if (ticket.status === "sold") sold += 1;
      else if (ticket.status === "held") held += 1;
      else if (ticket.status === "available") available += 1;
      else unavailable += 1;
    }
    return { sold, held, available, unavailable };
  }, [tickets]);

  const filtered = useMemo(() => {
    const trimmed = keyword.trim().toLowerCase();
    return tickets.filter((ticket) => {
      if (stateFilter !== "all") {
        if (stateFilter === "void") {
          if (ticket.status !== "void" && ticket.status !== "unavailable") return false;
        } else if (ticket.status !== stateFilter) {
          return false;
        }
      }
      if (!trimmed) return true;
      return (
        ticket.ticket_number.toLowerCase().includes(trimmed) ||
        (ticket.order_code ?? "").toLowerCase().includes(trimmed) ||
        (ticket.full_name ?? "").toLowerCase().includes(trimmed) ||
        (ticket.username ?? "").toLowerCase().includes(trimmed)
      );
    });
  }, [tickets, stateFilter, keyword]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  if (!program) {
    return (
      <div className="rounded-xl border border-dashed border-input/60 px-6 py-16 text-center">
        <Ticket className="mx-auto h-8 w-8 text-muted-foreground" />
        <p className="mt-4 text-[15px] font-semibold">Chưa có chương trình nào</p>
        <p className="mt-2 text-[13px] text-muted-foreground">Tạo chương trình trước để quản lý kho vé.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading
          eyebrow="Quản lý số dự thưởng"
          title="Kho vé"
          description="Tìm theo số vé, chủ sở hữu, mã đơn hàng hoặc trạng thái để đối soát dữ liệu thực tế."
        />
        <Button variant="outline" size="sm" onClick={() => void loadTickets(program.id)} disabled={loading}>
          <RefreshCw className="h-3.5 w-3.5" />
          Làm mới
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Đã bán" value={stats.sold} icon={BadgeCheck} hint="Đã thanh toán" />
        <StatCard label="Đang giữ" value={stats.held} icon={Lock} hint="Chờ thanh toán" />
        <StatCard label="Còn trống" value={stats.available} icon={MousePointerClick} />
        <StatCard label="Không khả dụng" value={stats.unavailable} icon={Ban} hint="Bị ban tổ chức khoá" />
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-e1">
        <Select
          value={program.id}
          onValueChange={(value) => {
            setProgramId(value);
            setPage(0);
          }}
        >
          <SelectTrigger className="w-full border-input bg-card sm:w-72">
            <SelectValue placeholder="Chọn chương trình" />
          </SelectTrigger>
          <SelectContent>
            {programs.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.code} · {item.prizeName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={stateFilter}
          onValueChange={(value) => {
            setStateFilter(value as TicketStatusFilter);
            setPage(0);
          }}
        >
          <SelectTrigger className="w-full border-input bg-card sm:w-52">
            <SelectValue placeholder="Trạng thái" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tất cả trạng thái</SelectItem>
            <SelectItem value="available">Còn trống</SelectItem>
            <SelectItem value="held">Đang giữ</SelectItem>
            <SelectItem value="sold">Đã bán</SelectItem>
            <SelectItem value="void">Không khả dụng</SelectItem>
          </SelectContent>
        </Select>

        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(0);
            }}
            placeholder={`Tìm theo số vé, mã đơn hoặc người mua (1 – ${formatNumber(program.totalNumbers)})`}
            className="pl-9"
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-e1">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Số</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Trạng thái</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Người dùng</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Đơn hàng</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Giữ đến</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={5} className="py-12 text-center text-[13px] text-muted-foreground">
                  Đang tải kho vé...
                </TableCell>
              </TableRow>
            ) : pageRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-12 text-center text-[13px] text-muted-foreground">
                  Không có dữ liệu vé phù hợp với bộ lọc.
                </TableCell>
              </TableRow>
            ) : (
              pageRows.map((ticket) => (
                <TableRow key={ticket.ticket_id}>
                  <TableCell className="font-mono-nums text-[14px] font-semibold">
                    {ticket.ticket_number}
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariants[ticket.status] ?? "outline"}>
                      {statusLabels[ticket.status] ?? ticket.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-[13px]">
                    {ticket.full_name || ticket.username || "—"}
                  </TableCell>
                  <TableCell className="font-mono-nums text-[12px] text-muted-foreground">
                    {ticket.order_code || "—"}
                  </TableCell>
                  <TableCell className="font-mono-nums text-[12px] text-muted-foreground">
                    {ticket.held_until && ticket.status === "held"
                      ? formatDateTime(ticket.held_until)
                      : "—"}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <div className="flex items-center justify-between border-t border-border px-5 py-4">
          <span className="font-mono-nums text-[12px] text-muted-foreground">
            Trang {safePage + 1} / {totalPages} · {formatNumber(filtered.length)} vé khớp
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((value) => Math.max(0, value - 1))}
              disabled={safePage === 0}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Trước
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))}
              disabled={safePage >= totalPages - 1}
            >
              Sau
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminInventoryPage;
