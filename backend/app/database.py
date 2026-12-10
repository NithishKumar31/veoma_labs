from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import declarative_base, sessionmaker
from sqlalchemy.engine import Engine
from .config import DATABASE_URL

# Configure engine with connect_args for SQLite WAL mode and foreign key enforcement
connect_args = {}
if "sqlite" in DATABASE_URL:
    connect_args = {"check_same_thread": False}

engine = create_engine(
    DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=True
)

@event.listens_for(Engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    if "sqlite" in DATABASE_URL:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()

def ensure_tenant_schema():
    """Safely adds owner_email isolation columns to existing SQLite tables without data loss."""
    tenant_tables = [
        "customers", "printers", "orders", "inventory_items", "inventory_purchases",
        "daily_expenses", "employees", "salary_records", "rent_records",
        "recurring_expenses", "workshops", "audit_logs"
    ]
    with engine.begin() as conn:
        existing_tables = {
            row[0] for row in conn.execute(text("SELECT name FROM sqlite_master WHERE type='table'")).fetchall()
        }
        for tbl in tenant_tables:
            if tbl not in existing_tables:
                continue
            cols = {row[1] for row in conn.execute(text(f"PRAGMA table_info({tbl})")).fetchall()}
            if "owner_email" not in cols:
                conn.execute(text(
                    f"ALTER TABLE {tbl} ADD COLUMN owner_email VARCHAR(128) NOT NULL DEFAULT 'admin@veomalabs.com'"
                ))
            conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{tbl}_owner_email ON {tbl}(owner_email)"))

        # Ensure rent_records allows separate monthly rent per owner_email
        if "rent_records" in existing_tables:
            idx_rows = conn.execute(text("PRAGMA index_list(rent_records)")).fetchall()
            has_single_unique_month = False
            for idx in idx_rows:
                idx_name = idx[1]
                is_unique = idx[2]
                if is_unique:
                    idx_cols = [c[2] for c in conn.execute(text(f"PRAGMA index_info('{idx_name}')")).fetchall()]
                    if idx_cols == ["rent_month"]:
                        has_single_unique_month = True
                        break
            if has_single_unique_month:
                conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS rent_records_new (
                        id VARCHAR(36) PRIMARY KEY,
                        owner_email VARCHAR(128) NOT NULL DEFAULT 'admin@veomalabs.com',
                        rent_month VARCHAR(7) NOT NULL,
                        amount NUMERIC(12, 2) NOT NULL,
                        payment_date DATETIME NOT NULL,
                        payment_method VARCHAR(32),
                        paid_to VARCHAR(128),
                        notes TEXT,
                        recorded_by VARCHAR(36),
                        created_at DATETIME,
                        CONSTRAINT uq_rent_owner_month UNIQUE (owner_email, rent_month)
                    )
                """))
                conn.execute(text("""
                    INSERT INTO rent_records_new
                    (id, owner_email, rent_month, amount, payment_date, payment_method, paid_to, notes, recorded_by, created_at)
                    SELECT id, COALESCE(owner_email, 'admin@veomalabs.com'), rent_month, amount, payment_date, payment_method, paid_to, notes, recorded_by, created_at
                    FROM rent_records
                """))
                conn.execute(text("DROP TABLE rent_records"))
                conn.execute(text("ALTER TABLE rent_records_new RENAME TO rent_records"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_rent_records_owner_email ON rent_records(owner_email)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_rent_records_rent_month ON rent_records(rent_month)"))

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
