"""二维码批量任务：后台线程逐条生成，进度与 ZIP 存放在任务产物目录。

API 以多 worker 运行时，轮询与下载可能落在不同进程，因此任务状态统一写成
共享卷上的 status.json；生成线程只属于创建任务的进程。
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import threading
import time
import uuid
import zipfile
from functools import lru_cache
from pathlib import Path
from typing import Any

from loguru import logger
from PIL import Image, ImageDraw, ImageFont

from app.core.config import settings
from app.services.qrcode_tools.service import encode_png, generate_qrcode_image

JOBS_DIRNAME = "qrcode-batch-jobs"
JOB_ID_PATTERN = re.compile(r"^[0-9a-f]{32}$")
JOB_TTL_SECONDS = 2 * 60 * 60
STALE_RUNNING_SECONDS = 120
STATUS_WRITE_INTERVAL_SECONDS = 0.2
MAX_ERROR_REASONS = 3
MAX_LABEL_LINES = 4

INVALID_FILE_CHARS = re.compile(r'[\\/:*?"<>|]')
RESERVED_FILE_NAMES = re.compile(
    r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])$", re.IGNORECASE
)

# 容器内安装的 CJK 字体；缺失时退回 Pillow 默认字体（仅西文）。
LABEL_FONT_CANDIDATES = (
    "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
)


class BatchJobNotFoundError(LookupError):
    """任务不存在或不属于当前用户。"""


class BatchJobNotReadyError(RuntimeError):
    """任务尚未完成。"""


def _jobs_root() -> Path:
    return Path(settings.TASK_ARTIFACT_ROOT) / JOBS_DIRNAME


def _status_path(job_dir: Path) -> Path:
    return job_dir / "status.json"


def _write_status(job_dir: Path, status: dict[str, Any]) -> None:
    status["updated_at"] = time.time()
    temp_path = job_dir / "status.json.tmp"
    temp_path.write_text(json.dumps(status, ensure_ascii=False), encoding="utf-8")
    os.replace(temp_path, _status_path(job_dir))


def _read_status(job_dir: Path) -> dict[str, Any]:
    return json.loads(_status_path(job_dir).read_text(encoding="utf-8"))


def _cleanup_expired(root: Path) -> None:
    if not root.is_dir():
        return
    cutoff = time.time() - JOB_TTL_SECONDS
    for entry in root.iterdir():
        if not entry.is_dir() or not JOB_ID_PATTERN.fullmatch(entry.name):
            continue
        try:
            if entry.stat().st_mtime < cutoff:
                shutil.rmtree(entry, ignore_errors=True)
        except OSError:
            continue


def _job_dir(job_id: str) -> Path:
    """从已有任务目录中解析，避免把请求参数拼进文件系统路径。"""
    if not JOB_ID_PATTERN.fullmatch(job_id):
        raise BatchJobNotFoundError(job_id)
    root = _jobs_root()
    if not root.is_dir():
        raise BatchJobNotFoundError(job_id)
    for entry in root.iterdir():
        if entry.name == job_id and entry.is_dir():
            return entry
    raise BatchJobNotFoundError(job_id)


def start_batch_generation(
    *,
    user_id: int,
    texts: list[str],
    size: int,
    level: str,
    with_label: bool,
) -> dict[str, Any]:
    """创建任务并启动后台线程，立即返回 job_id 与总数。"""
    root = _jobs_root()
    root.mkdir(parents=True, exist_ok=True)
    _cleanup_expired(root)

    job_id = uuid.uuid4().hex
    job_dir = root / job_id
    job_dir.mkdir()
    now = time.time()
    _write_status(
        job_dir,
        {
            "job_id": job_id,
            "user_id": user_id,
            "status": "running",
            "total": len(texts),
            "processed": 0,
            "failed": 0,
            "errors": [],
            "created_at": now,
        },
    )

    thread = threading.Thread(
        target=_run_batch_job,
        args=(job_dir, texts, size, level, with_label),
        name=f"qrcode-batch-{job_id[:8]}",
        daemon=True,
    )
    thread.start()
    return {"job_id": job_id, "total": len(texts)}


def _record_failure(reasons: dict[str, int], reason: str) -> None:
    reasons[reason] = reasons.get(reason, 0) + 1


def _summary_errors(reasons: dict[str, int]) -> list[dict[str, Any]]:
    ordered = sorted(reasons.items(), key=lambda item: item[1], reverse=True)
    return [
        {"reason": reason, "count": count}
        for reason, count in ordered[:MAX_ERROR_REASONS]
    ]


def _run_batch_job(
    job_dir: Path,
    texts: list[str],
    size: int,
    level: str,
    with_label: bool,
) -> None:
    status = _read_status(job_dir)
    zip_path = job_dir / "qrcodes.zip"
    used_names: set[str] = set()
    reasons: dict[str, int] = {}
    processed = 0
    failed = 0
    last_status_write = 0.0

    try:
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_STORED) as archive:
            for index, text in enumerate(texts):
                data: bytes | None = None
                if not text.strip():
                    _record_failure(reasons, "内容为空")
                else:
                    try:
                        image = generate_qrcode_image(text, size=size, level=level)
                        data = (
                            compose_labeled_png(image, text, size)
                            if with_label
                            else encode_png(image)
                        )
                    except ValueError as exc:
                        _record_failure(reasons, str(exc))
                if data is None:
                    failed += 1
                else:
                    archive.writestr(
                        _reserve_entry_name(entry_base_name(text, index), used_names),
                        data,
                    )
                processed += 1
                if (
                    time.monotonic() - last_status_write
                    >= STATUS_WRITE_INTERVAL_SECONDS
                ):
                    status.update(
                        processed=processed,
                        failed=failed,
                        errors=_summary_errors(reasons),
                    )
                    _write_status(job_dir, status)
                    last_status_write = time.monotonic()
    except Exception as exc:  # noqa: BLE001 - 任务线程需兜底并把失败写回状态
        logger.exception(f"qrcode batch job failed: job_dir={job_dir} error={exc}")
        status.update(
            status="failed",
            processed=processed,
            failed=failed,
            errors=_summary_errors(reasons),
            message="批量生成中断，请重试",
        )
        _write_status(job_dir, status)
        return

    status.update(
        status="done",
        processed=processed,
        failed=failed,
        errors=_summary_errors(reasons),
        zip_name="qrcodes.zip",
        zip_bytes=zip_path.stat().st_size if zip_path.exists() else 0,
    )
    _write_status(job_dir, status)


def get_batch_job(job_id: str, user_id: int) -> dict[str, Any]:
    """读取任务状态；运行中但长时间未更新视为已经中断。"""
    job_dir = _job_dir(job_id)
    if not _status_path(job_dir).is_file():
        raise BatchJobNotFoundError(job_id)
    status = _read_status(job_dir)
    if status.get("user_id") != user_id:
        raise BatchJobNotFoundError(job_id)
    if (
        status.get("status") == "running"
        and time.time() - float(status.get("updated_at") or 0) > STALE_RUNNING_SECONDS
    ):
        return {
            **status,
            "status": "failed",
            "message": "任务已中断，请重试",
        }
    return status


def batch_zip_path(job_id: str, user_id: int) -> Path:
    """下载前校验任务归属与完成状态，返回 ZIP 路径。"""
    status = get_batch_job(job_id, user_id)
    if status.get("status") != "done":
        raise BatchJobNotReadyError(job_id)
    path = _job_dir(job_id) / "qrcodes.zip"
    if not path.is_file():
        raise BatchJobNotFoundError(job_id)
    return path


def entry_base_name(text: str, index: int) -> str:
    """按内容生成 ZIP 条目名（不含扩展名）：替换非法字符、限长、避开保留名。"""
    cleaned = "".join(char for char in text if ord(char) >= 0x20 and ord(char) != 0x7F)
    cleaned = INVALID_FILE_CHARS.sub("_", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    cleaned = re.sub(r"^\.+", "", cleaned)
    cleaned = re.sub(r"[. ]+$", "", cleaned)
    base = cleaned[:60]
    if not base:
        base = f"qrcode-{index + 1}"
    if RESERVED_FILE_NAMES.fullmatch(base):
        base = f"{base}-"
    return base


def _reserve_entry_name(base: str, used: set[str]) -> str:
    name = f"{base}.png"
    suffix = 2
    while name.lower() in used:
        name = f"{base}-{suffix}.png"
        suffix += 1
    used.add(name.lower())
    return name


@lru_cache(maxsize=32)
def _label_font(font_size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in LABEL_FONT_CANDIDATES:
        if Path(candidate).is_file():
            return ImageFont.truetype(candidate, font_size)
    return ImageFont.load_default(size=font_size)


def wrap_label_lines(
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    text: str,
    max_width: float,
) -> list[str]:
    """按可见字符断行，超过上限时末行加省略号（与前端 Canvas 规则一致）。"""
    lines: list[str] = []
    current = ""
    for char in text:
        candidate = current + char
        if current and font.getlength(candidate) > max_width:
            lines.append(current)
            current = char
        else:
            current = candidate
    if current:
        lines.append(current)
    if len(lines) <= MAX_LABEL_LINES:
        return lines

    kept = lines[:MAX_LABEL_LINES]
    last = kept[-1]
    while last and font.getlength(f"{last}…") > max_width:
        last = last[:-1]
    kept[-1] = f"{last}…"
    return kept


def compose_labeled_png(image: Image.Image, text: str, size: int) -> bytes:
    """二维码下方合成文本（白底、居中、最多 4 行），返回 PNG 字节。"""
    padding = max(8, round(size * 0.05))
    font_size = max(12, round(size * 0.055))
    line_height = round(font_size * 1.35)
    font = _label_font(font_size)
    lines = wrap_label_lines(font, text, size - padding * 2)

    text_top = size + round(padding * 0.4)
    height = text_top + len(lines) * line_height + padding
    canvas = Image.new("RGB", (size, height), "white")
    canvas.paste(image, (0, 0))
    draw = ImageDraw.Draw(canvas)
    for line_index, line in enumerate(lines):
        draw.text(
            (size / 2, text_top + line_index * line_height),
            line,
            font=font,
            fill="#111111",
            anchor="ma",
        )
    buffer = io.BytesIO()
    canvas.save(buffer, format="PNG")
    return buffer.getvalue()
