from collections import defaultdict

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api import deps
from app.core.auth import require_any_tool_permission
from app.crud.crud_tool_meta import get_all_metas
from app.models.audit_log import AuditLog
from app.models.user import User
from app.schemas.tool_meta import ToolMetaPublicResponse, ToolUsageStat

router = APIRouter()


@router.get("", response_model=list[ToolMetaPublicResponse])
def list_public_tool_metas(
    db: Session = Depends(deps.get_db),
    _: User = Depends(require_any_tool_permission()),
):
    """主控台拉取工具元数据覆盖层。

    需要任一 tool:<id>:use 权限方可使用工具。
    """
    return get_all_metas(db)


@router.get("/usage", response_model=list[ToolUsageStat])
def list_my_tool_usage(
    db: Session = Depends(deps.get_db),
    current_user: User = Depends(require_any_tool_permission()),
):
    """当前用户各工具段的调用次数（主页「常用工具」按此排序）。

    只统计 ``tool.<slug>.<op>`` 形式的审计记录；不同操作合并到同一 slug。
    """
    rows = db.execute(
        select(AuditLog.action, func.count())
        .where(
            AuditLog.user_id == current_user.id,
            AuditLog.action.like("tool.%"),
        )
        .group_by(AuditLog.action)
    ).all()
    counts: dict[str, int] = defaultdict(int)
    for action, count in rows:
        parts = action.split(".")
        if len(parts) >= 3:
            counts[parts[1]] += int(count)
    ordered = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return [ToolUsageStat(slug=slug, count=count) for slug, count in ordered]
