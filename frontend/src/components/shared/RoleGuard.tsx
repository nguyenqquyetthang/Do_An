import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { DemoUser } from "@/data/types";
import { useLottery } from "@/store/lottery";

interface RoleGuardProps {
  allowedRoles: Array<DemoUser["role"]>;
  children: ReactNode;
}

export function RoleGuard({ allowedRoles, children }: RoleGuardProps) {
  const { currentUser, authReady } = useLottery();

  if (!authReady) {
    return (
      <div className="py-12 text-center text-sm text-muted-foreground">
        Đang kiểm tra quyền truy cập...
      </div>
    );
  }

  if (!currentUser || !allowedRoles.includes(currentUser.role)) {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-lg font-semibold">Không có quyền truy cập trang này</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Vai trò hiện tại ({currentUser?.role ?? "Khách"}) không được phép truy cập chức năng yêu cầu quyền{" "}
          <span className="font-mono font-medium">{allowedRoles.join(" / ")}</span>.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Button asChild variant="outline">
            <Link to="/quan-tri">Về bảng điều khiển</Link>
          </Button>
          <Button asChild>
            <Link to="/">Về trang chủ</Link>
          </Button>
        </div>
      </Card>
    );
  }

  return <>{children}</>;
}
