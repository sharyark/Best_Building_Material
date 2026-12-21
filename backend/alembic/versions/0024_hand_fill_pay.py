"""Extra pay for the driver who filled his own trolley by hand."""

import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("deliveries", sa.Column("hand_fill_pay", sa.Numeric(14, 2), nullable=False, server_default="0"))


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM deliveries WHERE hand_fill_pay <> 0")):
        raise RuntimeError("Challans pay drivers for hand fills. Downgrading would discard that pay.")
    op.drop_column("deliveries", "hand_fill_pay")
