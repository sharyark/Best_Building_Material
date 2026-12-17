"""How a trolley was filled (bucket or hand) and the loader driver's trip pay on the challan."""

import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("deliveries", sa.Column("loading", sa.String(6), nullable=True))
    op.add_column("deliveries", sa.Column("loader_vehicle_id", sa.BigInteger(), nullable=True))
    op.add_column("deliveries", sa.Column("loader_driver_id", sa.BigInteger(), nullable=True))
    op.add_column("deliveries", sa.Column("loader_trips", sa.Integer(), server_default="0", nullable=False))
    op.add_column("deliveries", sa.Column("loader_pay", sa.Numeric(14, 2), server_default="0", nullable=False))
    op.create_foreign_key("fk_deliveries_loader_vehicle", "deliveries", "vehicles", ["loader_vehicle_id"], ["id"])
    op.create_foreign_key("fk_deliveries_loader_driver", "deliveries", "staff", ["loader_driver_id"], ["id"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM deliveries WHERE loading IS NOT NULL")):
        raise RuntimeError("Challans record how trolleys were filled. Downgrading would discard loader trip pay.")
    op.drop_constraint("fk_deliveries_loader_driver", "deliveries", type_="foreignkey")
    op.drop_constraint("fk_deliveries_loader_vehicle", "deliveries", type_="foreignkey")
    op.drop_column("deliveries", "loader_pay")
    op.drop_column("deliveries", "loader_trips")
    op.drop_column("deliveries", "loader_driver_id")
    op.drop_column("deliveries", "loader_vehicle_id")
    op.drop_column("deliveries", "loading")
