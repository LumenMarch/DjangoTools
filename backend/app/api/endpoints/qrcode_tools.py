from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api import deps
from app.core.auth import require_tool_permission
from app.models.user import User
from app.services.audit import log_action
from app.services.qrcode_tools.batch_jobs import (
    BatchJobNotFoundError,
    BatchJobNotReadyError,
    batch_zip_path,
    get_batch_job,
    start_batch_generation,
)
from app.services.qrcode_tools.service import (
    _LEVEL_MAP,
    MAX_SIZE,
    MIN_SIZE,
    generate_qrcode,
)

router = APIRouter()


class QRCodeRequest(BaseModel):
    text: str
    size: int = 256  # 输出 PNG 像素尺寸
    level: str = "M"  # 纠错级别 L/M/Q/H


# 批量（CSV）生成：条数与单条长度都不设上限；超出二维码容量时逐条返回错误
class QRCodeBatchJobRequest(BaseModel):
    texts: list[str] = Field(min_length=1)
    size: int = 256
    level: str = "M"
    with_label: bool = False


def _validated_level(level: str) -> str:
    normalized = level.upper()
    if normalized not in _LEVEL_MAP:
        raise HTTPException(
            status_code=400, detail="Invalid level, must be one of L/M/Q/H"
        )
    return normalized


def _validated_size(size: int) -> int:
    if not MIN_SIZE <= size <= MAX_SIZE:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid size, must be between {MIN_SIZE} and {MAX_SIZE}",
        )
    return size


@router.post("")
def create_qrcode(
    request: Request,
    req: QRCodeRequest,
    db: Session = Depends(deps.get_db),
    current_user: User = Depends(require_tool_permission("qrcode")),
):
    """生成二维码 PNG 并返回 base64 与 data URI。Requires authentication."""
    if not req.text:
        raise HTTPException(status_code=400, detail="Text cannot be empty")

    level = _validated_level(req.level)
    _validated_size(req.size)

    try:
        result = generate_qrcode(req.text, size=req.size, level=level)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    log_action(
        db,
        request=request,
        user=current_user,
        action="tool.qrcode.generate",
        target_type="tool",
        target_id="qrcode",
        # 摘要记录生成参数，不落二维码内容（可能含敏感信息）
        detail={"size": req.size, "level": level},
    )
    return {"result": result}


@router.post("/batch-jobs")
def create_qrcode_batch_job(
    request: Request,
    req: QRCodeBatchJobRequest,
    db: Session = Depends(deps.get_db),
    current_user: User = Depends(require_tool_permission("qrcode")),
):
    """创建批量生成任务：后台逐条生成，前端轮询进度后下载 ZIP。"""
    level = _validated_level(req.level)
    size = _validated_size(req.size)

    job = start_batch_generation(
        user_id=current_user.id,
        texts=req.texts,
        size=size,
        level=level,
        with_label=req.with_label,
    )
    log_action(
        db,
        request=request,
        user=current_user,
        action="tool.qrcode.generate",
        target_type="tool",
        target_id="qrcode",
        detail={
            "batch": True,
            "count": len(req.texts),
            "with_label": req.with_label,
            "size": size,
            "level": level,
        },
    )
    return job


@router.get("/batch-jobs/{job_id}")
def read_qrcode_batch_job(
    job_id: str,
    current_user: User = Depends(require_tool_permission("qrcode")),
):
    try:
        return get_batch_job(job_id, current_user.id)
    except BatchJobNotFoundError:
        raise HTTPException(status_code=404, detail="批量任务不存在") from None


@router.get("/batch-jobs/{job_id}/zip")
def download_qrcode_batch_zip(
    job_id: str,
    current_user: User = Depends(require_tool_permission("qrcode")),
):
    try:
        path = batch_zip_path(job_id, current_user.id)
    except BatchJobNotFoundError:
        raise HTTPException(status_code=404, detail="批量任务不存在") from None
    except BatchJobNotReadyError:
        raise HTTPException(status_code=409, detail="批量任务尚未完成") from None
    return FileResponse(path, media_type="application/zip", filename="qrcodes.zip")
