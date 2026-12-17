"""Bills show payments too: receipts as already paid, local cash as charges, and the previous balance."""

import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("payments", sa.Column("invoice_id", sa.BigInteger(), nullable=True))
    op.create_foreign_key("fk_payments_invoice", "payments", "invoices", ["invoice_id"], ["id"])
    op.create_index("ix_payments_invoice_id", "payments", ["invoice_id"])
    op.add_column("invoices", sa.Column("previous_balance", sa.Numeric(14, 2), nullable=True))
    op.add_column("invoices", sa.Column("paid_amount", sa.Numeric(14, 2), server_default="0", nullable=False))
    op.add_column("invoices", sa.Column("balance_due", sa.Numeric(14, 2), server_default="0", nullable=False))
    # Bills made before this had no payments on them: what is due is their total.
    op.execute("UPDATE invoices SET balance_due = total")


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM payments WHERE invoice_id IS NOT NULL")):
        raise RuntimeError("Bills have payments on them. Downgrading would lose them.")
    op.drop_column("invoices", "balance_due")
    op.drop_column("invoices", "paid_amount")
    op.drop_column("invoices", "previous_balance")
    op.drop_index("ix_payments_invoice_id", table_name="payments")
    op.drop_constraint("fk_payments_invoice", "payments", type_="foreignkey")
    op.drop_column("payments", "invoice_id")
