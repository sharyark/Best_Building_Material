"""Link vehicle diesel issues to their pump purchase."""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("expenses", sa.Column("gallons", sa.Numeric(12, 3), nullable=True))
    op.add_column("expenses", sa.Column("fuel_batch_id", sa.BigInteger(), nullable=True))
    op.create_foreign_key("fk_fuel_batch", "expenses", "expenses", ["fuel_batch_id"], ["id"])
    op.create_index("ix_expenses_fuel_batch_id", "expenses", ["fuel_batch_id"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM expenses WHERE gallons IS NOT NULL")):
        raise RuntimeError("Fuel history exists. Downgrading would discard batch links.")
    op.drop_index("ix_expenses_fuel_batch_id", table_name="expenses")
    op.drop_constraint("fk_fuel_batch", "expenses", type_="foreignkey")
    op.drop_column("expenses", "fuel_batch_id")
    op.drop_column("expenses", "gallons")
