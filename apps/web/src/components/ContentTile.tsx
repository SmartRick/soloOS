import type { Post, RecommendationReason } from "@maitian/shared";
import {
  BookmarkSimpleIcon,
  HeartIcon,
  ChatCircleIcon,
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  DownloadSimpleIcon,
  EyeSlashIcon,
  PlayIcon,
} from "@phosphor-icons/react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardFooter,
} from "./ui/card";
import { Cover } from "./Cover";
import { PlatformLogo } from "./PlatformLogo";
import { formatNumber, formatDate, PLATFORM_LABELS } from "./ui";
import { ActionMenu, openExternal } from "./WorkspaceUi";

export function ContentTile({
  post,
  score,
  reasons = [],
  busy = false,
  onOpen,
  onIgnore,
  onArchive,
  ignored = false,
  analysisStatus,
}: {
  post: Post;
  score?: number;
  reasons?: RecommendationReason[];
  busy?: boolean;
  onOpen: () => void;
  onIgnore?: () => void;
  ignored?: boolean;
  onArchive?: () => void;
  analysisStatus?: "done" | "running" | "failed" | "none";
}) {
  return (
    <Card className="content-tile">
      <div className="content-tile-visual">
        <button
          className="content-tile-cover"
          onClick={onOpen}
          aria-label={`查看内容：${post.title}`}
        >
          <Cover
            src={post.coverUrl}
            className="content-cover"
            alt={post.title}
            fallback={
              <span className="content-cover-fallback">
                <strong>{post.title.slice(0, 2) || "内容"}</strong>
                <small>{PLATFORM_LABELS[post.platform]}</small>
              </span>
            }
          />
          {post.type === "video" ? (
            <span className="content-video">
              <PlayIcon size={12} weight="fill" />
              {post.duration
                ? `${Math.floor(post.duration / 60)}:${String(Math.round(post.duration % 60)).padStart(2, "0")}`
                : "视频"}
            </span>
          ) : (
            <span className="content-video">图文</span>
          )}
        </button>
        <span className="content-platform">
          <PlatformLogo platform={post.platform} />
          <span>{PLATFORM_LABELS[post.platform]}</span>
        </span>
        {score !== undefined ? (
          <span className="content-score" title="画像匹配分">
            {Math.round(score)}
            <small>匹配</small>
          </span>
        ) : null}
        {analysisStatus === "done" ? (
          <span className="content-analysis-tag is-done" title="已完成 AI 解析">
            <CheckCircleIcon size={11} weight="fill" /> 已解析
          </span>
        ) : analysisStatus === "running" ? (
          <span className="content-analysis-tag is-running" title="后台 AI 解析中">
            <CircleNotchIcon size={11} className="is-spinning" /> 解析中
          </span>
        ) : null}
      </div>
      <CardHeader className="content-tile-heading">
        <CardTitle>
          <button className="content-tile-title" onClick={onOpen}>
            {post.title || post.text.slice(0, 60)}
          </button>
        </CardTitle>
        <div className="content-author">
          <span className="mini-avatar">{post.authorName.slice(0, 1)}</span>
          <span>{post.authorName || "未知作者"}</span>
          <time>{formatDate(post.publishedAt).split(" ")[0]}</time>
        </div>
      </CardHeader>
      <CardContent className="content-tile-body">
        <div className="content-numbers">
          <span title="点赞">
            <HeartIcon size={14} />
            {formatNumber(post.metrics.likes)}
          </span>
          <span title="收藏">
            <BookmarkSimpleIcon size={14} />
            {formatNumber(post.metrics.favorites)}
          </span>
          <span title="评论">
            <ChatCircleIcon size={14} />
            {formatNumber(post.metrics.comments)}
          </span>
        </div>
        {reasons.length ? (
          <button
            className="content-reason"
            onClick={onOpen}
            title={reasons.map((item) => item.label).join("；")}
          >
            {reasons[0]?.label}
          </button>
        ) : null}
      </CardContent>
      <CardFooter className="content-tile-footer">
        <button className="content-detail-link" onClick={onOpen}>
          查看详情
        </button>
        <ActionMenu
          label={`更多：${post.title}`}
          items={[
            {
              label: "打开原帖",
              icon: <ArrowSquareOutIcon size={16} />,
              action: () => openExternal(post.url),
              disabled: !/^https?:/.test(post.url),
            },
            ...(onArchive
              ? [
                  {
                    label: "存档素材",
                    icon: <DownloadSimpleIcon size={16} />,
                    action: onArchive,
                    disabled: busy,
                  },
                ]
              : []),
            ...(onIgnore
              ? [
                  {
                    label: ignored ? "恢复推荐" : "不感兴趣",
                    icon: <EyeSlashIcon size={16} />,
                    action: onIgnore,
                  },
                ]
              : []),
          ]}
        />
      </CardFooter>
    </Card>
  );
}
