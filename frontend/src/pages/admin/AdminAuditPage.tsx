import { useEffect, useState } from "react";
import { FileClock, Link2, RefreshCw, Search, ShieldCheck } from "lucide-react";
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
import { shortHash } from "@/lib/draw";
import { formatDateTime, shortTime } from "@/lib/format";
import { useLottery } from "@/store/lottery";
import { api, type ApiAuditEntry } from "@/lib/api";

const actionTone = (action: string) =>
  action.includes("PUBLISH") || action.includes("APPROVE")
    ? "verified"
    : action.includes("DRAW") || action.includes("WINNER")
      ? "soft"
      : action.includes("PAYMENT") || action.includes("LOGIN")
        ? "success"
        : action.includes("HOLD") || action.includes("SUBMIT")
          ? "warning"
          : action.includes("CANCEL") || action.includes("REJECT") || action.includes("REVOKE")
            ? "danger"
            : "outline";

const AdminAuditPage = () => {
  const { currentUser } = useLottery();
  const [dbLogs, setDbLogs] = useState<ApiAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState("all");
  const [keyword, setKeyword] = useState("");
  const [chainStatus, setChainStatus] = useState<{
    intact: boolean;
    checkedRecords: number;
    brokenAtAuditId: number | null;
    reason?: string;
  } | null>(null);

  const loadAudit = async () => {
    setLoading(true);
    try {
      if (currentUser?.role === "ADMIN") {
        const [records, verification] = await Promise.all([
          api.adminAudit(),
          api.verifyAuditChain().catch(() => null),
        ]);
        setDbLogs(records);
        setChainStatus(verification);
      } else if (currentUser?.role === "DRAW_OPERATOR") {
        const records = await api.operatorAudit();
        setDbLogs(records);
        setChainStatus(null);
      } else if (currentUser?.role === "ORGANIZER") {
        const records = await api.organizerAudit();
        setDbLogs(records);
        setChainStatus(null);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không thể tải nhật ký kiểm toán.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!currentUser) return;
    void loadAudit();
  }, [currentUser?.role]);

  const formattedLogs = dbLogs.map((log) => {
    const newData = typeof log.new_data === "object" && log.new_data !== null ? log.new_data : {};
    let detail = "";
    if (log.action.includes("PAYMENT")) {
      const amount = newData.amount ? `${Number(newData.amount).toLocaleString("vi-VN")}đ` : "";
      detail = `Thanh toán: ${String(newData.payment_code ?? log.entity_id ?? "")} ${amount ? `· ${amount}` : ""} · ${String(newData.payment_method ?? "QR")}`;
      if (newData.idempotency_key) {
        detail += ` (Idempotency: ${String(newData.idempotency_key)})`;
      }
    } else {
      detail = Object.keys(newData).length > 0 ? JSON.stringify(newData) : "—";
    }

    return {
      id: `db_${log.audit_id}`,
      at: log.created_at,
      actor: log.username || log.actor_username || log.actor_name || "system",
      action: log.action,
      entity: `${log.entity_type} ${log.entity_id ?? ""}`.trim(),
      detail,
      hash: log.entry_hash || `audit_${log.audit_id}`,
      ip: log.ip_address || "—",
    };
  });

  const actions = [...new Set(formattedLogs.map((entry) => entry.action))];
  const rows = formattedLogs
    .filter((entry) => action === "all" || entry.action === action)
    .filter((entry) => {
      if (!keyword.trim()) return true;
      const needle = keyword.trim().toLowerCase();
      return (
        entry.actor.toLowerCase().includes(needle) ||
        entry.entity.toLowerCase().includes(needle) ||
        entry.action.toLowerCase().includes(needle) ||
        entry.detail.toLowerCase().includes(needle)
      );
    });

  const intact = chainStatus ? chainStatus.intact : true;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading
          eyebrow="Kiểm toán"
          title="Audit log"
          description="Bản ghi chỉ được thêm (append-only), mỗi bản ghi liên kết SHA-256 với bản ghi liền trước để phát hiện chỉnh sửa trái phép."
        />
        <Button variant="outline" size="sm" onClick={() => void loadAudit()} disabled={loading}>
          <RefreshCw className="h-3.5 w-3.5" />
          Kiểm tra lại
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Tổng bản ghi" value={formattedLogs.length} icon={FileClock} />
        <StatCard label="Loại hành động" value={actions.length} icon={Search} />
        <StatCard
          label="Chuỗi toàn vẹn"
          value={chainStatus ? chainStatus.checkedRecords : formattedLogs.length}
          suffix={intact ? "hợp lệ" : "sai lệch"}
          icon={ShieldCheck}
          hint={
            chainStatus
              ? chainStatus.intact
                ? `Đã xác minh ${chainStatus.checkedRecords} bản ghi SHA-256`
                : `Lỗi tại audit_id #${chainStatus.brokenAtAuditId ?? "?"} (${chainStatus.reason ?? "tampered"})`
              : "Dữ liệu nhật ký theo vai trò"
          }
        />
      </div>

      {chainStatus ? (
        <div
          className={`flex items-start gap-3 rounded-xl border px-5 py-4 ${
            chainStatus.intact
              ? "border-verified/35 bg-verified/10"
              : "border-destructive/40 bg-destructive/10"
          }`}
        >
          <Link2
            className={`mt-0.5 h-4 w-4 ${
              chainStatus.intact ? "text-verified-text" : "text-destructive-text"
            }`}
          />
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {chainStatus.intact
              ? `Chuỗi hash SHA-256 của audit log hợp lệ (${chainStatus.checkedRecords} bản ghi được liên kết từ genesis hash): mỗi bản ghi đều khớp với prev_hash liền trước, chứng minh dữ liệu chưa bị sửa lén.`
              : `Cảnh báo: Chuỗi hash bị đứt tại audit_id #${chainStatus.brokenAtAuditId ?? "N/A"} (${chainStatus.reason ?? "không khớp"}).`}
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-e1">
        <Select value={action} onValueChange={setAction}>
          <SelectTrigger className="w-full border-input bg-card sm:w-60">
            <SelectValue placeholder="Hành động" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tất cả hành động</SelectItem>
            {actions.map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="Tìm theo người dùng, đối tượng hoặc nội dung"
            className="pl-9"
          />
        </div>
        <Badge variant="outline">{rows.length} bản ghi</Badge>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-e1">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Thời gian</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Người thực hiện</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Hành động</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Đối tượng</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Chi tiết</TableHead>
              <TableHead className="text-[12px] uppercase tracking-[0.08em]">Hash</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-[13px] text-muted-foreground">
                  Đang tải nhật ký kiểm toán...
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-[13px] text-muted-foreground">
                  Chưa có bản ghi kiểm toán nào.
                </TableCell>
              </TableRow>
            ) : (
              rows.slice(0, 100).map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap">
                    <span className="font-mono-nums text-[13px]">{shortTime(entry.at)}</span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {formatDateTime(entry.at)}
                    </span>
                  </TableCell>
                  <TableCell className="text-[13px]">
                    {entry.actor}
                    <span className="mt-1 block font-mono-nums text-[11px] text-muted-foreground">
                      {entry.ip}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        actionTone(entry.action) as
                          | "verified"
                          | "soft"
                          | "success"
                          | "warning"
                          | "danger"
                          | "outline"
                      }
                    >
                      {entry.action}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono-nums text-[12px]">{entry.entity}</TableCell>
                  <TableCell className="max-w-[280px] truncate text-[12px] text-muted-foreground" title={entry.detail}>
                    {entry.detail}
                  </TableCell>
                  <TableCell className="font-mono-nums text-[11px] text-muted-foreground" title={entry.hash}>
                    {shortHash(entry.hash, 8, 6)}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};

export default AdminAuditPage;
