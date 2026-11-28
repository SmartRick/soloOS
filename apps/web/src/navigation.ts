import {
  SquaresFourIcon,
  ChartLineUpIcon,
  CalendarDotsIcon,
  CurrencyCnyIcon,
  ArchiveBoxIcon,
  GearSixIcon,
  CompassIcon,
  SparkleIcon,
  UsersThreeIcon,
  BinocularsIcon,
  LightbulbIcon,
  DatabaseIcon,
  ListChecksIcon,
  ChatCircleDotsIcon,
  DeviceMobileIcon,
} from "@phosphor-icons/react";

export const NAV_GROUPS = [
  {
    label: "发布与运营",
    items: [
      { id: "board", label: "运营大屏", icon: SquaresFourIcon },
      { id: "traffic", label: "流量与粉丝", icon: ChartLineUpIcon },
      { id: "calendar", label: "发布日历", icon: CalendarDotsIcon },
      { id: "convert", label: "转化与销售", icon: CurrencyCnyIcon },
      { id: "publishing", label: "发布档案与复盘", icon: ArchiveBoxIcon },
    ],
  },
  {
    label: "创作情报",
    items: [
      { id: "overview", label: "情报总览", icon: CompassIcon },
      { id: "intel", label: "每日情报", icon: SparkleIcon },
      { id: "benchmarks", label: "对标账号", icon: BinocularsIcon },
      { id: "library", label: "内容库", icon: LightbulbIcon },
      { id: "agent", label: "Agent 情报台", icon: ChatCircleDotsIcon },
    ],
  },
  {
    label: "管理",
    items: [
      { id: "personas", label: "画像与账号", icon: UsersThreeIcon },
      { id: "archive", label: "情报数据存档", icon: DatabaseIcon },
      { id: "tasks", label: "任务与调度", icon: ListChecksIcon },
      { id: "system", label: "系统与集成", icon: GearSixIcon },
      { id: "widget", label: "手机小组件", icon: DeviceMobileIcon },
    ],
  },
] as const;

export type Page = (typeof NAV_GROUPS)[number]["items"][number]["id"];
export const NAV_ITEMS = NAV_GROUPS.flatMap((group) => [...group.items]);
export function pageForPath(pathname: string): Page | null {
  const id = pathname.replace(/^\//, "").split("/")[0];
  return (
    NAV_ITEMS.find((item) => item.id === id)?.id ??
    (pathname === "/" ? "board" : null)
  );
}
export function isOperationsPage(page: Page): boolean {
  return [
    "board",
    "traffic",
    "calendar",
    "convert",
    "publishing",
    "system",
    "widget",
  ].includes(page);
}
