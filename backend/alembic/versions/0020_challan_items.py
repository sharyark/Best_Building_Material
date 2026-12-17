"""A challan can carry any number of other materials (the other half of a half load, plus anything added on
top), so they move from the single extra_* columns into delivery_items."""

import sqlalchemy as sa
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None

LOAD_UNITS = "('trolley', 'dumper', 'bucket')"


def upgrade():
    op.create_table(
        "delivery_items",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("delivery_id", sa.BigInteger(), sa.ForeignKey("deliveries.id"), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(5), nullable=False),
        sa.Column("material_id", sa.BigInteger(), sa.ForeignKey("materials.id"), nullable=False),
        sa.Column("qty", sa.Numeric(12, 3), nullable=False),
        sa.Column("unit", sa.String(10), nullable=False),
        sa.Column("load_unit", sa.String(10), nullable=True),
        sa.Column("stock_qty", sa.Numeric(12, 3), nullable=False),
        sa.Column("rate", sa.Numeric(14, 2), nullable=False),
        sa.Column("discount_per_unit", sa.Numeric(14, 2), server_default="0", nullable=False),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
        sa.Column("cost_amount", sa.Numeric(14, 2), server_default="0", nullable=False),
    )
    op.create_index("ix_delivery_items_delivery_id", "delivery_items", ["delivery_id"])
    # A loose second material filling the other half of a half load (same load, same size) was the other half;
    # anything else was added on top.
    op.execute(f"""
        INSERT INTO delivery_items (delivery_id, position, kind, material_id, qty, unit, load_unit, stock_qty, rate,
                                    discount_per_unit, amount, cost_amount)
        SELECT id, 0,
               CASE WHEN load_size = 'half' AND extra_unit IN {LOAD_UNITS} AND extra_qty = qty
                         AND COALESCE(extra_load_unit, '') = COALESCE(load_unit, '') THEN 'half' ELSE 'extra' END,
               extra_material_id, extra_qty, extra_unit, extra_load_unit, COALESCE(extra_stock_qty, extra_qty),
               COALESCE(extra_rate, 0), extra_discount_per_unit, extra_amount, extra_cost_amount
        FROM deliveries WHERE extra_material_id IS NOT NULL AND extra_qty IS NOT NULL
    """)
    for column in ("extra_material_id", "extra_qty", "extra_unit", "extra_load_unit", "extra_stock_qty",
                   "extra_rate", "extra_discount_per_unit"):  # fmt: skip
        op.drop_column("deliveries", column)


def downgrade():
    bind = op.get_bind()
    if bind.scalar(sa.text("SELECT count(*) FROM (SELECT delivery_id FROM delivery_items GROUP BY delivery_id "
                           "HAVING count(*) > 1) many")):  # fmt: skip
        raise RuntimeError("Some challans carry more than two materials. Downgrading would lose them.")
    op.add_column("deliveries", sa.Column("extra_material_id", sa.BigInteger(), sa.ForeignKey("materials.id"), nullable=True))
    op.add_column("deliveries", sa.Column("extra_qty", sa.Numeric(12, 3), nullable=True))
    op.add_column("deliveries", sa.Column("extra_unit", sa.String(10), nullable=True))
    op.add_column("deliveries", sa.Column("extra_load_unit", sa.String(10), nullable=True))
    op.add_column("deliveries", sa.Column("extra_stock_qty", sa.Numeric(12, 3), nullable=True))
    op.add_column("deliveries", sa.Column("extra_rate", sa.Numeric(14, 2), nullable=True))
    op.add_column("deliveries", sa.Column("extra_discount_per_unit", sa.Numeric(14, 2), server_default="0", nullable=False))
    op.execute("""
        UPDATE deliveries SET extra_material_id = i.material_id, extra_qty = i.qty, extra_unit = i.unit,
               extra_load_unit = i.load_unit, extra_stock_qty = i.stock_qty, extra_rate = i.rate,
               extra_discount_per_unit = i.discount_per_unit
        FROM delivery_items i WHERE i.delivery_id = deliveries.id
    """)
    op.drop_index("ix_delivery_items_delivery_id", table_name="delivery_items")
    op.drop_table("delivery_items")
