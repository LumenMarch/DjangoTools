"""二维码批量任务：进度状态、按内容命名与 ZIP 下载。"""

from __future__ import annotations

import io
import time
import zipfile

from PIL import Image


def _wait_batch_job(client, token: str, job_id: str, timeout: float = 20.0) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        response = client.get(
            f"/api/v1/tools/qrcode/batch-jobs/{job_id}",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert response.status_code == 200, response.text
        status = response.json()
        if status["status"] != "running":
            return status
        time.sleep(0.05)
    raise AssertionError(f"批量任务超时未完成: {job_id}")


def _create_batch_job(
    client, token: str, texts: list[str], *, with_label: bool = False
) -> str:
    response = client.post(
        "/api/v1/tools/qrcode/batch-jobs",
        json={"texts": texts, "size": 128, "level": "M", "with_label": with_label},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["total"] == len(texts)
    return payload["job_id"]


def test_qrcode_batch_job_names_entries_by_content(admin_client) -> None:
    client, token = admin_client
    texts = ["A", "A", "a/b:c*?<>|", "", "x" * 4000, "   .hidden.   ", "CON"]
    job_id = _create_batch_job(client, token, texts)

    status = _wait_batch_job(client, token, job_id)
    assert status["status"] == "done"
    assert status["processed"] == len(texts)
    assert status["failed"] == 2
    reasons = {item["reason"] for item in status["errors"]}
    assert "内容为空" in reasons

    response = client.get(
        f"/api/v1/tools/qrcode/batch-jobs/{job_id}/zip",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200, response.text
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert archive.namelist() == [
            "A.png",
            "A-2.png",
            "a_b_c_____.png",
            "hidden.png",
            "CON-.png",
        ]


def test_qrcode_batch_job_with_label_keeps_text_band(admin_client) -> None:
    client, token = admin_client
    job_id = _create_batch_job(client, token, ["SN-1"], with_label=True)

    status = _wait_batch_job(client, token, job_id)
    assert status["status"] == "done"
    assert status["failed"] == 0

    response = client.get(
        f"/api/v1/tools/qrcode/batch-jobs/{job_id}/zip",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200, response.text
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        with Image.open(io.BytesIO(archive.read("SN-1.png"))) as image:
            assert image.width == 128
            assert image.height > 128


def test_qrcode_batch_job_rejects_unknown_job(admin_client) -> None:
    client, token = admin_client
    response = client.get(
        "/api/v1/tools/qrcode/batch-jobs/deadbeef",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 404


def test_qrcode_batch_job_rejects_path_like_id(admin_client) -> None:
    from app.services.qrcode_tools.batch_jobs import (
        BatchJobNotFoundError,
        get_batch_job,
    )

    client, token = admin_client
    for job_id in ("../../etc/passwd", "..", "not-a-job"):
        response = client.get(
            f"/api/v1/tools/qrcode/batch-jobs/{job_id}",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert response.status_code in (404, 405)
    try:
        get_batch_job("../outside", 1)
    except BatchJobNotFoundError:
        pass
    else:
        raise AssertionError("path-like id must be rejected")
