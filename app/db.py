"""数据库引擎、Session 工厂与建表入口。"""
from __future__ import annotations

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    """SQLAlchemy 声明式基类。"""


_connect_args = (
    {"check_same_thread": False}
    if settings.db_url.startswith("sqlite")
    else {}
)
engine = create_engine(settings.db_url, connect_args=_connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def init_db() -> None:
    """启动时创建表结构（幂等，已存在则跳过）。"""
    from . import models  # noqa: F401  确保模型已注册到 Base.metadata

    Base.metadata.create_all(bind=engine)


def get_session():
    """FastAPI 依赖：每个请求一个 Session，请求结束关闭。"""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
