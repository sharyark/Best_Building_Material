"""Second material on a challan can be counted in dumper/loader loads, with its yard quantity kept apart."""

import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("deliveries", sa.Column("extra_load_unit", sa.String(10), nullable=True))
    op.add_column("deliveries", sa.Column("extra_stock_qty", sa.Numeric(12, 3), nullable=True))
    # Until now the second material was always in its own unit, so what left the yard is its quantity.
    op.execute("UPDATE deliveries SET extra_stock_qty = extra_qty WHERE extra_qty IS NOT NULL")


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM deliveries WHERE extra_load_unit IS NOT NULL")):
        raise RuntimeError("Challans have a second material counted in loads. Downgrading would lose its unit.")
    op.drop_column("deliveries", "extra_stock_qty")
    op.drop_column("deliveries", "extra_load_unit")
