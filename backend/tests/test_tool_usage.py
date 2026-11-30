"""主页「常用工具」使用的个人工具调用统计。"""

from __future__ import annotations

from app.models.audit_log import AuditLog
from app.models.user import User


def test_tool_usage_groups_actions_by_slug(admin_client, db) -> None:
    client, token = admin_client
    root = db.query(User).filter(User.username == "root").one()
    db.add_all(
        [
            AuditLog(user_id=root.id, action="tool.asset.scan"),
            AuditLog(user_id=root.id, action="tool.asset.download"),
            AuditLog(user_id=root.id, action="tool.cpk.parse"),
            AuditLog(user_id=root.id, action="tool.attendance.process"),
            # 非工具动作不应计入（登录审计等）
            AuditLog(user_id=root.id, action="auth.login"),
        ]
    )
    db.commit()

    response = client.get(
        "/api/v1/tools-meta/usage",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200, response.text
    payload = response.json()

    assert [row["slug"] for row in payload] == ["asset", "attendance", "cpk"]
    assert {row["slug"]: row["count"] for row in payload} == {
        "asset": 2,
        "attendance": 1,
        "cpk": 1,
    }
