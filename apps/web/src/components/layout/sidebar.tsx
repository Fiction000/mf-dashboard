"use client";

import {
  LayoutDashboard,
  TrendingUp,
  Wallet,
  ListChecks,
  PiggyBank,
  Landmark,
  Calculator,
  Lightbulb,
  X,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  buildGroupPath,
  extractGroupIdFromPath,
  isNavItemActive,
  type KnownPath,
} from "../../lib/url";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui/icon-button";
import { ActionIcons } from "./action-icons";
import { useSidebar } from "./sidebar-context";

type NavPath = "" | KnownPath | "categories/review";

interface NavItem {
  title: string;
  path: NavPath;
  icon: React.ComponentType<{ className?: string }>;
  showReviewBadge?: boolean;
}

const navItems: NavItem[] = [
  {
    title: "ダッシュボード",
    path: "",
    icon: LayoutDashboard,
  },
  {
    title: "収支",
    path: "cf",
    icon: TrendingUp,
  },
  {
    title: "資金繰り",
    path: "cashflow",
    icon: Wallet,
  },
  {
    title: "要確認キュー",
    path: "categories/review",
    icon: ListChecks,
    showReviewBadge: true,
  },
  {
    title: "資産",
    path: "bs",
    icon: PiggyBank,
  },
  {
    title: "インサイト",
    path: "insights",
    icon: Lightbulb,
  },
  {
    title: "連携サービス",
    path: "accounts",
    icon: Landmark,
  },
  {
    title: "シミュレーター",
    path: "simulator",
    icon: Calculator,
  },
];

interface SidebarProps {
  reviewQueueCount?: number;
}

export function Sidebar({ reviewQueueCount = 0 }: SidebarProps) {
  const { isOpen, close } = useSidebar();

  return (
    <>
      <nav
        aria-label="よく使うページ"
        className="fixed inset-x-0 top-14 z-30 flex h-11 items-center justify-evenly border-b bg-card text-sm font-medium lg:hidden"
      >
        <Link className="p-2" href="/">
          今月の家計
        </Link>
        <Link className="p-2" href="/cashflow">
          資金繰り
        </Link>
        <Link className="p-2" href="/categories/review">
          要確認{" "}
          <span className="rounded-full bg-warning px-2 py-0.5 text-warning-foreground">
            {reviewQueueCount}
          </span>
        </Link>
        <Link className="p-2" href="/#overview">
          資産と収支
        </Link>
      </nav>
      {/* Desktop Sidebar */}
      <aside className="fixed left-0 top-14 z-30 hidden h-[calc(100dvh-3.5rem)] w-60 border-r bg-card lg:block">
        <NavContent reviewQueueCount={reviewQueueCount} />
      </aside>

      {/* Mobile Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm lg:hidden animate-[fadeIn_0.2s_ease-out]"
          onClick={close}
          aria-hidden="true"
        />
      )}

      {/* Mobile Sidebar */}
      {isOpen && (
        <aside className="fixed left-0 top-0 z-50 h-dvh w-72 bg-card shadow-2xl lg:hidden animate-[slideIn_0.25s_ease-out] flex flex-col">
          <div className="flex h-14 items-center justify-between border-b px-4 shrink-0">
            <span className="font-semibold text-foreground">メニュー</span>
            <IconButton
              icon={<X className="h-5 w-5" />}
              onClick={close}
              ariaLabel="メニューを閉じる"
              className="-mr-2"
            />
          </div>
          <div className="flex-1 min-h-0">
            <NavContent onItemClick={close} reviewQueueCount={reviewQueueCount} />
          </div>
        </aside>
      )}
    </>
  );
}

interface NavContentProps {
  onItemClick?: () => void;
  reviewQueueCount: number;
}

function NavContent({ onItemClick, reviewQueueCount }: NavContentProps) {
  const pathname = usePathname();
  const groupId = extractGroupIdFromPath(pathname);

  return (
    <div className="flex flex-col h-full">
      <nav className="space-y-1 p-4 flex-1">
        {navItems.map((item) => {
          const href = buildGroupPath(groupId, item.path);
          const isActive = isNavItemActive(pathname, item.path, groupId);
          const badgeCount = item.showReviewBadge ? reviewQueueCount : 0;
          return (
            <Link
              key={item.path}
              href={href as Route}
              onClick={onItemClick}
              className={cn(
                "flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-200",
                isActive
                  ? "bg-primary text-primary-foreground shadow-md"
                  : "text-foreground/70 hover:bg-muted hover:text-foreground",
              )}
              scroll
            >
              <span className="flex items-center gap-3">
                <item.icon className="h-5 w-5" />
                {item.title}
              </span>
              {badgeCount > 0 && (
                <span
                  aria-label={`未確認 ${badgeCount}件`}
                  className={cn(
                    "inline-flex min-w-6 items-center justify-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                    isActive
                      ? "bg-primary-foreground text-primary"
                      : "bg-warning text-warning-foreground",
                  )}
                >
                  {badgeCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <ActionIcons variant="sidebar" />
    </div>
  );
}
