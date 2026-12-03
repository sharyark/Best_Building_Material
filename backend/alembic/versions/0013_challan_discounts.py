"""Store per-unit discounts alongside the agreed original rates."""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name in ("discount_per_unit", "extra_discount_per_unit"):
        op.add_column("deliveries", sa.Column(name, sa.Numeric(14, 2), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("deliveries", "extra_discount_per_unit")
    op.drop_column("deliveries", "discount_per_unit")
