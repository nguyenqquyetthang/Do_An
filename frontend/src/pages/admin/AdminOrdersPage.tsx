import { useEffect, useState } from "react";
import { Coins, Info, Receipt, RefreshCw, Search, TrendingUp } from "lucide-react";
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
import { OrderStatusBadge } from "@/components/shared/StatusBadge";
import { SectionHeading } from "@/components/shared/SectionHeading";
import { StatCard } from "@/components/shared/StatCard";
import { api, type ApiAdminOrder } from "@/lib/api";
import { formatDateTime, formatPoints } from "@/lib/format";
import { useLottery } from "@/store/lottery";
import type { OrderStatus } from "@/data/types";

const mapOrderStatus = (raw: string): OrderStatus => {
  if (raw === "confirmed" || raw === "paid") return "paid";
  if (raw === "pending" || raw === "held") return "held";
  if (raw === "cancelled") return "cancelled";
  return "expired";
};

const AdminOrdersPage = () => {
  const { programs } = useLottery();
  const [orders, setOrders] = useState<ApiAdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<"all" | "confirmed" | "pending" | "expired" | "cancelled">("all");
  const [programId, setProgramId] = useState("all");
  const [keyword, setKeyword] = useState("");

  const loadOrders = async () => {
    setLoading(true);
    try {
      const data = await api.adminOrders({
        status: status === "all" ? undefined : status,
        programId: programId === "all" ? undefined : programId,
        search: keyword.trim() || undefined,
      });
      setOrders(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể tải danh sách đơn hàng.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrders();
  }, [status, programId]);

  const paid = orders.filter((order) => order.status === "confirmed");
  const revenue = paid.reduce((sum, order) => sum + Number(order.total_amount ?? 0), 0);
  const holdOrders = orders.filter((order) => order.status === "pending").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading
          eyebrow="Quản lý đơn hàng"
          title="Đơn hàng toàn hệ thống"
          description="Dữ liệu đồng bộ trực tiếp từ PostgreSQL. Đơn đã thanh toán chỉ được xem để đảm bảo toàn vẹn đối soát."
        />
        <Button variant="outline" size="sm" onClick={() => void loadOrders()} disabled={loading}>
          <RefreshCw className="h-3.5 w-3.5" />
          Làm mới
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Tổng đơn hàng" value={orders.length} icon={Receipt} />
        <StatCard
          label="Doanh thu đã thanh toán"
          value={revenue / 1_000_000}
          suffix="tr điểm"
          decimals={1}
          icon={Coins}
        />
        <StatCard label="Đang giữ số" value={holdOrders} icon={TrendingUp} hint="Chờ thanh toán" />
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-e1">
        <Select value={status} onValueChange={(value) => setStatus(value as typeof status)}>
          <SelectTrigger className="w-full border-input bg-card sm:w-52">
            <SelectValue placeholder="Trạng thái" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tất cả trạng thái</SelectItem>
            <SelectItem value="confirmed">Thành công</SelectItem>
            <SelectItem value="pending">Đang giữ số</SelectItem>
            <SelectItem value="expired">Hết hạn</SelectItem>
            <SelectItem value="cancelled">Đã huỷ</SelectItem>
          </SelectContent>
        </Select>

        <Select value={programId} onValueChange={setProgramId}>
          <SelectTrigger className="w-full border-input bg-card sm:w-72">
            <SelectValue placeholder="Chương trình" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tất cả chương trình</SelectItem>
            {programs.map((program) => (
              <SelectItem key={program.id} value={program.id}>
                {program.code} · {program.prizeName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void loadOrders();
            }}
            placeholder="Tìm mã đơn, tên người mua hoặc chương trình..."
            className="pl-9"
          />
        </div>

        <Badge variant="outline">{orders.length} đơn</Badge>
        <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
          <Info className="h-3.5 w-3.5" />
          Mọi thay đổi đều ghi vào audit log.
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-e1">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Mã đơn</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Người mua</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Chương trình</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Số dự thưởng</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Tổng tiền</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Trạng thái</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Tạo lúc</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-[13px] text-muted-foreground">
                  Đang tải danh sách đơn hàng...
                </TableCell>
              </TableRow>
            ) : orders.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-[13px] text-muted-foreground">
                  Không có đơn hàng nào phù hợp với bộ lọc.
                </TableCell>
              </TableRow>
            ) : (
              orders.map((order) => {
                const firstTicket = order.tickets?.[0];
                return (
                  <TableRow key={order.order_id}>
                    <TableCell className="font-mono-nums whitespace-nowrap text-[13px]">
                      {order.order_code}
                    </TableCell>
                    <TableCell className="text-[13px]">
                      {order.full_name || order.username || "—"}
                      {order.email ? (
                        <span className="mt-0.5 block text-[11px] text-muted-foreground">{order.email}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-[13px]">
                      {firstTicket?.programName || "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1.5">
                        {(order.tickets ?? []).slice(0, 4).map((ticket) => (
                          <span
                            key={ticket.ticketId}
                            className="font-mono-nums rounded-sm border border-border bg-secondary/50 px-2 py-0.5 text-[12px]"
                          >
                            {ticket.ticketNumber}
                          </span>
                        ))}
                        {(order.tickets?.length ?? 0) > 4 ? (
                          <span className="text-[12px] text-muted-foreground">
                            +{(order.tickets?.length ?? 0) - 4}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono-nums whitespace-nowrap text-[13px]">
                      {formatPoints(Number(order.total_amount ?? 0))}
                    </TableCell>
                    <TableCell>
                      <OrderStatusBadge status={mapOrderStatus(order.status)} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      {formatDateTime(order.created_at)}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};

export default AdminOrdersPage;
