class Rejected(Exception):
    def __init__(self, status, code, message, fields=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.fields = fields or {}


def require(ok, message="当前状态不允许此操作", code="STATE_CONFLICT", status=409):
    if not ok:
        raise Rejected(status, code, message)


def valid(ok, message="请检查输入与关联记录"):
    require(ok, message, "INVALID_INPUT", 422)


def allow(ok, message="未获授权或责任范围已改变"):
    require(ok, message, "FORBIDDEN", 403)


def current(row, b):
    require(
        row.version == b["expectedVersion"],
        "记录已更新，请刷新后核对",
        "VERSION_CONFLICT",
    )
