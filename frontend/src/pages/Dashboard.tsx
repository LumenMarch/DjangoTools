import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, ChevronDown, Wrench } from 'lucide-react'

import { PageHeader } from '@/components/PageHeader'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import type { ToolCategory, ToolDefinition } from '@/config/tools'
import { cn } from '@/lib/utils'
import { useToolUsage } from '@/hooks/useToolUsage'
import { useVisibleTools } from '@/hooks/useToolsMeta'

/** 折叠状态存本地：下次打开主页保持上次的展开方式。 */
const COLLAPSE_STORAGE_KEY = 'dashboard-collapsed-groups:v1'
const FREQUENT_LIMIT = 4

const readCollapsedGroups = (): Set<string> => {
  try {
    const raw = localStorage.getItem(COLLAPSE_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(
      Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [],
    )
  } catch {
    return new Set()
  }
}

/** 卡片入场的交错间隔与总延迟上限：总共约 350ms 内播完，不拖慢首屏阅读。 */
const CARD_STAGGER_MS = 30
const CARD_STAGGER_CAP_MS = 150

const ToolCard: React.FC<{ tool: ToolDefinition; index: number }> = ({
  tool,
  index,
}) => {
  const Icon = tool.icon
  return (
    <Link
      to={tool.path}
      className="block rounded-lg animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-backwards duration-(--ds-duration-slow) ease-enter"
      style={{
        animationDelay: `${Math.min(index * CARD_STAGGER_MS, CARD_STAGGER_CAP_MS)}ms`,
      }}
    >
      <Card className="group h-full transition-[border-color,background-color,transform] duration-(--ds-duration-fast) ease-standard hover:border-primary/40 hover:bg-accent-soft/30 motion-safe:active:scale-[.995]">
        <CardHeader className="gap-3">
          <div className="flex items-start justify-between gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground transition-colors duration-(--ds-duration-fast) group-hover:bg-accent-soft group-hover:text-primary">
              <Icon className="size-4" />
            </span>
            <ArrowUpRight
              aria-hidden="true"
              className="size-4 shrink-0 text-faint transition-[color,transform] duration-(--ds-duration-fast) ease-standard group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary"
            />
          </div>
          <div className="flex flex-col gap-1">
            <CardTitle>{tool.name}</CardTitle>
            <CardDescription className="line-clamp-2 leading-relaxed">
              {tool.description}
            </CardDescription>
          </div>
        </CardHeader>
      </Card>
    </Link>
  )
}

/** 加载态与工具卡片网格同形：骨架直接占住最终布局的位置，不强制视线重定位。 */
const ToolGridSkeleton: React.FC = () => (
  <div
    role="status"
    aria-label="正在加载工具列表"
    className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
  >
    {Array.from({ length: 8 }, (_, index) => (
      <Card key={index} aria-hidden="true">
        <CardHeader className="gap-3">
          <div className="flex items-start justify-between gap-3">
            <Skeleton className="size-8 rounded-md" />
            <Skeleton className="size-4 rounded-sm" />
          </div>
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3.5 w-5/6" />
          </div>
        </CardHeader>
      </Card>
    ))}
  </div>
)

interface ToolSectionProps {
  id: string
  title: string
  tools: ToolDefinition[]
  collapsed: boolean
  onToggle: (id: string) => void
}

/** 主页分组：标题行可折叠，卡片网格与之前一致。 */
const ToolSection: React.FC<ToolSectionProps> = ({
  id,
  title,
  tools,
  collapsed,
  onToggle,
}) => {
  const panelId = `tool-group-${id}`
  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-controls={panelId}
        onClick={() => onToggle(id)}
        className="flex w-full items-center justify-between gap-3 rounded-lg border border-border/60 bg-surface-3/70 px-3 py-2 text-left transition-colors duration-(--ds-duration-fast) hover:bg-surface-3"
      >
        <span className="flex items-baseline gap-2">
          <span className="text-md font-semibold">{title}</span>
          <span className="text-sm tabular-nums text-muted-foreground">{tools.length}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-(--ds-duration-fast) ease-standard',
            collapsed && '-rotate-90',
          )}
        />
      </button>
      {collapsed ? null : (
        <div
          id={panelId}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {tools.map((tool, index) => (
            <ToolCard key={tool.id} tool={tool} index={index} />
          ))}
        </div>
      )}
    </section>
  )
}

const CATEGORY_SECTIONS: Array<{ id: string; title: string; category: ToolCategory }> = [
  { id: 'data', title: '数据处理', category: 'data' },
  { id: 'office', title: '办公工具', category: 'office' },
  { id: 'utility', title: '实用工具', category: 'utility' },
]

const Dashboard: React.FC = () => {
  const { visibleTools, isPending, hasAccess } = useVisibleTools()
  const usageQuery = useToolUsage(hasAccess)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(readCollapsedGroups)

  const usageBySlug = useMemo(
    () => new Map((usageQuery.data ?? []).map((item) => [item.slug, item.count])),
    [usageQuery.data],
  )

  // 常用工具：个人调用次数降序；次数相同或没有记录时按工具目录顺序补足前 4 个
  const sections = useMemo(() => {
    const frequent = visibleTools
      .map((tool, index) => ({
        tool,
        index,
        count: [tool.auditSlug, ...(tool.auditAliases ?? [])].reduce(
          (sum, slug) => sum + (usageBySlug.get(slug) ?? 0),
          0,
        ),
      }))
      .sort((a, b) => b.count - a.count || a.index - b.index)
      .slice(0, FREQUENT_LIMIT)
      .map((entry) => entry.tool)

    return [
      { id: 'frequent', title: '常用工具', tools: frequent },
      ...CATEGORY_SECTIONS.map((section) => ({
        id: section.id,
        title: section.title,
        tools: visibleTools.filter((tool) => tool.category === section.category),
      })),
    ].filter((section) => section.tools.length > 0)
  }, [usageBySlug, visibleTools])

  // 折叠状态在 effect 里持久化：state updater 内部只做纯计算
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify([...collapsedGroups]))
    } catch {
      // 存储不可用时折叠状态仅在当前会话生效
    }
  }, [collapsedGroups])

  const toggleGroup = (id: string) => {
    setCollapsedGroups((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // 常用工具依赖使用次数：等它一起返回再渲染，避免先按默认顺序排一次再跳变
  const isLoading = isPending || (hasAccess && usageQuery.isPending)

  return (
    <div className="flex flex-1 flex-col gap-6">
      <PageHeader title="工具" description="选择一个工具开始工作。">
        {!isPending && visibleTools.length > 0 ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {visibleTools.length} 个工具
          </span>
        ) : null}
      </PageHeader>

      {isLoading ? (
        <ToolGridSkeleton />
      ) : visibleTools.length === 0 ? (
        <Empty className="border border-dashed bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Wrench />
            </EmptyMedia>
            <EmptyTitle>当前账号没有可用的工具</EmptyTitle>
            <EmptyDescription>
              {hasAccess
                ? '管理员尚未启用任何工具，请稍后再试或联系管理员。'
                : '请联系管理员为你的账号分配角色后重新登录。'}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-6">
          {sections.map((section) => (
            <ToolSection
              key={section.id}
              id={section.id}
              title={section.title}
              tools={section.tools}
              collapsed={collapsedGroups.has(section.id)}
              onToggle={toggleGroup}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export default Dashboard
